const userInput = document.getElementById("userInput");
const sendBtn = document.getElementById("sendBtn");
const chatBox = document.getElementById("chatBox");
const welcomeScreen = document.getElementById("welcomeScreen");

const HISTORY_KEY = "wareallyHistory";
const MAX_HISTORY_ITEMS = 20;
const SETTINGS_KEY = "wareallySettings";

function readAppSettings() {
    const defaults = { sendOnEnter: true, largeText: false };
    try {
        const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
        return {
            sendOnEnter: typeof saved.sendOnEnter === "boolean" ? saved.sendOnEnter : defaults.sendOnEnter,
            largeText: typeof saved.largeText === "boolean" ? saved.largeText : defaults.largeText
        };
    } catch (error) {
        console.warn("App settings could not be read; using defaults.", error);
        return defaults;
    }
}

let appSettings = readAppSettings();

function saveAppSettings() {
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(appSettings));
        return true;
    } catch (error) {
        console.warn("App settings could not be saved in this browser.", error);
        return false;
    }
}

function applyAppSettings() {
    document.body.classList.toggle("large-chat-text", appSettings.largeText);
}

applyAppSettings();

function readConversationHistory() {
    try {
        const stored = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
        if (!Array.isArray(stored)) return [];
        return stored
            .filter(item =>
                item &&
                (item.role === "user" || item.role === "model") &&
                Array.isArray(item.parts) &&
                item.parts[0] &&
                typeof item.parts[0].text === "string"
            )
            .slice(-MAX_HISTORY_ITEMS);
    } catch (error) {
        console.warn("Saved chat history could not be read; starting a fresh conversation.", error);
        try { localStorage.removeItem(HISTORY_KEY); } catch (_) {}
        return [];
    }
}

const conversationHistory = readConversationHistory();

function getRequestHistory() {
    let totalChars = 0;
    const selected = [];
    for (const item of conversationHistory.slice(-MAX_HISTORY_ITEMS).reverse()) {
        const text = item.parts[0].text;
        if (totalChars + text.length > 24000) continue;
        selected.unshift(item);
        totalChars += text.length;
    }
    return selected;
}

function saveConversationHistory() {
    try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(conversationHistory));
        return true;
    } catch (error) {
        console.warn("Chat history could not be saved in this browser.", error);
        return false;
    }
}

const clearChatBtn = document.getElementById("clearChatBtn");

function showWelcomeScreen() {
    const section = document.createElement("section");
    section.className = "welcome-screen";
    section.id = "welcomeScreen";
    const logo = document.createElement("div");
    logo.className = "welcome-logo";
    logo.setAttribute("aria-hidden", "true");
    logo.textContent = "W";
    const heading = document.createElement("h1");
    heading.textContent = "Welcome to WAREALLY";
    const description = document.createElement("p");
    description.textContent = "Your intelligent AI assistant. Ask questions, learn new things and explore ideas.";
    section.append(logo, heading, description);
    chatBox.appendChild(section);
}

if (clearChatBtn) {
    clearChatBtn.addEventListener("click", () => {
        if (!window.confirm("Clear this conversation and its saved browser history?")) return;
        conversationHistory.length = 0;
        saveConversationHistory();
        chatBox.replaceChildren();
        showWelcomeScreen();
        userInput.focus();
    });
}

function scrollToBottom() {
    chatBox.scrollTop = chatBox.scrollHeight;
}

function renderAssistantText(element, text) {
    // If either CDN library is unavailable, show plain text rather than unsafe HTML.
    if (window.marked && window.DOMPurify) {
        element.innerHTML = DOMPurify.sanitize(marked.parse(text));
    } else {
        element.textContent = text;
    }
}

function appendMessage(role, text) {
    const element = document.createElement("div");
    element.className = "message";

    if (role === "user") {
        element.classList.add("user-message");
        element.textContent = text;
    } else {
        element.classList.add("ai-message");
        renderAssistantText(element, text);
    }

    chatBox.appendChild(element);
    return element;
}

function loadChatHistory() {
    if (conversationHistory.length === 0) return;
    if (welcomeScreen) welcomeScreen.remove();

    conversationHistory.forEach(item => {
        appendMessage(item.role, item.parts[0].text);
    });
    scrollToBottom();
}

