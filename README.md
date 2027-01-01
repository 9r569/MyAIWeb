# WAREALLY AI ASSISTANT

Flask-based public AI chat application using the Gemini API.

## Runtime configuration

Set `GEMINI_API_KEY` in the hosting provider's secret environment-variable settings. Never commit the key.
`PORT` is optional and defaults to `5000` for local development; Render supplies its own port.

## Run locally

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python app.py
```

Open http://127.0.0.1:5000.

## Tests

```bash
python -m unittest discover -s tests -v
```

## Operational notes

- `/health` reports application process readiness without calling Gemini.
- `/chat` has per-client request limits and a request-body size limit.
- The in-process rate limiter suits the current single-instance/single-worker deployment. If scaling, move rate-limit state to shared storage.
- Browser conversation history is stored in that browser's local storage, not as account-based or server-side chat history.
- The current message and selected recent conversation history are sent to Google's Gemini API to generate replies.
- Render Free services may spin down when idle and use ephemeral filesystems; do not store durable user data on the service filesystem.
