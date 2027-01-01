import json
import unittest
from unittest.mock import patch

import app as application


class ChatAppTests(unittest.TestCase):
    def setUp(self):
        application.app.config["TESTING"] = True
        application.app.config["RATE_LIMIT_ENABLED"] = False
        self.client = application.app.test_client()

    def test_homepage_loads_and_has_security_headers(self):
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertIn(b"WAREALLY AI ASSISTANT", response.data)
        self.assertEqual(response.headers["X-Frame-Options"], "DENY")
        self.assertIn("frame-ancestors 'none'", response.headers["Content-Security-Policy"])

    def test_health_endpoint(self):
        response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"status": "ok"})

    def test_favicon_exists(self):
        response = self.client.get("/favicon.ico")
        self.assertEqual(response.status_code, 200)
        self.assertIn("image/svg+xml", response.content_type)

    def test_rejects_non_json(self):
        response = self.client.post("/chat", data="hello", content_type="text/plain")
        self.assertEqual(response.status_code, 415)

    def test_rejects_invalid_json(self):
        response = self.client.post("/chat", data="{", content_type="application/json")
        self.assertEqual(response.status_code, 400)

    def test_rejects_empty_message(self):
        response = self.client.post("/chat", json={"message": "   "})
        self.assertEqual(response.status_code, 400)

    def test_rejects_non_string_message(self):
        response = self.client.post("/chat", json={"message": 42})
        self.assertEqual(response.status_code, 400)

    def test_rate_limit_blocks_excess_requests(self):
        application.app.config["RATE_LIMIT_ENABLED"] = True
        original = application._allow_chat_request
        with patch.object(application, "_allow_chat_request", return_value=(False, 30)):
            response = self.client.post("/chat", json={"message": "hello"})
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.headers["Retry-After"], "30")
        application._allow_chat_request = original
        application.app.config["RATE_LIMIT_ENABLED"] = False

    def test_missing_api_key_returns_service_unavailable(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}):
            response = self.client.post("/chat", json={"message": "hello"})
        self.assertEqual(response.status_code, 503)

    def test_successful_gemini_response(self):
        class FakeResponse:
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False
            def read(self):
                return json.dumps({
                    "candidates": [{
                        "content": {"parts": [{"text": "Hello from WAREALLY"}]}
                    }]
                }).encode()

        with patch.dict("os.environ", {"GEMINI_API_KEY": "test-key"}):
            with patch.object(application, "urlopen", return_value=FakeResponse()):
                response = self.client.post("/chat", json={
                    "message": "Hello",
                    "history": [{"role": "user", "parts": [{"text": "Hi"}]}]
                })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"reply": "Hello from WAREALLY"})

    def test_empty_gemini_candidates_are_handled(self):
        class FakeResponse:
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False
            def read(self):
                return b'{"candidates": []}'

        with patch.dict("os.environ", {"GEMINI_API_KEY": "test-key"}):
            with patch.object(application, "urlopen", return_value=FakeResponse()):
                response = self.client.post("/chat", json={"message": "Hello"})
        self.assertEqual(response.status_code, 502)

    def test_history_validation_is_bounded(self):
        history = [
            {"role": "user", "parts": [{"text": "a" * 10000}]},
            {"role": "model", "parts": [{"text": "b" * 10000}]},
            {"role": "user", "parts": [{"text": "c" * 10000}]},
        ]
        result = application._validated_history(history)
        self.assertLessEqual(sum(len(item["parts"][0]["text"]) for item in result), 24000)
        self.assertLessEqual(len(result), 20)


if __name__ == "__main__":
    unittest.main()
