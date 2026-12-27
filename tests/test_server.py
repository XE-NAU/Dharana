import io
import subprocess
import sys
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from dharana import files
from dharana.accounts import Slowdown
from dharana.app import create_app
from dharana.hub import pen_message
from dharana.server import FULL, WRONG, Settings, create_server
from dharana.store import Invalid

PASSWORD = "correct horse"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
ROOT = Path(__file__).resolve().parent.parent


def new_id():
    return str(uuid.uuid4())


class ServerCase(unittest.TestCase):
    settings = Settings()

    def setUp(self):
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.app = create_server(self.folder, self.settings)
        self.client = TestClient(self.app)

    def create(self, space_id, password=PASSWORD, **more):
        return self.client.post("/api/spaces", json={"id": space_id, "password": password, **more})

    def member(self, space_id, client=None):
        """Creates a space and gives back the headers of someone who is in it."""
        token = self.create(space_id).json()["token"]
        return {"Authorization": f"Bearer {token}", "X-Dharana-Client": client or new_id()}

    def root(self, space_id, headers):
        root = new_id()
        made = self.client.post(f"/w/{space_id}/api/notebooks", json={"id": root, "name": "Plans"}, headers=headers)
        self.assertEqual(made.status_code, 200)
        return root

    def node(self, space_id, headers, root, **data):
        item = {"id": new_id(), "notebook_id": root, "kind": "node", "x": 10, "y": 10, "data": {"title": "A", **data}}
        made = self.client.post(f"/w/{space_id}/api/items", json=item, headers=headers)
        self.assertEqual(made.status_code, 200)
        return made.json()

    def upload(self, space_id, headers, name, content):
        return self.client.post(f"/w/{space_id}/api/files", files={"file": (name, io.BytesIO(content))}, headers=headers)

    def socket(self, space_id, headers):
        socket = self.client.websocket_connect(f"/w/{space_id}/ws")
        socket.__enter__()
        self.addCleanup(socket.__exit__, None, None, None)
        token = headers["Authorization"].split()[1]
        socket.send_json({"type": "hello", "token": token, "client": headers["X-Dharana-Client"]})
        self.assertEqual(socket.receive_json()["type"], "welcome")
        return socket


class AccountsTest(ServerCase):
    def test_a_space_is_created_and_joined_with_its_password(self):
        made = self.create("team-1")
        self.assertEqual(made.status_code, 200)
        joined = self.client.post("/api/join", json={"id": "team-1", "password": PASSWORD})
        self.assertEqual(joined.status_code, 200)
        self.assertNotEqual(joined.json()["token"], made.json()["token"])
        headers = {"Authorization": f"Bearer {joined.json()['token']}"}
        self.assertEqual(self.client.get("/w/team-1/api/notebooks", headers=headers).json(), [])

    def test_only_a_hash_of_the_password_and_the_token_is_kept(self):
        token = self.create("team").json()["token"]
        kept = b"".join(path.read_bytes() for path in self.folder.glob("spaces.db*"))
        self.assertNotIn(PASSWORD.encode(), kept)
        self.assertNotIn(token.encode(), kept)

    def test_bad_ids_short_passwords_and_taken_ids_are_refused(self):
        for space_id in ("ab", "Team", "a b c", "-abc", "../etc", "x" * 33):
            self.assertEqual(self.create(space_id).status_code, 400, space_id)
        self.assertIn("8 characters", self.create("team", "short").json()["detail"])
        self.assertEqual(self.create("team").status_code, 200)
        again = self.create("team", "another password")
        self.assertEqual(again.status_code, 400)
        self.assertIn("already taken", again.json()["detail"])

    def test_a_wrong_password_and_a_missing_space_get_the_same_answer(self):
        self.create("team")
        wrong = self.client.post("/api/join", json={"id": "team", "password": "not the one"})
        missing = self.client.post("/api/join", json={"id": "nobody", "password": PASSWORD})
        self.assertEqual((wrong.status_code, wrong.json()), (401, {"detail": WRONG}))
        self.assertEqual((missing.status_code, missing.json()), (401, {"detail": WRONG}))

    def test_wrong_passwords_are_slowed_down(self):
        self.create("team")
        for _ in range(5):
            self.assertEqual(self.client.post("/api/join", json={"id": "team", "password": "guess"}).status_code, 401)
        stopped = self.client.post("/api/join", json={"id": "team", "password": PASSWORD})
        self.assertEqual(stopped.status_code, 429)
        self.assertIn("Wait 15 minutes", stopped.json()["detail"])
        other = self.create("other")
        self.assertEqual(other.status_code, 200)

    def test_a_made_up_address_header_does_not_get_round_the_slowdown(self):
        self.create("team")
        for number in range(5):
            headers = {"X-Real-IP": f"9.9.9.{number}", "X-Forwarded-For": f"8.8.8.{number}"}
            self.client.post("/api/join", json={"id": "team", "password": "guess"}, headers=headers)
        stopped = self.client.post("/api/join", json={"id": "team", "password": PASSWORD}, headers={"X-Real-IP": "7.7.7.7"})
        self.assertEqual(stopped.status_code, 429)

    def test_leaving_forgets_the_token(self):
        headers = self.member("team")
        self.assertEqual(self.client.get("/w/team/api/notebooks", headers=headers).status_code, 200)
        self.assertEqual(self.client.post("/api/leave", headers=headers).status_code, 200)
        self.assertEqual(self.client.get("/w/team/api/notebooks", headers=headers).status_code, 401)

    def test_both_programs_say_which_one_they_are(self):
        self.assertEqual(self.client.get("/api/config").json(), {"mode": "server", "invite": False})
        self.assertEqual(self.client.get("/healthz").json(), {"ok": True})
        desktop = TestClient(create_app(self.folder / "desktop"), base_url="http://127.0.0.1")
        self.assertEqual(desktop.get("/api/config").json(), {"mode": "desktop"})


