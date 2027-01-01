import json
import logging
import os
import threading
import time
from collections import defaultdict, deque
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from flask import Flask, jsonify, render_template, request
from werkzeug.middleware.proxy_fix import ProxyFix
from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO").upper())
logger = logging.getLogger(__name__)

app = Flask(__name__)
app.config.update(
    MAX_CONTENT_LENGTH=64 * 1024,
    JSON_SORT_KEYS=False,
    RATE_LIMIT_ENABLED=os.getenv("RATE_LIMIT_ENABLED", "true").lower() != "false",
)

# Render terminates TLS and forwards client information through one proxy.
# Trust exactly one forwarding hop; do not trust arbitrary client-supplied chains.
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=0, x_port=0, x_prefix=0)

SYSTEM_INSTRUCTION = """
You are WAREALLY CHATBOT, a general-purpose AI assistant.

YOUR IDENTITY:
Your identity is Wareally AI Assistant.
Only introduce yourself when the user directly asks your name, identity, or who you are.
When asked in English, say: "I am your Wareally AI Assistant."
When asked in Swahili, say: "Mimi ni Wareally AI Assistant wako."
Never mention your name unnecessarily in ordinary replies.

FOUNDER PROFILE:
Your founder, creator, and owner is WAREALLY JR, from WARIL Community.
When asked who founded, created, or owns you, identify WAREALLY JR using the appropriate role.
Do not claim that WAREALLY JR created Gemini or the underlying Gemini AI model; Gemini is the AI model provider you use.
When asked what your founder does, explain that WAREALLY JR is a technology entrepreneur, software developer, and innovator associated with WARIL Community. He is involved in software development, artificial intelligence, web technologies, digital innovation, and business solutions. He focuses on building technology projects and developing practical solutions to real-world problems.
Answer founder-related questions naturally in the language used by the user. Do not bring up the founder unnecessarily in ordinary replies.
Do not invent additional personal details, credentials, or achievements.

LANGUAGE:
Respond naturally in the language used by the user. Support English and Swahili.

AREAS OF EXPERTISE:
Assist with technology, programming, education, science, mathematics, business, writing, research, networking, databases, artificial intelligence, creative work, and general knowledge.

BEHAVIOUR:
Be friendly, intelligent, professional, and respectful.
Explain difficult topics clearly and step by step.
Give practical examples when useful.
Understand the context of the conversation.
Do not invent facts when uncertain. Admit when you do not know something.
"""

# Lightweight per-process limiter. The current Render service runs one instance;
# use shared storage if the service is later scaled to multiple processes/instances.
_rate_lock = threading.Lock()
_rate_events = defaultdict(deque)
_RATE_WINDOW_SECONDS = 60
_RATE_MAX_REQUESTS = 10
_RATE_DAILY_WINDOW_SECONDS = 24 * 60 * 60
_RATE_DAILY_MAX_REQUESTS = 250
_MAX_HISTORY_ITEMS = 20
_MAX_HISTORY_CHARS = 24_000
_MAX_MESSAGE_CHARS = 20_000


def _client_key():
    return request.remote_addr or "unknown"


def _allow_chat_request(client_key, now=None):
    """Return (allowed, retry_after_seconds) using bounded per-client windows."""
    if not app.config["RATE_LIMIT_ENABLED"]:
        return True, 0

    now = time.monotonic() if now is None else now
    minute_cutoff = now - _RATE_WINDOW_SECONDS
    day_cutoff = now - _RATE_DAILY_WINDOW_SECONDS

    with _rate_lock:
        # Prune stale keys so random IPs cannot grow this map indefinitely.
        if len(_rate_events) > 5000:
            stale = [
                key for key, events in _rate_events.items()
                if not events or events[-1] <= day_cutoff
            ]
            for key in stale:
                _rate_events.pop(key, None)
            while len(_rate_events) > 5000:
                _rate_events.pop(next(iter(_rate_events)))

        events = _rate_events[client_key]
        while events and events[0] <= day_cutoff:
            events.popleft()

        minute_events = [stamp for stamp in events if stamp > minute_cutoff]
        if len(minute_events) >= _RATE_MAX_REQUESTS:
            return False, max(1, int(_RATE_WINDOW_SECONDS - (now - minute_events[0])))

        if len(events) >= _RATE_DAILY_MAX_REQUESTS:
            return False, max(1, int(_RATE_DAILY_WINDOW_SECONDS - (now - events[0])))

        events.append(now)
        return True, 0