sendBtn.addEventListener("click", sendMessage);
userInput.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey && appSettings.sendOnEnter) {
        event.preventDefault();
        sendMessage();
    }
});

async function sendMessage() {
    const message = userInput.value.trim();
    if (!message || sendBtn.disabled) return;

    const requestHistory = getRequestHistory();
    sendBtn.disabled = true;
    userInput.disabled = true;

    document.getElementById("welcomeScreen")?.remove();
    appendMessage("user", message);
    conversationHistory.push({ role: "user", parts: [{ text: message }] });
    if (conversationHistory.length > MAX_HISTORY_ITEMS) {
        conversationHistory.splice(0, conversationHistory.length - MAX_HISTORY_ITEMS);
    }
    const userMessageSaved = saveConversationHistory();
    if (!userMessageSaved) {
        const warning = document.createElement("div");
        warning.className = "message ai-message error-message";
        warning.textContent = "This browser could not save your message to local chat history.";
        chatBox.appendChild(warning);
    }
    userInput.value = "";
    scrollToBottom();

    const typingIndicator = document.createElement("div");
    typingIndicator.className = "typing-indicator";
    typingIndicator.setAttribute("role", "status");
    typingIndicator.setAttribute("aria-live", "polite");
    typingIndicator.textContent = "WAREALLY AI is thinking…";
    chatBox.appendChild(typingIndicator);
    scrollToBottom();

    try {
        const response = await fetch("/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                message,
                history: requestHistory
            })
        });

        let data;
        try {
            data = await response.json();
        } catch (_) {
            throw new Error("The server returned an unreadable response. Please try again.");
        }

        if (!response.ok) {
            const retry = response.status === 429 ? " Please wait a little before trying again." : "";
            throw new Error((data.reply || "AI request failed.") + retry);
        }

        const reply = typeof data.reply === "string" && data.reply.trim()
            ? data.reply
            : "No response received.";

        typingIndicator.remove();
        appendMessage("model", reply);

        conversationHistory.push({ role: "model", parts: [{ text: reply }] });
        if (conversationHistory.length > MAX_HISTORY_ITEMS) {
            conversationHistory.splice(0, conversationHistory.length - MAX_HISTORY_ITEMS);
        }
        if (!saveConversationHistory()) {
            const warning = document.createElement("div");
            warning.className = "message ai-message error-message";
            warning.textContent = "Your reply is visible, but this browser could not save the updated conversation.";
            chatBox.appendChild(warning);
        }
        scrollToBottom();
    } catch (error) {
        typingIndicator.remove();
        console.error(error);
        const errorElement = document.createElement("div");
        errorElement.className = "message ai-message error-message";
        errorElement.textContent = error.message || "Could not connect to the AI service.";
        chatBox.appendChild(errorElement);
        scrollToBottom();
    } finally {
        sendBtn.disabled = false;
        userInput.disabled = false;
        userInput.focus();
    }
}

loadChatHistory();


// HEADER MENUS, CHAT ARCHIVES, AND INFORMATION PANELS
const mainMenuBtn = document.getElementById("mainMenuBtn");
const quickMenuBtn = document.getElementById("quickMenuBtn");
const mainMenuPanel = document.getElementById("mainMenuPanel");
const mainMenuOverlay = document.getElementById("mainMenuOverlay");
const quickMenuPanel = document.getElementById("quickMenuPanel");
const contentDialog = document.getElementById("contentDialog");
const dialogTitle = document.getElementById("dialogTitle");
const dialogContent = document.getElementById("dialogContent");
const closeDialogBtn = document.getElementById("closeDialogBtn");

const ARCHIVE_KEY = "wareallyChatArchives";
const MAX_ARCHIVED_CHATS = 20;

function readArchivedChats() {
    try {
        const stored = JSON.parse(localStorage.getItem(ARCHIVE_KEY) || "[]");
        if (!Array.isArray(stored)) return [];
        return stored
            .filter(chat =>
                chat &&
                typeof chat.id === "string" &&
                typeof chat.title === "string" &&
                typeof chat.updatedAt === "number" &&
                Array.isArray(chat.messages) &&
                chat.messages.length > 0 &&
                chat.messages.every(item =>
                    item &&
                    (item.role === "user" || item.role === "model") &&
                    Array.isArray(item.parts) &&
                    item.parts[0] &&
                    typeof item.parts[0].text === "string"
                )
            )
            .slice(0, MAX_ARCHIVED_CHATS);
    } catch (error) {
        console.warn("Saved chat archive could not be read.", error);
        return [];
    }
}