class ProxyTest(ServerCase):
    settings = Settings(behind_proxy=True)

    def test_behind_the_hosts_proxy_each_visitor_is_slowed_down_by_their_own_address(self):
        self.create("team")
        guesser = {"X-Forwarded-For": "203.0.113.5, 198.51.100.7"}
        for _ in range(5):
            self.assertEqual(self.client.post("/api/join", json={"id": "team", "password": "guess"}, headers=guesser).status_code, 401)
        self.assertEqual(self.client.post("/api/join", json={"id": "team", "password": PASSWORD}, headers=guesser).status_code, 429)
        # The last address in the list is the one the proxy itself saw, so putting another in front changes nothing.
        faked = {"X-Forwarded-For": "1.2.3.4, 198.51.100.7"}
        self.assertEqual(self.client.post("/api/join", json={"id": "team", "password": PASSWORD}, headers=faked).status_code, 429)
        other = {"X-Forwarded-For": "198.51.100.99"}
        self.assertEqual(self.client.post("/api/join", json={"id": "team", "password": PASSWORD}, headers=other).status_code, 200)


class SlowdownTest(unittest.TestCase):
    def test_a_key_waits_after_too_many_and_starts_fresh_when_the_time_is_over(self):
        slow = Slowdown()
        with mock.patch("dharana.accounts.time.time", return_value=1000):
            for _ in range(3):
                self.assertEqual(slow.wait("key", 3), 0)
                slow.add("key")
            self.assertEqual(slow.wait("key", 3), 15 * 60)
            self.assertEqual(slow.wait("other", 3), 0)
        with mock.patch("dharana.accounts.time.time", return_value=1000 + 15 * 60 + 1):
            self.assertEqual(slow.wait("key", 3), 0)
            slow.add("key")
            self.assertEqual(slow.wait("key", 3), 0)


class InviteTest(ServerCase):
    settings = Settings(invite="open sesame", max_spaces=2)

    def test_creating_needs_the_invite_code_and_joining_does_not(self):
        self.assertTrue(self.client.get("/api/config").json()["invite"])
        self.assertEqual(self.create("team").status_code, 403)
        self.assertEqual(self.create("team", invite="wrong").status_code, 403)
        self.assertEqual(self.create("team", invite="open sesame").status_code, 200)
        self.assertEqual(self.client.post("/api/join", json={"id": "team", "password": PASSWORD}).status_code, 200)

    def test_wrong_invite_codes_are_slowed_down(self):
        for _ in range(5):
            self.assertEqual(self.create("team", invite="guess").status_code, 403)
        self.assertEqual(self.create("team", invite="open sesame").status_code, 429)

    def test_the_server_holds_only_so_many_spaces(self):
        self.assertEqual(self.create("one", invite="open sesame").status_code, 200)
        self.assertEqual(self.create("two", invite="open sesame").status_code, 200)
        full = self.create("three", invite="open sesame")
        self.assertEqual(full.status_code, 403)
        self.assertIn("as many shared spaces", full.json()["detail"])


