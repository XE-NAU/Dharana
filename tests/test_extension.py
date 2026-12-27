import re
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from dharana.app import PICKED, create_app
from main import KNOWN_PORTS, listen

EXTENSION = {"Origin": "chrome-extension://abcdefghijklmnopabcdefghijklmnop"}
WEB_PAGES = ("https://example.com", "http://127.0.0.1.example.com", "http://localhost:8765", "null")


def new_id():
    return str(uuid.uuid4())


class ExtensionTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.app = create_app(folder.name, launch=lambda *args: None)
        self.client = TestClient(self.app, base_url="http://127.0.0.1")

    def pick(self, code, source="example.com", headers=EXTENSION, **more):
        body = {"id": new_id(), "hex": code, "source": source, **more}
        return self.client.post(PICKED, json=body, headers=headers)

    def saved(self):
        return [(colour["hex"], colour["source"]) for colour in self.client.get("/api/colors").json()["saved"]]

    def test_the_app_says_who_it_is(self):
        self.assertEqual(self.client.get("/api/hello", headers=EXTENSION).json(), {"app": "dharana"})

    def test_an_extension_adds_a_colour_with_where_it_came_from(self):
        self.client.post("/api/colors", json={"id": new_id(), "hex": "#111111"})

        answer = self.pick("#0D9488", "docs.example.com")

        self.assertEqual(answer.status_code, 200)
        self.assertEqual(answer.json(), {"ok": True})
        self.assertEqual(self.saved(), [("#111111", ""), ("#0d9488", "docs.example.com")])

    def test_the_same_colour_sent_again_is_still_one_swatch(self):
        first = {"id": new_id(), "hex": "#0d9488", "source": "example.com"}
        for body in (first, first, {**first, "id": new_id()}):
            self.assertEqual(self.client.post(PICKED, json=body, headers=EXTENSION).status_code, 200)
        self.assertEqual(self.saved(), [("#0d9488", "example.com")])

    def test_an_extension_may_do_nothing_else(self):
        tried = 0
        for route in self.app.routes:
            path = re.sub(r"\{[^}]*\}", new_id(), route.path)
            for method in getattr(route, "methods", None) or ():
                if method in ("GET", "HEAD") or (method, path) == ("POST", PICKED):
                    continue
                answer = self.client.request(method, path, json={}, headers=EXTENSION)
                self.assertEqual(answer.status_code, 403, f"{method} {path}")
                tried += 1
        self.assertGreater(tried, 15)

        colour = {"id": new_id(), "hex": "#0d9488"}
        self.assertEqual(self.client.post("/api/colors", json=colour, headers=EXTENSION).status_code, 403)
        self.assertEqual(self.client.post(PICKED + "/", json=colour, headers=EXTENSION).status_code, 403)
        self.assertEqual(self.saved(), [])

    def test_a_web_page_may_not_add_a_colour(self):
        for origin in WEB_PAGES + ("moz-extension://abc", "chrome-extension.example.com"):
            for path in (PICKED, "/api/colors"):
                answer = self.client.post(path, json={"id": new_id(), "hex": "#0d9488"}, headers={"Origin": origin})
                self.assertEqual(answer.status_code, 403, f"{origin} {path}")
        self.assertEqual(self.saved(), [])

    def test_bad_colours_and_sources_are_refused(self):
        for code in ("red", "#12345", "#12345g", "0d9488", "#0d9488ff", "<b>", ""):
            self.assertEqual(self.pick(code).status_code, 400, code)
        long_name = "a" * 101
        for source in ("<script>alert(1)</script>", 'x" onmouseover="y', "exa\nmple.com", "ex\u00e4mple.com", long_name):
            self.assertEqual(self.pick("#0d9488", source).status_code, 400, source)
        bad_id = self.client.post(PICKED, json={"id": "../x", "hex": "#0d9488"}, headers=EXTENSION)
        self.assertEqual(bad_id.status_code, 400)
        self.assertEqual(self.saved(), [])

    def test_a_large_request_from_an_extension_is_refused(self):
        self.assertEqual(self.pick("#0d9488", padding="x" * 400).status_code, 403)
        self.assertEqual(self.saved(), [])

    def test_an_extension_cannot_fill_the_app_with_colours(self):
        with mock.patch("dharana.app.MAX_SAVED", 2):
            answers = [self.pick(code).status_code for code in ("#000001", "#000002", "#000003")]
        self.assertEqual(answers, [200, 200, 400])
        self.assertEqual(len(self.saved()), 2)


class PortTest(unittest.TestCase):
    def test_a_busy_port_is_skipped_for_the_next_one(self):
        busy = listen([0])
        self.addCleanup(busy.close)
        spare = listen([0])
        free = spare.getsockname()[1]
        spare.close()

        found = listen([busy.getsockname()[1], free, 0])
        self.addCleanup(found.close)

        self.assertEqual(found.getsockname()[1], free)

    def test_the_extension_looks_on_the_same_ports_as_the_app(self):
        script = (Path(__file__).parent.parent / "extension" / "queue.js").read_text(encoding="utf-8")
        listed = re.search(r"PORTS = \[([^\]]*)\]", script).group(1)
        self.assertEqual([int(port) for port in listed.split(",")], KNOWN_PORTS)


if __name__ == "__main__":
    unittest.main()