let archivedChats = readArchivedChats();

function saveArchivedChats() {
    try {
        localStorage.setItem(ARCHIVE_KEY, JSON.stringify(archivedChats));
        return true;
    } catch (error) {
        console.warn("Chat archive could not be saved in this browser.", error);
        return false;
    }
}

function closeMenus() {
    mainMenuPanel.classList.remove("is-open");
    mainMenuOverlay.classList.remove("is-visible");
    mainMenuBtn.setAttribute("aria-expanded", "false");
    quickMenuPanel.hidden = true;
    quickMenuBtn.setAttribute("aria-expanded", "false");
    mainMenuOverlay.hidden = true;
}

mainMenuPanel.addEventListener("transitionend", event => {
    if (event.propertyName === "transform" && !mainMenuPanel.classList.contains("is-open")) {
        mainMenuPanel.hidden = true;
    }
});

mainMenuOverlay.addEventListener("click", closeMenus);

function toggleMenu(which) {
    if (which === "main") {
        const shouldOpen = mainMenuPanel.hidden || !mainMenuPanel.classList.contains("is-open");
        closeMenus();
        if (shouldOpen) {
            mainMenuPanel.hidden = false;
            mainMenuOverlay.hidden = false;
            requestAnimationFrame(() => {
                mainMenuPanel.classList.add("is-open");
                mainMenuOverlay.classList.add("is-visible");
            });
            mainMenuBtn.setAttribute("aria-expanded", "true");
        }
        return;
    }

    const shouldOpen = quickMenuPanel.hidden;
    closeMenus();
    quickMenuPanel.hidden = !shouldOpen;
    quickMenuBtn.setAttribute("aria-expanded", String(shouldOpen));
}

function openDialog(title, content) {
    closeMenus();
    dialogTitle.textContent = title;
    dialogContent.replaceChildren();
    if (typeof content === "function") {
        content(dialogContent);
    } else {
        const paragraph = document.createElement("p");
        paragraph.textContent = content;
        dialogContent.appendChild(paragraph);
    }
    contentDialog.hidden = false;
    closeDialogBtn.focus();
}

function closeDialog() {
    contentDialog.hidden = true;
}

function addDialogParagraph(parent, text) {
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    parent.appendChild(paragraph);
    return paragraph;
}

function addDialogList(parent, items) {
    const list = document.createElement("ul");
    items.forEach(item => {
        const entry = document.createElement("li");
        entry.textContent = item;
        list.appendChild(entry);
    });
    parent.appendChild(list);
}

function addDialogNote(parent, text) {
    const note = document.createElement("div");
    note.className = "dialog-note";
    note.textContent = text;
    parent.appendChild(note);
}

function archiveCurrentConversation() {
    if (conversationHistory.length === 0) return true;

    const firstUserMessage = conversationHistory.find(item => item.role === "user");
    const title = firstUserMessage
        ? firstUserMessage.parts[0].text.trim().slice(0, 72)
        : "Untitled conversation";

    const archiveEntry = {
        id: String(Date.now()) + "-" + Math.random().toString(36).slice(2, 8),
        title: title || "Untitled conversation",
        updatedAt: Date.now(),
        messages: conversationHistory.map(item => ({
            role: item.role,
            parts: [{ text: item.parts[0].text }]
        }))
    };

    archivedChats.unshift(archiveEntry);
    archivedChats = archivedChats.slice(0, MAX_ARCHIVED_CHATS);

    if (!saveArchivedChats()) {
        archivedChats = readArchivedChats();
        return false;
    }
    return true;
}

function renderCurrentConversation() {
    chatBox.replaceChildren();
    if (conversationHistory.length === 0) {
        showWelcomeScreen();
        return;
    }

    conversationHistory.forEach(item => {
        appendMessage(item.role, item.parts[0].text);
    });
    scrollToBottom();
}