class WallsTest(ServerCase):
    def test_every_route_of_a_space_needs_its_token(self):
        headers = self.member("team")
        root = self.root("team", headers)
        item = self.node("team", headers, root)
        calls = [
            ("GET", "/w/team/api/notebooks", None),
            ("POST", "/w/team/api/notebooks", {"id": new_id(), "name": "X"}),
            ("PATCH", f"/w/team/api/notebooks/{root}", {"name": "X"}),
            ("DELETE", f"/w/team/api/notebooks/{root}", None),
            ("GET", f"/w/team/api/notebooks/{root}/canvas", None),
            ("POST", "/w/team/api/items", {"id": new_id(), "notebook_id": root, "kind": "node"}),
            ("PATCH", f"/w/team/api/items/{item['id']}", {"x": 5}),
            ("POST", "/w/team/api/new-file", {"kind": "txt", "name": "a"}),
            ("GET", f"/w/team/api/text/{item['id']}", None),
            ("PUT", f"/w/team/api/text/{item['id']}", {"text": "x"}),
            ("GET", f"/w/team/api/sheet/{item['id']}", None),
            ("POST", "/w/team/api/fetch-image", {"url": "https://example.com/a.png"}),
            ("GET", "/w/team/api/preview?url=https://example.com", None),
            ("POST", "/w/team/api/discard", {"file": "0" * 32}),
            ("GET", "/w/team/api/colors", None),
        ]
        for method, path, body in calls:
            for bad in ({}, {"Authorization": "Bearer nonsense"}, {"Authorization": headers["Authorization"][:-2]}):
                answer = self.client.request(method, path, json=body, headers=bad)
                self.assertEqual(answer.status_code, 401, f"{method} {path}")
        self.assertEqual(self.upload("team", {}, "a.txt", b"x").status_code, 401)
        self.assertEqual(self.client.get(f"/w/team/api/notebooks/{root}/canvas", headers=headers).status_code, 200)

    def test_a_token_for_one_space_cannot_read_or_change_another(self):
        ours = self.member("ours")
        theirs = self.member("theirs")
        root = self.root("theirs", theirs)
        item = self.node("theirs", theirs, root)
        stored = self.upload("theirs", theirs, "secret.txt", b"secret").json()

        self.assertEqual(self.client.get("/w/theirs/api/notebooks", headers=ours).status_code, 401)
        self.assertEqual(self.client.patch(f"/w/theirs/api/items/{item['id']}", json={"x": 9}, headers=ours).status_code, 401)
        # Their ids mean nothing inside our own space either.
        self.assertEqual(self.client.get(f"/w/ours/api/notebooks/{root}/canvas", headers=ours).status_code, 404)
        self.assertEqual(self.client.patch(f"/w/ours/api/items/{item['id']}", json={"x": 9}, headers=ours).status_code, 404)
        self.assertEqual(self.client.post("/w/ours/api/discard", json={"file": stored["file"]}, headers=ours).status_code, 200)
        self.assertEqual(self.client.get(f"/f/theirs/{stored['file']}/{stored['key']}").content, b"secret")
        self.assertEqual(self.client.get("/w/nobody/api/notebooks", headers=ours).status_code, 401)
        for path in ("/w/ours/../theirs/api/notebooks", "/w/ours/api/../../theirs/api/notebooks", "/w/ours%2F..%2Ftheirs/api/notebooks"):
            self.assertIn(self.client.get(path, headers=ours).status_code, (401, 404), path)
        unchanged = self.client.get(f"/w/theirs/api/notebooks/{root}/canvas", headers=theirs).json()["items"][0]
        self.assertEqual(unchanged["x"], 10)

    def test_what_belongs_to_the_users_own_pc_is_not_on_the_server(self):
        headers = self.member("team")
        for path in ("/api/open", "/api/export", "/api/recognize"):
            self.assertEqual(self.client.post(f"/w/team{path}", json={}, headers=headers).status_code, 404, path)
            self.assertEqual(self.client.post(path, json={}).status_code, 404, path)
        for path in ("/w/team/docs", "/w/team/openapi.json", "/w/team/files/x", "/docs", "/openapi.json", "/api/notebooks"):
            self.assertEqual(self.client.get(path, headers=headers).status_code, 404, path)

    def test_another_site_may_call_with_a_token_but_gets_no_cookies(self):
        headers = self.member("team")
        ask = {"Origin": "http://127.0.0.1:8765", "Access-Control-Request-Method": "PATCH",
               "Access-Control-Request-Headers": "authorization,content-type,x-dharana-client"}
        allowed = self.client.options("/w/team/api/items/x", headers=ask)
        self.assertEqual(allowed.status_code, 200)
        self.assertEqual(allowed.headers["access-control-allow-origin"], "*")
        self.assertNotIn("access-control-allow-credentials", allowed.headers)
        answer = self.client.get("/w/team/api/notebooks", headers={**headers, "Origin": "https://evil.example"})
        self.assertEqual(answer.headers["access-control-allow-origin"], "*")
        self.assertNotIn("set-cookie", answer.headers)
        # The same hostile page without a token gets nothing.
        self.assertEqual(self.client.get("/w/team/api/notebooks", headers={"Origin": "https://evil.example"}).status_code, 401)

    def test_what_other_screens_draw_must_be_the_right_kind_of_value(self):
        headers = self.member("team")
        root = self.root("team", headers)
        stroke = {"id": new_id(), "notebook_id": root, "kind": "stroke", "x": 0, "y": 0}
        bad = [{"points": "boom"}, {"points": [1]}, {"points": [1, "2"]}, {"points": [1, 2], "width": "wide"}, {"name": 5}]
        for data in bad:
            answer = self.client.post("/w/team/api/items", json={**stroke, "data": data}, headers=headers)
            self.assertEqual(answer.status_code, 400, data)
        good = {"points": [1, 2, 3, 4], "color": "#112233", "width": 4}
        self.assertEqual(self.client.post("/w/team/api/items", json={**stroke, "data": good}, headers=headers).status_code, 200)
        spoil = self.client.patch(f"/w/team/api/items/{stroke['id']}", json={"data": {"points": None, "title": 3}}, headers=headers)
        self.assertEqual(spoil.status_code, 400)
        big = self.client.patch(f"/w/team/api/items/{stroke['id']}", json={"data": {"note": "x" * 600_000}}, headers=headers)
        self.assertEqual(big.status_code, 400)