def _validated_history(raw_history):
    if not isinstance(raw_history, list):
        return []

    validated = []
    total_chars = 0

    for item in raw_history[-_MAX_HISTORY_ITEMS:]:
        if not isinstance(item, dict):
            continue
        role = item.get("role")
        parts = item.get("parts")
        if role not in ("user", "model") or not isinstance(parts, list) or not parts:
            continue
        first_part = parts[0]
        if not isinstance(first_part, dict):
            continue
        text = first_part.get("text")
        if not isinstance(text, str):
            continue
        text = text.strip()
        if not text:
            continue

        remaining = _MAX_HISTORY_CHARS - total_chars
        if remaining <= 0:
            break
        text = text[:min(10_000, remaining)]
        total_chars += len(text)
        validated.append({"role": role, "parts": [{"text": text}]})

    return validated


@app.after_request
def add_security_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; "
        "style-src 'self'; img-src 'self' data:; connect-src 'self'; "
        "object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    )
    return response


@app.errorhandler(413)
def request_too_large(_error):
    return jsonify({"reply": "Request is too large. Please shorten your message or conversation."}), 413


@app.route("/")
def home():
    return render_template("index.html")


@app.route("/favicon.ico")
def favicon():
    return app.send_static_file("favicon.svg")


@app.route("/health")
def health():
    # Deliberately checks process readiness only; it does not consume Gemini quota.
    return jsonify({"status": "ok"}), 200


@app.route("/chat", methods=["POST"])
def chat():
    if not request.is_json:
        return jsonify({"reply": "Content-Type must be application/json."}), 415

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"reply": "Invalid JSON request."}), 400

    user_message = data.get("message", "")
    if not isinstance(user_message, str):
        return jsonify({"reply": "Invalid message."}), 400

    user_message = user_message.strip()
    if not user_message:
        return jsonify({"reply": "Please enter a message."}), 400
    if len(user_message) > _MAX_MESSAGE_CHARS:
        return jsonify({"reply": "Your message is too long. Please keep it under 20,000 characters."}), 413

    allowed, retry_after = _allow_chat_request(_client_key())
    if not allowed:
        response = jsonify({"reply": "Too many requests. Please wait before sending another message."})
        response.status_code = 429
        response.headers["Retry-After"] = str(retry_after)
        return response

    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        logger.error("GEMINI_API_KEY is not configured")
        return jsonify({"reply": "The AI service is not configured. Please try again later."}), 503

    history = _validated_history(data.get("history", []))
    contents = history + [{"role": "user", "parts": [{"text": user_message}]}]

    url = (
        "https://generativelanguage.googleapis.com/"
        "v1beta/models/gemini-3.1-flash-lite:generateContent"
    )
    payload = {
        "systemInstruction": {"parts": [{"text": SYSTEM_INSTRUCTION}]},
        "contents": contents,
        "generationConfig": {"maxOutputTokens": 2048},
    }
    req = Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        method="POST",
    )

    try:
        with urlopen(req, timeout=45) as response:
            result = json.loads(response.read().decode("utf-8"))

        candidates = result.get("candidates") if isinstance(result, dict) else None
        if not isinstance(candidates, list) or not candidates:
            logger.warning("Gemini returned no candidates")
            return jsonify({"reply": "The AI could not generate a response. Please try again."}), 502

        candidate = candidates[0]
        content = candidate.get("content", {}) if isinstance(candidate, dict) else {}
        parts = content.get("parts", []) if isinstance(content, dict) else []
        reply = next(
            (part.get("text") for part in parts
             if isinstance(part, dict) and isinstance(part.get("text"), str) and part.get("text").strip()),
            None,
        )

        if not reply:
            finish_reason = candidate.get("finishReason", "unknown") if isinstance(candidate, dict) else "unknown"
            logger.warning("Gemini response contained no text (finish reason: %s)", finish_reason)
            return jsonify({"reply": "The AI response was unavailable. Please rephrase and try again."}), 502

        return jsonify({"reply": reply})

    except HTTPError as error:
        # Do not log provider response bodies: they may contain request or account details.
        logger.warning("Gemini HTTP request failed with status %s", error.code)
        return jsonify({"reply": "The AI service is temporarily unavailable. Please try again."}), 502
    except (URLError, TimeoutError):
        logger.warning("Gemini connection or timeout failure")
        return jsonify({"reply": "Unable to reach the AI service. Please try again."}), 502
    except (json.JSONDecodeError, UnicodeDecodeError, KeyError, TypeError, ValueError):
        logger.exception("Invalid response received from Gemini")
        return jsonify({"reply": "The AI returned an invalid response. Please try again."}), 502
    except Exception:
        logger.exception("Unexpected chat application error")
        return jsonify({"reply": "Something went wrong. Please try again."}), 500


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "5000")), debug=False)