function startNewChat() {
    // Do not interrupt an in-flight request; silently wait for it to finish.
    if (sendBtn.disabled) return;

    // Archive the current conversation silently before starting a blank one.
    if (conversationHistory.length > 0 && !archiveCurrentConversation()) {
        openDialog("Could not save chat", "This browser could not save the current conversation to Chat History. Your existing conversation has been kept.");
        return;
    }

    const previousConversation = conversationHistory.slice();
    conversationHistory.length = 0;
    if (!saveConversationHistory()) {
        conversationHistory.push(...previousConversation);
        openDialog("Could not start new chat", "The browser could not update the active conversation. Your current chat has been kept and was also saved in Chat History.");
        return;
    }
    renderCurrentConversation();
    closeMenus();
    userInput.focus();
}

function renderArchivedChatList(parent, filterText = "") {
    const query = filterText.trim().toLocaleLowerCase();
    const matches = archivedChats.filter(chat =>
        chat.title.toLocaleLowerCase().includes(query) ||
        new Date(chat.updatedAt).toLocaleString().toLocaleLowerCase().includes(query)
    );

    const summary = document.createElement("p");
    summary.className = "history-summary";
    summary.textContent = `${matches.length} of ${archivedChats.length} saved conversations`;
    parent.appendChild(summary);

    const list = document.createElement("div");
    list.className = "history-list";

    if (matches.length === 0) {
        addDialogParagraph(list, query ? "No conversations match your search." : "No saved chats yet.");
    } else {
        matches.forEach(chat => {
            const entry = document.createElement("article");
            entry.className = "history-entry";

            const restore = document.createElement("button");
            restore.type = "button";
            restore.className = "history-restore";
            restore.dataset.restoreChat = chat.id;

            const title = document.createElement("strong");
            title.textContent = chat.title || "Untitled conversation";
            const date = document.createElement("small");
            date.textContent = new Date(chat.updatedAt).toLocaleString();
            const count = document.createElement("small");
            count.textContent = `${chat.messages.length} messages`;
            restore.append(title, date, count);

            const actions = document.createElement("div");
            actions.className = "history-actions";

            const more = document.createElement("button");
            more.type = "button";
            more.className = "history-more";
            more.dataset.historyMenu = chat.id;
            more.textContent = "⋮";
            more.setAttribute("aria-label", `More actions for ${chat.title || "saved conversation"}`);
            more.setAttribute("aria-expanded", "false");

            const menu = document.createElement("div");
            menu.className = "history-item-menu";
            menu.hidden = true;

            const share = document.createElement("button");
            share.type = "button";
            share.dataset.shareChat = chat.id;
            share.textContent = "Share";

            const rename = document.createElement("button");
            rename.type = "button";
            rename.dataset.renameChat = chat.id;
            rename.textContent = "Rename";

            menu.append(share, rename);
            actions.appendChild(more);

            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "history-delete";
            remove.dataset.deleteChat = chat.id;
            remove.textContent = "Delete";
            remove.setAttribute("aria-label", `Delete ${chat.title || "saved conversation"}`);

            entry.append(restore, actions, remove);
            actions.appendChild(menu);
            list.appendChild(entry);
        });
    }
    parent.appendChild(list);
}

function renameArchivedChat(chatId) {
    const chat = archivedChats.find(item => item.id === chatId);
    if (!chat) return;

    openDialog("Rename conversation", parent => {
        const form = document.createElement("form");
        form.className = "history-rename-form";
        const label = document.createElement("label");
        label.htmlFor = "historyRenameInput";
        label.textContent = "Conversation name";
        const input = document.createElement("input");
        input.id = "historyRenameInput";
        input.type = "text";
        input.maxLength = 100;
        input.required = true;
        input.value = chat.title || "";
        input.className = "history-search";
        const controls = document.createElement("div");
        controls.className = "history-rename-controls";
        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.className = "dialog-action history-rename-cancel";
        cancel.textContent = "Cancel";
        cancel.addEventListener("click", closeDialog);
        const save = document.createElement("button");
        save.type = "submit";
        save.className = "dialog-action";
        save.textContent = "Save";
        controls.append(cancel, save);
        form.append(label, input, controls);
        form.addEventListener("submit", event => {
            event.preventDefault();
            const nextTitle = input.value.trim();
            if (!nextTitle) {
                input.focus();
                return;
            }
            const previousTitle = chat.title;
            chat.title = nextTitle;
            chat.updatedAt = Date.now();
            if (!saveArchivedChats()) {
                chat.title = previousTitle;
                openDialog("Could not rename chat", "The browser could not save this new conversation name. Your existing name has been kept.");
                return;
            }
            showChatHistory();
        });
        parent.appendChild(form);
        input.focus();
        input.select();
    });
}