class FilesTest(ServerCase):
    def test_a_file_link_works_for_that_file_only(self):
        headers = self.member("team")
        other = self.member("other")
        first = self.upload("team", headers, "a.txt", b"first").json()
        second = self.upload("team", headers, "b.txt", b"second").json()
        elsewhere = self.upload("other", other, "c.txt", b"third").json()

        self.assertEqual(self.client.get(f"/f/team/{first['file']}/{first['key']}").content, b"first")
        for space, stored, key in [
            ("team", second["file"], first["key"]),
            ("team", first["file"], second["key"]),
            ("other", first["file"], first["key"]),
            ("team", elsewhere["file"], elsewhere["key"]),
            ("team", first["file"], "0" * 40),
            ("team", first["file"], first["key"][:-1]),
            ("team", "..", first["key"]),
        ]:
            self.assertEqual(self.client.get(f"/f/{space}/{stored}/{key}").status_code, 404)
        # The token is no way in either: links are the only way to a stored file.
        self.assertEqual(self.client.get(f"/w/team/files/{first['file']}", headers=headers).status_code, 404)

    def test_a_stored_web_page_is_downloaded_and_never_run(self):
        headers = self.member("team")
        for name in ("page.html", "page.htm", "script.js", "picture.svg", "paper.pdf", "noending"):
            stored = self.upload("team", headers, name, b"<script>alert(1)</script>").json()
            got = self.client.get(f"/f/team/{stored['file']}/{stored['key']}")
            self.assertEqual(got.headers["x-content-type-options"], "nosniff", name)
            self.assertIn("sandbox", got.headers["content-security-policy"], name)
            self.assertTrue(got.headers["content-disposition"].startswith("attachment"), name)
            self.assertNotIn("html", got.headers["content-type"], name)
            self.assertNotIn("javascript", got.headers["content-type"], name)

    def test_a_plain_picture_is_shown_and_can_be_drawn_by_the_desktop_page(self):
        headers = self.member("team")
        stored = self.upload("team", headers, "photo.png", PNG).json()
        got = self.client.get(f"/f/team/{stored['file']}/{stored['key']}")
        self.assertEqual(got.headers["content-type"], "image/png")
        self.assertTrue(got.headers["content-disposition"].startswith("inline"))
        self.assertEqual(got.headers["access-control-allow-origin"], "*")
        self.assertIn("sandbox", got.headers["content-security-policy"])
        asked = self.client.get(f"/f/team/{stored['file']}/{stored['key']}?download=1")
        self.assertTrue(asked.headers["content-disposition"].startswith("attachment"))

    def test_a_new_file_and_a_saved_text_come_with_a_link(self):
        headers = self.member("team")
        root = self.root("team", headers)
        stored = self.client.post("/w/team/api/new-file", json={"kind": "txt", "name": "notes"}, headers=headers).json()
        item = self.node("team", headers, root, type="file", **stored)
        saved = self.client.put(f"/w/team/api/text/{item['id']}", json={"text": "hello"}, headers=headers)
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(self.client.get(f"/f/team/{stored['file']}/{stored['key']}").content, b"hello")

    def test_a_space_may_only_have_so_many_things_fetched_from_the_web(self):
        headers = self.member("team")
        with mock.patch("dharana.server.FETCHES", 2):
            answers = [
                self.client.post("/w/team/api/fetch-image", json={"url": "http://127.0.0.1/a.png"}, headers=headers).status_code
                for _ in range(3)
            ]
            again = self.client.get("/w/team/api/preview?url=http://127.0.0.1/", headers=headers).status_code
        self.assertEqual((answers, again), ([400, 400, 429], 429))

    def test_an_excel_file_that_unpacks_too_big_is_refused(self):
        import zipfile

        headers = self.member("team")
        packed = io.BytesIO()
        with zipfile.ZipFile(packed, "w", zipfile.ZIP_DEFLATED) as book:
            book.writestr("xl/worksheets/sheet1.xml", b"0" * (11 * 1024 * 1024))
        answer = self.upload("team", headers, "bomb.xlsx", packed.getvalue())
        self.assertEqual(answer.status_code, 400)
        self.assertIn("too big to open", answer.json()["detail"])
        self.assertEqual(list((self.folder / "spaces" / "s-team" / "files").iterdir()), [])


