const userInput = document.getElementById("userInput");
const sendBtn = document.getElementById("sendBtn");
const chatBox = document.getElementById("chatBox");
const welcomeScreen = document.getElementById("welcomeScreen");

const HISTORY_KEY = "wareallyHistory";
const MAX_HISTORY_ITEMS = 20;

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

function saveConversationHistory() {
    try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(conversationHistory));
        return true;
    } catch (error) {
        console.warn("Chat history could not be saved in this browser.", error);
        return false;
    }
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
    if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        sendMessage();
    }
});

async function sendMessage() {
    const message = userInput.value.trim();
    if (!message || sendBtn.disabled) return;

    sendBtn.disabled = true;
    userInput.disabled = true;

    if (welcomeScreen) welcomeScreen.remove();
    appendMessage("user", message);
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
                history: conversationHistory.slice(-MAX_HISTORY_ITEMS)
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

        conversationHistory.push(
            { role: "user", parts: [{ text: message }] },
            { role: "model", parts: [{ text: reply }] }
        );
        if (conversationHistory.length > MAX_HISTORY_ITEMS) {
            conversationHistory.splice(0, conversationHistory.length - MAX_HISTORY_ITEMS);
        }
        saveConversationHistory();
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