async function shareArchivedChat(chatId) {
    const chat = archivedChats.find(item => item.id === chatId);
    if (!chat) return;

    const transcript = [
        chat.title || "Untitled conversation",
        new Date(chat.updatedAt).toLocaleString(),
        "",
        ...chat.messages.map(message => {
            const speaker = message.role === "user" ? "You" : "WAREALLY AI ASSISTANT";
            return speaker + ": " + message.parts[0].text;
        })
    ].join("\\n");

    if (navigator.share) {
        try {
            await navigator.share({ title: chat.title || "Chat conversation", text: transcript });
            return;
        } catch (error) {
            if (error && error.name === "AbortError") return;
            console.warn("Native sharing failed; trying clipboard fallback.", error);
        }
    }

    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(transcript);
        } else {
            const temporary = document.createElement("textarea");
            temporary.value = transcript;
            temporary.setAttribute("readonly", "");
            temporary.style.position = "fixed";
            temporary.style.opacity = "0";
            document.body.appendChild(temporary);
            temporary.select();
            const copied = document.execCommand("copy");
            temporary.remove();
            if (!copied) throw new Error("Clipboard copy was not available.");
        }
        openDialog("Conversation copied", "The conversation text has been copied. You can now paste and share it in another app.");
    } catch (error) {
        console.error("Could not share this conversation.", error);
        openDialog("Unable to share conversation", "This browser could not open the share sheet or copy the conversation. Try another browser or device.");
    }
}

function showChatHistory() {
    openDialog("Chat History", parent => {
        const toolbar = document.createElement("div");
        toolbar.className = "history-toolbar";
        const search = document.createElement("input");
        search.type = "search";
        search.className = "history-search";
        search.placeholder = "Search saved conversations...";
        search.setAttribute("aria-label", "Search saved conversations");

        const listHost = document.createElement("div");
        listHost.className = "history-results";
        const render = () => {
            listHost.replaceChildren();
            renderArchivedChatList(listHost, search.value);
        };
        search.addEventListener("input", render);
        toolbar.appendChild(search);
        parent.append(toolbar, listHost);

        if (archivedChats.length > 0) {
            const deleteAll = document.createElement("button");
            deleteAll.type = "button";
            deleteAll.className = "dialog-action history-delete-all";
            deleteAll.dataset.deleteAllChats = "true";
            deleteAll.textContent = "Delete all saved chats";
            parent.appendChild(deleteAll);
        }
        addDialogNote(parent, "Saved conversations are stored locally in this browser. Restoring opens a copy; the saved archive remains available.");
        render();
    });
}

function restoreArchivedChat(chatId) {
    if (sendBtn.disabled) {
        openDialog("Please wait", "A message is still being processed. Restore a saved chat after the current response finishes.");
        return;
    }
    const selected = archivedChats.find(chat => chat.id === chatId);
    if (!selected) {
        openDialog("Chat unavailable", "This saved conversation could not be found. Refresh Chat History and try again.");
        return;
    }

    const previousConversation = conversationHistory.slice();
    if (previousConversation.length > 0 && !archiveCurrentConversation()) {
        openDialog("Could not save chat", "Your current conversation could not be archived, so the saved chat was not opened.");
        return;
    }

    conversationHistory.splice(0, conversationHistory.length, ...selected.messages.map(item => ({
        role: item.role,
        parts: [{ text: item.parts[0].text }]
    })));
    if (!saveConversationHistory()) {
        conversationHistory.splice(0, conversationHistory.length, ...previousConversation);
        openDialog("Could not restore chat", "The browser could not save this conversation as the active chat. Your previous conversation has been restored.");
        return;
    }
    closeDialog();
    renderCurrentConversation();
    userInput.focus();
}