class LimitsTest(ServerCase):
    settings = Settings(max_upload=1024 * 1024, max_space=400 * 1024)

    def test_an_upload_over_the_limit_is_refused(self):
        headers = self.member("team")
        over = self.upload("team", headers, "big.bin", b"x" * (1024 * 1024 + 10))
        self.assertEqual(over.status_code, 400)
        way_over = self.upload("team", headers, "huge.bin", b"x" * (3 * 1024 * 1024))
        self.assertEqual(way_over.status_code, 413)
        long_join = self.client.post("/api/join", json={"id": "team", "password": "x" * 20000})
        self.assertEqual(long_join.status_code, 413)

    def test_each_kind_of_route_takes_only_what_it_needs(self):
        headers = self.member("team")
        root = self.root("team", headers)
        note = {"id": new_id(), "notebook_id": root, "kind": "text", "data": {"text": "x" * (1024 * 1024 + 10)}}
        self.assertEqual(self.client.post("/w/team/api/items", json=note, headers=headers).status_code, 413)
        cells = {"sheet": "Sheet1", "cells": {"A1": "x" * (1024 * 1024 + 10)}}
        self.assertEqual(self.client.put(f"/w/team/api/sheet/{new_id()}", json=cells, headers=headers).status_code, 413)

    def test_a_body_that_does_not_say_its_length_is_cut_off_at_the_limit(self):
        headers = self.member("team")
        read = []

        def parts():
            for _ in range(40):
                read.append(1)
                yield b"x" * (100 * 1024)

        answer = self.client.post("/w/team/api/notebooks", content=parts(), headers=headers)
        self.assertIn(answer.status_code, (400, 413))
        self.assertEqual(self.client.get("/w/team/api/notebooks", headers=headers).json(), [])

    def test_a_full_space_takes_nothing_more_but_can_still_be_tidied(self):
        headers = self.member("team")
        root = self.root("team", headers)
        item = self.node("team", headers, root)
        self.assertEqual(self.upload("team", headers, "a.bin", b"x" * 250_000).status_code, 200)
        refused = self.upload("team", headers, "b.bin", b"x" * 250_000)
        self.assertEqual((refused.status_code, refused.json()["detail"]), (400, FULL))
        self.assertEqual(self.upload("team", headers, "c.bin", b"x" * 100_000).status_code, 200)
        self.assertEqual(self.upload("team", headers, "d.bin", b"x" * 100_000).status_code, 400)

        self.app.state.server.spaces["team"].size = 400 * 1024
        new = {"id": new_id(), "notebook_id": root, "kind": "node", "data": {}}
        self.assertEqual(self.client.post("/w/team/api/items", json=new, headers=headers).json()["detail"], FULL)
        self.assertEqual(self.client.post("/w/team/api/notebooks", json={"id": new_id(), "name": "N"}, headers=headers).status_code, 400)
        self.assertEqual(self.client.patch(f"/w/team/api/items/{item['id']}", json={"data": {"title": "B"}}, headers=headers).status_code, 400)
        self.assertEqual(self.client.patch(f"/w/team/api/items/{item['id']}", json={"x": 50}, headers=headers).status_code, 200)
        self.assertEqual(self.client.patch(f"/w/team/api/items/{item['id']}", json={"deleted": True}, headers=headers).status_code, 200)
        self.assertEqual(self.client.delete(f"/w/team/api/notebooks/{root}", headers=headers).status_code, 200)