function deleteArchivedChat(chatId) {
    const index = archivedChats.findIndex(chat => chat.id === chatId);
    if (index === -1) return;
    const previous = archivedChats.slice();
    archivedChats.splice(index, 1);
    if (!saveArchivedChats()) {
        archivedChats = previous;
        openDialog("Could not delete chat", "The browser could not update saved Chat History. No saved conversation was deleted.");
        return;
    }
    showChatHistory();
}

function deleteAllArchivedChats() {
    if (archivedChats.length === 0) return;
    if (!window.confirm("Delete all saved conversations? This cannot be undone.")) return;
    const previous = archivedChats.slice();
    archivedChats = [];
    if (!saveArchivedChats()) {
        archivedChats = previous;
        openDialog("Could not delete chats", "The browser could not update saved Chat History. Your saved conversations have been kept.");
        return;
    }
    showChatHistory();
}

function showExplorePanel() {
    openDialog("Explore AI", parent => {
        addDialogParagraph(parent, "WAREALLY AI ASSISTANT can help you explore ideas, understand concepts, and solve practical problems.");
        addDialogList(parent, [
            "Programming and software development",
            "Artificial intelligence and technology",
            "Education, science, and mathematics",
            "Business, research, and writing",
            "Networking, databases, and general knowledge"
        ]);
        addDialogNote(parent, "Ask a question in the message box to get started.");
    });
}

function showHelpPanel() {
    openDialog("Help & Support", parent => {
        addDialogParagraph(parent, "Type your question in the message box and press Send, or press Enter to submit it.");
        addDialogList(parent, [
            "Use New Chat to save the current conversation and begin a fresh one.",
            "Open Chat History to restore a conversation saved in this browser.",
            "Use the three-dots menu for chat clearing, service status, privacy information, and settings information."
        ]);
        addDialogNote(parent, "No support email or external support channel has been configured in this app.");
    });
}

function showAboutPanel() {
    openDialog("About WAREALLY", parent => {
        addDialogParagraph(parent, "WAREALLY AI ASSISTANT is a public general-purpose AI assistant from WARIL Community.");
        addDialogParagraph(parent, "Founder, Creator & Owner: WAREALLY JR.");
        addDialogParagraph(parent, "The assistant uses Google Gemini as its AI model provider. WAREALLY JR is the creator and owner of this chatbot, not the creator of Gemini.");
    });
}

function showPrivacyPanel() {
    openDialog("Privacy Information", parent => {
        addDialogParagraph(parent, "Your current message and selected recent conversation context are sent to Google Gemini to generate a response.");
        addDialogParagraph(parent, "Conversation history and saved chat archives are stored in this browser's local storage. They are not stored as user accounts or server-side chat records by this application.");
        addDialogNote(parent, "Clearing browser site data can remove locally saved conversations. Avoid sharing passwords, API keys, or other sensitive information in chat.");
    });
}

function showSettingsPanel() {
    openDialog("Settings", parent => {
        addDialogParagraph(parent, "Choose how the chat interface behaves on this device. Changes are saved automatically in this browser.");

        const makeToggle = (title, description, key) => {
            const row = document.createElement("label");
            row.className = "setting-row";

            const copy = document.createElement("span");
            copy.className = "setting-copy";
            const strong = document.createElement("strong");
            strong.textContent = title;
            const detail = document.createElement("small");
            detail.textContent = description;
            copy.append(strong, detail);

            const toggle = document.createElement("input");
            toggle.className = "setting-toggle";
            toggle.type = "checkbox";
            toggle.checked = appSettings[key];
            toggle.addEventListener("change", () => {
                appSettings[key] = toggle.checked;
                const saved = saveAppSettings();
                applyAppSettings();
                if (!saved) {
                    addDialogNote(parent, "The browser could not save this preference. It will reset when this page is reloaded.");
                }
            });

            row.append(copy, toggle);
            parent.appendChild(row);
        };

        makeToggle("Press Enter to send", "When off, use the Send button to submit messages.", "sendOnEnter");
        makeToggle("Larger chat text", "Increase the text size of messages for easier reading.", "largeText");
        addDialogNote(parent, "These preferences affect this browser only. They do not change your account or Gemini settings.");
    });
}