class TogetherTest(ServerCase):
    def test_many_requests_at_once_all_land(self):
        import threading

        headers = self.member("team")
        root = self.root("team", headers)
        problems = []

        def work(number):
            for step in range(15):
                item = {"id": new_id(), "notebook_id": root, "kind": "text", "x": number, "y": step, "data": {"text": "x"}}
                made = self.client.post("/w/team/api/items", json=item, headers=headers)
                moved = self.client.patch(f"/w/team/api/items/{item['id']}", json={"x": 500}, headers=headers)
                read = self.client.get(f"/w/team/api/notebooks/{root}/canvas", headers=headers)
                if (made.status_code, moved.status_code, read.status_code) != (200, 200, 200):
                    problems.append((made.status_code, moved.status_code, read.status_code))

        threads = [threading.Thread(target=work, args=(number,)) for number in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(problems, [])
        items = self.client.get(f"/w/team/api/notebooks/{root}/canvas", headers=headers).json()["items"]
        self.assertEqual((len(items), {item["x"] for item in items}), (120, {500}))


class LiveTest(ServerCase):
    def test_a_socket_hears_other_peoples_changes_and_not_its_own(self):
        ada = self.member("team")
        ben = {**ada, "X-Dharana-Client": new_id()}
        ada_socket = self.socket("team", ada)
        ben_socket = self.socket("team", ben)
        self.assertEqual(ada_socket.receive_json(), {"type": "people", "count": 2})

        root = self.root("team", ada)
        self.assertEqual(ben_socket.receive_json(), {"type": "root", "root": {"id": root, "name": "Plans"}})
        item = self.node("team", ada, root)
        self.assertEqual(ben_socket.receive_json(), {"type": "item", "item": item, "new": True, "deleted": False, "saved": False})

        moved = self.client.patch(f"/w/team/api/items/{item['id']}", json={"x": 70, "data": {"done": True}}, headers=ben).json()
        heard = ada_socket.receive_json()
        self.assertEqual(heard, {"type": "item", "item": moved, "new": False, "deleted": False, "saved": False})
        self.assertEqual((heard["item"]["x"], heard["item"]["data"]), (70, {"title": "A", "done": True}))

        self.client.patch(f"/w/team/api/items/{item['id']}", json={"deleted": True}, headers=ada)
        self.assertTrue(ben_socket.receive_json()["deleted"])
        # A change to a deleted item still says it is deleted, so nobody brings it back by mistake.
        self.client.patch(f"/w/team/api/items/{item['id']}", json={"w": 300}, headers=ada)
        self.assertTrue(ben_socket.receive_json()["deleted"])

        self.client.delete(f"/w/team/api/notebooks/{root}", headers=ben)
        self.assertEqual(ada_socket.receive_json(), {"type": "root-gone", "id": root})

    def test_saving_a_file_says_so(self):
        ada = self.member("team")
        ben_socket = self.socket("team", {**ada, "X-Dharana-Client": new_id()})
        root = self.root("team", ada)
        stored = self.client.post("/w/team/api/new-file", json={"kind": "txt", "name": "notes"}, headers=ada).json()
        item = self.node("team", ada, root, type="file", **stored)
        self.client.put(f"/w/team/api/text/{item['id']}", json={"text": "hello"}, headers=ada)
        heard = [ben_socket.receive_json() for _ in range(3)]
        self.assertEqual([message["type"] for message in heard], ["root", "item", "item"])
        self.assertEqual([message.get("saved") for message in heard], [None, False, True])
        self.assertEqual(heard[2]["item"]["data"]["size"], 5)

    def test_a_socket_in_another_space_hears_nothing(self):
        ours = self.member("ours")
        theirs = self.member("theirs")
        their_socket = self.socket("theirs", theirs)
        self.root("ours", ours)
        root = self.root("theirs", {**theirs, "X-Dharana-Client": new_id()})
        self.assertEqual(their_socket.receive_json()["root"]["id"], root)

    def test_a_socket_without_a_good_token_is_closed(self):
        ours = self.member("ours")
        self.member("theirs")
        token = ours["Authorization"].split()[1]
        hellos = [
            {"type": "hello", "token": "nonsense", "client": new_id()},
            {"type": "hello", "client": new_id()},
            {"type": "hello", "token": token, "client": "<script>"},
            {"type": "pen", "id": new_id()},
            ["hello"],
        ]
        for space, hello in [("ours", hello) for hello in hellos] + [("theirs", {"type": "hello", "token": token, "client": new_id()})]:
            with self.client.websocket_connect(f"/w/{space}/ws") as socket:
                socket.send_json(hello)
                with self.assertRaises(WebSocketDisconnect) as closed:
                    socket.receive_json()
                self.assertEqual(closed.exception.code, 4401, hello)
        with self.client.websocket_connect("/w/ours/ws") as socket:
            socket.send_text("not json")
            with self.assertRaises(WebSocketDisconnect):
                socket.receive_json()

    def test_leaving_closes_the_sockets_of_that_token(self):
        ada = self.member("team")
        socket = self.socket("team", ada)
        self.client.post("/api/leave", headers=ada)
        with self.assertRaises(WebSocketDisconnect) as closed:
            socket.receive_json()
        self.assertEqual(closed.exception.code, 4401)

    def test_a_line_being_drawn_is_passed_on_but_never_kept(self):
        ada = self.member("team")
        ben = {**ada, "X-Dharana-Client": new_id()}
        ada_socket = self.socket("team", ada)
        ben_socket = self.socket("team", ben)
        ada_socket.receive_json()
        root = self.root("team", ada)
        ben_socket.receive_json()

        pen = {"type": "pen", "id": new_id(), "root": root, "parent": None, "color": "#112233", "width": 4, "points": [1, 2, 3, 4]}
        ada_socket.send_json({**pen, "extra": "<script>"})
        self.assertEqual(ben_socket.receive_json(), pen)
        ada_socket.send_json({"type": "pen", "id": pen["id"], "root": root, "parent": None, "end": True})
        self.assertEqual(ben_socket.receive_json(), {"type": "pen", "id": pen["id"], "root": root, "parent": None, "end": True})
        self.assertEqual(self.client.get(f"/w/team/api/notebooks/{root}/canvas", headers=ada).json()["items"], [])

        # Anything that is not a proper line is dropped, and the next good one still arrives.
        ada_socket.send_json({**pen, "points": [1, 2, "x", 4]})
        ada_socket.send_json({**pen, "points": [0] * 5000})
        ada_socket.send_json({**pen, "color": "red; background: url(x)"})
        ada_socket.send_json({"type": "item", "item": {"id": "x"}, "deleted": True})
        ada_socket.send_json({**pen, "points": [5, 6]})
        self.assertEqual(ben_socket.receive_json()["points"], [5, 6])

    def test_one_address_cannot_hold_many_sockets_that_never_sign_in(self):
        waiting = []
        for _ in range(8):
            socket = self.client.websocket_connect("/w/team/ws")
            socket.__enter__()
            self.addCleanup(socket.__exit__, None, None, None)
            waiting.append(socket)
        with self.assertRaises(WebSocketDisconnect):
            with self.client.websocket_connect("/w/team/ws"):
                pass
        # Once one of them is gone there is room again.
        waiting[0].send_json({"type": "hello", "token": "nonsense", "client": new_id()})
        with self.assertRaises(WebSocketDisconnect):
            waiting[0].receive_json()
        ada = self.member("team")
        self.socket("team", ada)

    def test_a_giant_message_closes_the_socket(self):
        ada = self.member("team")
        socket = self.socket("team", ada)
        socket.send_text("x" * 40_000)
        with self.assertRaises(WebSocketDisconnect) as closed:
            socket.receive_json()
        self.assertEqual(closed.exception.code, 4413)

    def test_the_count_of_people_follows_who_is_connected(self):
        ada = self.member("team")
        ada_socket = self.socket("team", ada)
        with self.client.websocket_connect("/w/team/ws") as ben_socket:
            ben_socket.send_json({"type": "hello", "token": ada["Authorization"].split()[1], "client": new_id()})
            self.assertEqual(ben_socket.receive_json(), {"type": "welcome", "people": 2})
            self.assertEqual(ada_socket.receive_json(), {"type": "people", "count": 2})
        self.assertEqual(ada_socket.receive_json(), {"type": "people", "count": 1})


class PenMessageTest(unittest.TestCase):
    def test_only_the_known_parts_of_a_line_are_kept(self):
        root = new_id()
        line = {"type": "pen", "id": new_id(), "root": root, "parent": None, "color": "#abcdef", "width": 2, "points": [0, 0, 5.5, 7]}
        self.assertEqual(pen_message({**line, "from": "someone", "html": "<b>"}), line)
        for wrong in ({"id": "short"}, {"root": 5}, {"parent": "../x"}, {"width": 500}, {"width": True}, {"points": [1, 2, 3]},
                      {"points": [float("nan"), 1]}, {"points": []}, {"color": "#12"}):
            self.assertIsNone(pen_message({**line, **wrong}), wrong)


class FetchTest(unittest.TestCase):
    def test_a_name_that_leads_to_a_private_address_after_all_is_refused(self):
        import http.server
        import threading

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Type", "image/png")
                self.end_headers()
                self.wfile.write(PNG)

            def log_message(self, *args):
                pass

        local = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=local.serve_forever, daemon=True).start()
        self.addCleanup(local.shutdown)
        address = f"http://127.0.0.1:{local.server_port}/a.png"
        # The first look-up is made to pass, as it would when a name changes where it points between two look-ups.
        with mock.patch("dharana.files.check_public"), mock.patch("urllib.request.getproxies", return_value={}):
            with self.assertRaises(Invalid):
                files.open_public(address)
        for private in ("127.0.0.1", "10.0.0.5", "169.254.169.254", "::1", "::ffff:127.0.0.1", "fd12::1", "192.168.1.1"):
            with self.assertRaises(Invalid):
                files.check_address(private)
        files.check_address("93.184.216.34")