async function showServiceStatus() {
    openDialog("Assistant Status", "Checking application availability…");
    try {
        const response = await fetch("/health", { cache: "no-store" });
        if (!response.ok) throw new Error("Health check returned an error.");
        const data = await response.json();
        if (data.status !== "ok") throw new Error("Application is not ready.");
        openDialog("Assistant Status", parent => {
            addDialogParagraph(parent, "Application server: Available");
            addDialogNote(parent, "This check confirms that the web application process is responding. It does not test Gemini API availability.");
        });
    } catch (error) {
        openDialog("Assistant Status", parent => {
            addDialogParagraph(parent, "Application server: Unable to verify availability right now.");
            addDialogNote(parent, "Try again shortly. This check does not test Gemini API availability.");
        });
    }
}

function clearCurrentChat() {
    if (sendBtn.disabled) {
        openDialog("Please wait", "A message is still being processed. Clear the chat after the current response finishes.");
        return;
    }
    if (!window.confirm("Clear this conversation? Saved chats in Chat History will remain.")) return;

    const previousConversation = conversationHistory.slice();
    conversationHistory.length = 0;
    if (!saveConversationHistory()) {
        conversationHistory.push(...previousConversation);
        openDialog("Could not clear chat", "The browser could not update the active conversation. Your current chat has been kept.");
        return;
    }
    renderCurrentConversation();
    closeMenus();
    userInput.focus();
}

mainMenuBtn.addEventListener("click", () => toggleMenu("main"));
quickMenuBtn.addEventListener("click", () => toggleMenu("quick"));
closeDialogBtn.addEventListener("click", closeDialog);

document.addEventListener("click", event => {
    const actionButton = event.target.closest("[data-action]");
    if (actionButton) {
        const action = actionButton.dataset.action;
        if (action === "new-chat") startNewChat();
        if (action === "chat-history") showChatHistory();
        if (action === "explore") showExplorePanel();
        if (action === "help") showHelpPanel();
        if (action === "about") showAboutPanel();
        if (action === "service-status") showServiceStatus();
        if (action === "clear-chat") clearCurrentChat();
        if (action === "privacy") showPrivacyPanel();
        if (action === "settings") showSettingsPanel();
        if (action === "close-dialog") closeDialog();
        return;
    }

    if (!event.target.closest(".history-actions")) {
        document.querySelectorAll(".history-item-menu").forEach(item => { item.hidden = true; });
        document.querySelectorAll("[data-history-menu]").forEach(item => item.setAttribute("aria-expanded", "false"));
    }

    const historyMenuButton = event.target.closest("[data-history-menu]");
    if (historyMenuButton) {
        const entry = historyMenuButton.closest(".history-entry");
        const menu = entry && entry.querySelector(".history-item-menu");
        const shouldOpen = menu && menu.hidden;
        document.querySelectorAll(".history-item-menu").forEach(item => { item.hidden = true; });
        document.querySelectorAll("[data-history-menu]").forEach(item => item.setAttribute("aria-expanded", "false"));
        if (menu && shouldOpen) {
            menu.hidden = false;
            historyMenuButton.setAttribute("aria-expanded", "true");
        }
        return;
    }

    const shareButton = event.target.closest("[data-share-chat]");
    if (shareButton) {
        document.querySelectorAll(".history-item-menu").forEach(item => { item.hidden = true; });
        shareArchivedChat(shareButton.dataset.shareChat);
        return;
    }

    const renameButton = event.target.closest("[data-rename-chat]");
    if (renameButton) {
        renameArchivedChat(renameButton.dataset.renameChat);
        return;
    }

    const restoreButton = event.target.closest("[data-restore-chat]");
    if (restoreButton) {
        restoreArchivedChat(restoreButton.dataset.restoreChat);
        return;
    }

    const deleteButton = event.target.closest("[data-delete-chat]");
    if (deleteButton) {
        const chat = archivedChats.find(item => item.id === deleteButton.dataset.deleteChat);
        if (chat && window.confirm(`Delete "${chat.title}" from Chat History?`)) {
            deleteArchivedChat(chat.id);
        }
        return;
    }

    if (event.target.closest("[data-delete-all-chats]")) {
        deleteAllArchivedChats();
        return;
    }

    if (!event.target.closest(".chat-header") &&
        !event.target.closest(".menu-panel")) {
        closeMenus();
    }
});

document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        closeMenus();
        if (!contentDialog.hidden) closeDialog();
    }
});