class LinuxTest(unittest.TestCase):
    def test_the_server_starts_without_anything_from_windows_or_the_desktop(self):
        script = """
import importlib.abc, sys, tempfile

BLOCKED = ("winrt", "webview", "clr", "pythonnet", "win32api", "win32con", "win32gui", "pywintypes", "comtypes", "PyInstaller")

class Block(importlib.abc.MetaPathFinder):
    def find_spec(self, name, path, target=None):
        if name.split(".")[0] in BLOCKED:
            raise ImportError(f"{name} is not on the server")

sys.meta_path.insert(0, Block())
import os
if hasattr(os, "startfile"):
    del os.startfile

import server_main
from fastapi.testclient import TestClient

with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
    client = TestClient(server_main.create_server(folder))
    assert client.get("/healthz").json() == {"ok": True}
    made = client.post("/api/spaces", json={"id": "linux", "password": "long enough"})
    headers = {"Authorization": "Bearer " + made.json()["token"]}
    assert client.get("/w/linux/api/notebooks", headers=headers).json() == []
assert not [name for name in sys.modules if name.split(".")[0] in BLOCKED]
print("started")
"""
        done = subprocess.run([sys.executable, "-W", "ignore", "-c", script], cwd=ROOT, capture_output=True, text=True, timeout=120)
        self.assertEqual(done.stdout.strip(), "started", done.stderr)

    def test_started_as_root_it_takes_the_data_folder_and_becomes_an_ordinary_user(self):
        import server_main

        calls = []
        user = mock.Mock(pw_uid=1000, pw_gid=1000, pw_dir="/home/dharana")
        system = {
            "geteuid": lambda: 0,
            "chown": lambda path, uid, gid: calls.append(("chown", Path(path).name, uid, gid)),
            "setgroups": lambda groups: calls.append(("setgroups", groups)),
            "setgid": lambda gid: calls.append(("setgid", gid)),
            "setuid": lambda uid: calls.append(("setuid", uid)),
        }
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / "spaces.db").write_bytes(b"")
            with mock.patch.multiple(server_main.os, create=True, **system), mock.patch.dict(server_main.os.environ), \
                    mock.patch.dict(sys.modules, {"pwd": mock.Mock(getpwnam=lambda name: user)}):
                server_main.leave_root(Path(folder))
            name = Path(folder).name
        # The folder and what is in it change hands first. Root is given up last, when nothing else needs it.
        self.assertEqual(calls, [("chown", name, 1000, 1000), ("chown", "spaces.db", 1000, 1000),
                                 ("setgroups", []), ("setgid", 1000), ("setuid", 1000)])

    def test_started_as_an_ordinary_user_it_changes_nothing(self):
        import server_main

        with mock.patch.object(server_main.os, "geteuid", lambda: 1000, create=True), \
                mock.patch.object(server_main.os, "setuid", side_effect=AssertionError, create=True):
            server_main.leave_root(Path("."))


if __name__ == "__main__":
    unittest.main()
