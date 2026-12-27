import asyncio
import io
import json
import os
import socketserver
import sqlite3
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import uuid
import zipfile
import zlib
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


# A password is made cheap to work out here, so the many spaces these tests create do not take minutes.
QUICK = (2**10, 8, 1)


class ServerCase(unittest.TestCase):
    settings = Settings(open=True)

    def setUp(self):
        quick = mock.patch("dharana.accounts.SCRYPT", QUICK, create=True)
        quick.start()
        self.addCleanup(quick.stop)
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
        self.assertEqual(self.client.get("/api/config").json(), {"mode": "server", "invite": False, "create": True})
        self.assertEqual(self.client.get("/healthz").json(), {"ok": True})
        desktop = TestClient(create_app(self.folder / "desktop"), base_url="http://127.0.0.1")
        self.assertEqual(desktop.get("/api/config").json(), {"mode": "desktop"})


class ProxyTest(ServerCase):
    settings = Settings(open=True, address_header="X-Forwarded-For")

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
    settings = Settings(open=True, max_upload=1024 * 1024, max_space=400 * 1024)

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

        self.app.state.server.spaces["team"].sizes["0" * 32] = 400 * 1024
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

        asked = []

        class Counting(http.server.HTTPServer):
            def get_request(self):
                asked.append(1)
                return super().get_request()

        local = Counting(("127.0.0.1", 0), Handler)
        threading.Thread(target=local.serve_forever, daemon=True).start()
        self.addCleanup(local.shutdown)
        address = f"http://127.0.0.1:{local.server_port}/a.png"
        closed = f"http://127.0.0.1:{local.server_port + 1}/a.png"
        # The first look-up is made to pass, as it would when a name changes where it points between two look-ups.
        with mock.patch("dharana.files.check_public"), mock.patch("urllib.request.getproxies", return_value={}):
            answers = []
            for target in (address, closed):
                with self.assertRaises(Invalid) as refused:
                    files.open_public(target)
                answers.append(str(refused.exception))
        # Nothing was connected to, and an open port gets the same answer as a closed one.
        self.assertEqual(asked, [])
        self.assertEqual(answers[0], answers[1])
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
from dharana.server import Settings
from fastapi.testclient import TestClient

with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
    client = TestClient(server_main.create_server(folder, Settings(open=True)))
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
            "chown": lambda path, uid, gid, follow_symlinks: calls.append(("chown", Path(path).name, uid, gid, follow_symlinks)),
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
        # A link in the folder is handed over itself: following it could give away any file on the computer.
        self.assertEqual(calls, [("chown", name, 1000, 1000, False), ("chown", "spaces.db", 1000, 1000, False),
                                 ("setgroups", []), ("setgid", 1000), ("setuid", 1000)])

    def test_when_it_cannot_stop_being_root_it_does_not_start(self):
        import server_main

        user = mock.Mock(pw_uid=1000, pw_gid=1000, pw_dir="/home/dharana")
        system = {"geteuid": lambda: 0, "chown": mock.Mock(), "setgroups": mock.Mock(), "setgid": mock.Mock(side_effect=PermissionError("no"))}
        with mock.patch.multiple(server_main.os, create=True, **system), \
                mock.patch.dict(sys.modules, {"pwd": mock.Mock(getpwnam=lambda name: user)}):
            with self.assertRaises(SystemExit):
                server_main.leave_root(ROOT / "tests")

    def test_started_as_an_ordinary_user_it_changes_nothing(self):
        import server_main

        with mock.patch.object(server_main.os, "geteuid", lambda: 1000, create=True), \
                mock.patch.object(server_main.os, "setuid", side_effect=AssertionError, create=True):
            server_main.leave_root(Path("."))


# What follows was added after a security review of the server. Each test fails on the code as it was reviewed.

async def ask(app, method, address, headers, receive, reads=True):
    """Calls the server the way a web server does, with a body that arrives as the test says. Gives the status.
    With reads=False whoever asked never reads the answer."""
    path, _, query = address.partition("?")
    scope = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method, "scheme": "http",
        "path": path, "raw_path": path.encode(), "query_string": query.encode(), "root_path": "",
        "headers": [(name.lower().encode(), value.encode()) for name, value in headers.items()],
        "client": ("203.0.113.1", 5000), "server": ("test", 80),
    }
    status = []

    async def send(message):
        if not reads:
            await never_arrives()
        if message["type"] == "http.response.start":
            status.append(message["status"])

    await app(scope, receive, send)
    return status[0]


async def no_body():
    return {"type": "http.request", "body": b"", "more_body": False}


async def never_arrives():
    await asyncio.Event().wait()


def arrives(body):
    parts = [{"type": "http.request", "body": body, "more_body": False}]

    async def receive():
        return parts.pop() if parts else await never_arrives()

    return receive


async def one_after_stalled(stalled, then):
    """Starts requests whose bodies never arrive, then makes one more request and gives its status."""
    held = [asyncio.create_task(ask(*request)) for request in stalled]
    await asyncio.sleep(0.3)
    try:
        return await asyncio.wait_for(ask(*then), 6)
    finally:
        for task in held:
            task.cancel()
        await asyncio.gather(*held, return_exceptions=True)


def noisy_png(width, height):
    """A PNG picture that does not shrink when packed, so what it takes on the disk is easy to work out."""

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    rows = b"".join(b"\x00" + os.urandom(width * 3) for _ in range(height))
    head = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(rows, 0)) + chunk(b"IEND", b"")


def workbook(fill):
    """An Excel file made in memory. fill(sheet) puts in its cells."""
    from openpyxl import Workbook

    book = Workbook()
    fill(book.active)
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def one_text_everywhere(length):
    """An Excel file of 500 rows and 52 columns in which every cell points at one text, kept in the file once."""
    letters = [chr(65 + number) for number in range(26)]
    columns = letters + ["A" + letter for letter in letters]
    rows = "".join(
        f'<row r="{row}">' + "".join(f'<c r="{column}{row}" t="s"><v>0</v></c>' for column in columns) + "</row>"
        for row in range(1, 501)
    )
    parts = dict(files.XLSX_PARTS)
    parts["xl/worksheets/sheet1.xml"] = parts["xl/worksheets/sheet1.xml"].replace("<sheetData/>", f"<sheetData>{rows}</sheetData>")
    parts["[Content_Types].xml"] = parts["[Content_Types].xml"].replace(
        "</Types>",
        '<Override PartName="/xl/sharedStrings.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>',
    )
    parts["xl/_rels/workbook.xml.rels"] = parts["xl/_rels/workbook.xml.rels"].replace(
        "</Relationships>",
        '<Relationship Id="rId2" Target="sharedStrings.xml" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings"/></Relationships>',
    )
    parts["xl/sharedStrings.xml"] = (
        '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="26000" uniqueCount="1">'
        f'<si><t>{"x" * length}</t></si></sst>'
    )
    packed = io.BytesIO()
    with zipfile.ZipFile(packed, "w", zipfile.ZIP_DEFLATED) as book:
        for name, xml in parts.items():
            book.writestr(name, xml)
    return packed.getvalue()


class SheetTest(ServerCase):
    def test_a_small_file_whose_cells_all_show_one_long_text_is_refused(self):
        from dharana.sheets import read_sheet

        # Every cell points at the same text, which the file holds once: 26,000 times 60,000 characters to show.
        bomb = one_text_everywhere(60_000)
        self.assertLess(len(bomb), 300_000)
        path = self.folder / "bomb.xlsx"
        path.write_bytes(bomb)
        with self.assertRaises(Invalid) as refused:
            read_sheet(path)
        self.assertIn("too much text", str(refused.exception))

    def test_the_server_does_not_send_such_a_sheet(self):
        headers = self.member("team")
        root = self.root("team", headers)
        stored = self.upload("team", headers, "wide.xlsx", one_text_everywhere(300)).json()
        item = self.node("team", headers, root, type="file", **stored)
        answer = self.client.get(f"/w/team/api/sheet/{item['id']}", headers=headers)
        self.assertEqual(answer.status_code, 400)
        self.assertLess(len(answer.content), 1000)

    def test_a_cell_shows_no_more_than_excel_itself_allows(self):
        from dharana.sheets import read_sheet, write_cells

        path = self.folder / "long.xlsx"
        path.write_bytes(workbook(lambda sheet: sheet.cell(1, 1, "y" * 40_000)))
        self.assertEqual(len(read_sheet(path)["rows"][0][0]), 32_767)
        with self.assertRaises(Invalid):
            write_cells(path, "Sheet", {"B1": "z" * 40_000})

    def test_a_file_that_makes_text_out_of_nothing_is_not_read(self):
        from dharana.sheets import read_sheet

        many = "".join(f'<!ENTITY a{n} "{"&a%d;" % (n - 1) * 10}">' for n in range(1, 7))
        sheet = (
            f'<?xml version="1.0"?><!DOCTYPE worksheet [<!ENTITY a0 "aaaaaaaaaa">{many}]>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
            '<row r="1"><c r="A1" t="inlineStr"><is><t>&a6;</t></is></c></row></sheetData></worksheet>'
        )
        packed = io.BytesIO()
        with zipfile.ZipFile(packed, "w") as book:
            for name, xml in files.XLSX_PARTS.items():
                book.writestr(name, sheet if name.endswith("sheet1.xml") else xml)
        path = self.folder / "laughs.xlsx"
        path.write_bytes(packed.getvalue())
        with self.assertRaises(Invalid):
            read_sheet(path)


class StoredFilesTest(ServerCase):
    settings = Settings(open=True, max_space=400 * 1024)

    def space(self, headers):
        self.client.get("/w/team/api/notebooks", headers=headers)
        return self.app.state.server.spaces["team"]

    def new_text(self, headers):
        return self.client.post("/w/team/api/new-file", json={"kind": "txt", "name": "a"}, headers=headers)

    def test_an_empty_file_is_refused_when_the_space_is_full(self):
        headers = self.member("team")
        self.assertEqual(self.new_text(headers).status_code, 200)
        space = self.space(headers)
        space.size = 400 * 1024
        space.sizes = {"0" * 32: 400 * 1024}
        full = self.new_text(headers)
        self.assertEqual((full.status_code, full.json()["detail"]), (400, FULL))

    def test_an_empty_file_still_counts_for_something(self):
        headers = self.member("team")
        space = self.space(headers)
        before = space.used()
        for _ in range(5):
            self.assertEqual(self.new_text(headers).status_code, 200)
        self.assertGreaterEqual(space.used() - before, 5 * 8 * 1024)

    def test_a_space_holds_only_so_many_files(self):
        headers = self.member("team")
        with mock.patch("dharana.server.MAX_FILES", 3, create=True):
            answers = [self.new_text(headers).status_code for _ in range(4)]
        self.assertEqual(answers, [200, 200, 200, 400])

    def test_files_that_nothing_points_to_are_cleared_out_after_a_day(self):
        headers = self.member("team")
        root = self.root("team", headers)
        used, unused, fresh = [self.upload("team", headers, f"{name}.txt", b"x").json() for name in ("used", "unused", "fresh")]
        self.node("team", headers, root, type="file", **used)
        folder = self.folder / "spaces" / "s-team" / "files"
        two_days_ago = time.time() - 2 * 24 * 60 * 60
        for stored in (used, unused):
            os.utime(folder / stored["file"], (two_days_ago, two_days_ago))
        self.space(headers).purge()
        self.assertEqual(sorted(path.name for path in folder.iterdir()), sorted([used["file"], fresh["file"]]))
        self.assertEqual(self.new_text(headers).status_code, 200)


class CountedWritesTest(ServerCase):
    settings = Settings(open=True, max_space=600 * 1024)

    def text_file(self, headers, root):
        stored = self.client.post("/w/team/api/new-file", json={"kind": "txt", "name": "notes"}, headers=headers).json()
        return self.node("team", headers, root, type="file", **stored)

    def test_a_saved_text_is_counted_and_one_too_big_for_the_room_left_is_refused(self):
        headers = self.member("team")
        root = self.root("team", headers)
        first, second = self.text_file(headers, root), self.text_file(headers, root)
        space = self.app.state.server.spaces["team"]
        before = space.used()
        self.assertEqual(self.client.put(f"/w/team/api/text/{first['id']}", json={"text": "x" * 300_000}, headers=headers).status_code, 200)
        self.assertGreaterEqual(space.used() - before, 290_000)
        over = self.client.put(f"/w/team/api/text/{second['id']}", json={"text": "x" * 400_000}, headers=headers)
        self.assertEqual((over.status_code, over.json()["detail"]), (400, FULL))
        # Saving the first one again, a little longer, still fits: only what a save adds has to fit.
        self.assertEqual(self.client.put(f"/w/team/api/text/{first['id']}", json={"text": "x" * 310_000}, headers=headers).status_code, 200)

    def test_a_drawing_counts_with_its_layers_and_the_copy_of_the_original(self):
        headers = self.member("team")
        root = self.root("team", headers)
        stored = self.client.post("/w/team/api/new-file", json={"kind": "png", "name": "art"}, headers=headers).json()
        item = self.node("team", headers, root, type="file", **stored)
        space = self.app.state.server.spaces["team"]
        before = space.used()
        picture = noisy_png(100, 100)
        info = json.dumps({"active": 0, "layers": [{"name": "Paper", "paper": True}, {"name": "Layer 1"}]})
        parts = [("file", ("drawing.png", picture)), ("layers", ("0.png", picture)), ("layers", ("1.png", picture))]
        saved = self.client.put(f"/w/team/api/paint/{item['id']}/layers", files=parts, data={"info": info}, headers=headers)
        self.assertEqual(saved.status_code, 200)
        # The picture and its two layers are new on the disk, where a small blank picture was before.
        self.assertGreaterEqual(space.used() - before, 2.5 * len(picture))
        self.assertTrue((self.folder / "spaces" / "s-team" / "files" / stored["file"] / "original").is_dir())
        self.assertEqual(self.client.get(f"/w/team/api/paint/{item['id']}/layers/1", headers=headers).content, picture)
        # The old way of saving a drawing, as one picture whose size nothing checks, is not part of a shared space.
        flat = self.client.put(f"/w/team/api/paint/{item['id']}", files={"file": ("drawing.png", picture)}, headers=headers)
        self.assertEqual(flat.status_code, 404)

    def test_a_sheet_is_only_changed_when_there_is_room_for_the_change(self):
        headers = self.member("team")
        root = self.root("team", headers)
        stored = self.client.post("/w/team/api/new-file", json={"kind": "xlsx", "name": "sums"}, headers=headers).json()
        item = self.node("team", headers, root, type="file", **stored)
        cells = {"sheet": "Sheet1", "cells": {"A1": "5"}}
        # This space has well under a megabyte left, and a change to a sheet may bring that much.
        refused = self.client.put(f"/w/team/api/sheet/{item['id']}", json=cells, headers=headers)
        self.assertEqual((refused.status_code, refused.json()["detail"]), (400, FULL))
        with mock.patch.object(self.app.state.server.settings, "max_space", 50 * 1024 * 1024):
            self.assertEqual(self.client.put(f"/w/team/api/sheet/{item['id']}", json=cells, headers=headers).status_code, 200)

    def test_saved_colours_and_palettes_have_a_limit_and_need_room(self):
        headers = self.member("team")

        def colour(value):
            return self.client.post("/w/team/api/colors", json={"id": new_id(), "hex": value}, headers=headers).status_code

        def palette():
            return self.client.put(f"/w/team/api/palettes/{new_id()}", json={"name": "P", "colors": []}, headers=headers).status_code

        with mock.patch("dharana.server.MAX_SAVED", 2, create=True), mock.patch("dharana.server.MAX_PALETTES", 1, create=True):
            self.assertEqual([colour("#111111"), colour("#222222"), colour("#333333")], [200, 200, 400])
            self.assertEqual([palette(), palette()], [200, 400])
        space = self.app.state.server.spaces["team"]
        space.size = 600 * 1024
        space.sizes = {"0" * 32: 600 * 1024}
        self.assertEqual(colour("#444444"), 400)

    def test_picking_a_colour_with_the_browser_extension_is_not_part_of_a_shared_space(self):
        headers = self.member("team")
        picked = self.client.post("/w/team/api/colors/picked", json={"id": new_id(), "hex": "#123456"}, headers=headers)
        self.assertIn(picked.status_code, (404, 405))
        self.assertEqual(self.client.get("/w/team/api/colors", headers=headers).json()["saved"], [])


class BoardSizeTest(ServerCase):
    def add(self, headers, root, parent=None, kind="text", **data):
        item = {"id": new_id(), "notebook_id": root, "parent_id": parent, "kind": kind, "x": 0, "y": 0, "data": data}
        return item["id"], self.client.post("/w/team/api/items", json=item, headers=headers).status_code

    def test_a_board_holds_only_so_many_items(self):
        headers = self.member("team")
        root = self.root("team", headers)
        with mock.patch("dharana.server.MAX_BOARD_ITEMS", 3, create=True):
            made = [self.add(headers, root, text="t") for _ in range(4)]
            self.assertEqual([status for _, status in made], [200, 200, 200, 400])
            # Another board has its own room, and a deleted item makes room again, until it is brought back.
            card, status = self.add(headers, root, kind="node", title="too many")
            self.assertEqual(status, 400)
            self.client.patch(f"/w/team/api/items/{made[0][0]}", json={"deleted": True}, headers=headers)
            card, status = self.add(headers, root, kind="node", title="card")
            self.assertEqual(status, 200)
            self.assertEqual(self.add(headers, root, parent=card, text="inside")[1], 200)
            back = self.client.patch(f"/w/team/api/items/{made[0][0]}", json={"deleted": False}, headers=headers)
            self.assertEqual(back.status_code, 400)

    def test_a_board_holds_only_so_much_text(self):
        headers = self.member("team")
        root = self.root("team", headers)
        with mock.patch("dharana.server.MAX_BOARD_BYTES", 150_000, create=True):
            statuses = [self.add(headers, root, text="x" * 60_000)[1] for _ in range(3)]
        self.assertEqual(statuses, [200, 200, 400])

    def test_the_cards_of_one_board_have_only_so_many_bullets_between_them(self):
        headers = self.member("team")
        root = self.root("team", headers)
        cards = [self.add(headers, root, kind="node", title="card")[0] for _ in range(2)]
        with mock.patch("dharana.server.MAX_BULLETS", 2, create=True):
            statuses = [self.add(headers, root, parent=cards[number % 2], kind="node", title="bullet")[1] for number in range(3)]
        self.assertEqual(statuses, [200, 200, 400])

    def test_a_title_cannot_be_as_long_as_a_book(self):
        headers = self.member("team")
        root = self.root("team", headers)
        self.assertEqual(self.add(headers, root, kind="node", title="t" * 500)[1], 200)
        self.assertEqual(self.add(headers, root, kind="node", title="t" * 501)[1], 400)


class SlowSlotsTest(ServerCase):
    def test_one_space_cannot_take_every_place_for_slow_work(self):
        attacker, other = self.member("attacker"), self.member("other")
        release = threading.Event()

        def slow(url):
            if "stall" in url:
                release.wait(20)
            return {"title": "", "image": None, "video": False}

        with mock.patch("dharana.app.preview", slow), mock.patch("dharana.server.WAIT", 2, create=True), TestClient(self.app) as client:
            stalled = [
                threading.Thread(target=client.get, args=("/w/attacker/api/preview?url=http://stall/",), kwargs={"headers": attacker})
                for _ in range(4)
            ]
            for thread in stalled:
                thread.start()
            time.sleep(0.5)
            started = time.monotonic()
            answer = client.get("/w/other/api/preview?url=http://fine/", headers=other)
            took = time.monotonic() - started
            release.set()
            for thread in stalled:
                thread.join()
        self.assertEqual(answer.status_code, 200)
        self.assertLess(took, 1.5)

    def test_requests_whose_bodies_never_arrive_take_no_place_from_other_spaces(self):
        attacker, other = self.member("attacker"), self.member("other")
        sending = {**attacker, "Content-Type": "application/json", "Content-Length": "40"}
        stalled = [(self.app, "POST", "/w/attacker/api/fetch-image", sending, never_arrives)] * 4
        then = (self.app, "GET", "/w/other/api/preview?url=http://127.0.0.1/", other, no_body)
        with mock.patch("dharana.server.WAIT", 1, create=True):
            status = asyncio.run(one_after_stalled(stalled, then))
        # 400 is the answer to the address asked for. The point is that an answer came at all.
        self.assertEqual(status, 400)

    def test_a_save_that_stalls_and_an_answer_nobody_reads_do_not_freeze_the_other_saves_in_their_space(self):
        headers = self.member("team")
        root = self.root("team", headers)
        stored = self.client.post("/w/team/api/new-file", json={"kind": "txt", "name": "notes"}, headers=headers).json()
        item = self.node("team", headers, root, type="file", **stored)
        path = f"/w/team/api/text/{item['id']}"
        body = b'{"text": "saved"}'
        sending = {**headers, "Content-Type": "application/json", "Content-Length": str(len(body))}
        stalled = [(self.app, "PUT", path, sending, never_arrives), (self.app, "GET", path, headers, no_body, False)]
        status = asyncio.run(one_after_stalled(stalled, (self.app, "PUT", path, sending, arrives(body))))
        self.assertEqual(status, 200)
        self.assertEqual(self.client.get(f"/f/team/{stored['file']}/{stored['key']}").content, b"saved")


class Trickle(socketserver.BaseRequestHandler):
    """A web address that answers one byte at a time, for ten seconds."""

    def handle(self):
        self.request.recv(4000)
        try:
            self.request.sendall(self.server.start)
            for _ in range(40):
                time.sleep(0.25)
                self.request.sendall(b"x")
        except OSError:
            return


class SlowFetchTest(unittest.TestCase):
    def trickling(self, start):
        server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Trickle)
        server.daemon_threads = True
        server.start = start
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_address[1]}/"

    def fetch(self, work):
        """Runs a fetch with the whole of it allowed one second, and gives how long it really took."""
        started = time.monotonic()
        with mock.patch("dharana.files.check_address"), mock.patch("dharana.files.check_public"), \
                mock.patch("urllib.request.getproxies", return_value={}), mock.patch("dharana.files.FETCH_SECONDS", 1, create=True):
            with self.assertRaises(Invalid):
                work()
        return time.monotonic() - started

    def test_a_page_that_trickles_in_is_given_up_after_a_set_time(self):
        from dharana.preview import preview

        address = self.trickling(b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n")
        self.assertLess(self.fetch(lambda: preview(address)), 4)

    def test_so_is_one_whose_first_lines_trickle_in(self):
        from dharana.preview import preview

        address = self.trickling(b"HTTP/1.1 200 OK\r\nX-Slow: ")
        self.assertLess(self.fetch(lambda: preview(address)), 4)

    def test_and_a_picture_with_nothing_of_it_kept(self):
        with tempfile.TemporaryDirectory() as folder:
            address = self.trickling(b"HTTP/1.1 200 OK\r\nContent-Type: image/png\r\n\r\n")
            self.assertLess(self.fetch(lambda: files.Files(folder).fetch_image(address)), 4)
            self.assertEqual(os.listdir(folder), [])


class ClosedTest(ServerCase):
    settings = Settings()

    def test_with_no_invite_code_set_nobody_can_create_a_space(self):
        refused = self.create("team")
        self.assertEqual(refused.status_code, 403)
        self.assertIn("no invite code", refused.json()["detail"])
        self.assertEqual(self.client.get("/api/config").json(), {"mode": "server", "invite": False, "create": False})

    def test_the_log_says_at_the_start_who_can_create_spaces(self):
        import server_main

        self.assertIn("Nobody can create", server_main.creating(Settings()))
        self.assertIn("invite code", server_main.creating(Settings(invite="code")))
        self.assertIn("anyone", server_main.creating(Settings(open=True)))


class DeleteTest(ServerCase):
    settings = Settings(open=True, max_spaces=1)

    def delete(self, space_id, headers, password=PASSWORD):
        return self.client.post(f"/api/spaces/{space_id}/delete", json={"password": password}, headers=headers)

    def test_a_space_is_deleted_with_its_token_and_its_password(self):
        headers = self.member("team")
        other = {**headers, "X-Dharana-Client": new_id()}
        root = self.root("team", headers)
        stored = self.upload("team", headers, "a.txt", b"kept").json()
        socket = self.socket("team", other)
        self.assertEqual(self.create("second").status_code, 403)

        self.assertEqual(self.delete("team", {}).status_code, 401)
        wrong = self.delete("team", headers, "not the password")
        self.assertEqual((wrong.status_code, wrong.json()["detail"]), (403, "That password is not right."))
        self.assertEqual(self.client.get(f"/w/team/api/notebooks/{root}/canvas", headers=headers).status_code, 200)

        self.assertEqual(self.delete("team", headers).status_code, 200)
        with self.assertRaises(WebSocketDisconnect) as closed:
            socket.receive_json()
        self.assertEqual(closed.exception.code, 4410)
        self.assertEqual(self.client.get("/w/team/api/notebooks", headers=headers).status_code, 401)
        self.assertEqual(self.client.post("/api/join", json={"id": "team", "password": PASSWORD}).status_code, 401)
        self.assertEqual(self.client.get(f"/f/team/{stored['file']}/{stored['key']}").status_code, 404)
        self.assertEqual(list((self.folder / "spaces").iterdir()), [])
        db = sqlite3.connect(self.folder / "spaces.db")
        left = [db.execute(f"select count(*) from {table}").fetchone()[0] for table in ("spaces", "tokens", "known")]
        db.close()
        self.assertEqual(left, [0, 0, 0])

        # Its place is free again, and a new space with the same ID starts empty.
        again = self.member("team")
        self.assertEqual(self.client.get("/w/team/api/notebooks", headers=again).json(), [])

    def test_a_token_for_another_space_cannot_delete_this_one(self):
        self.app.state.server.accounts.max_spaces = 2
        ours, theirs = self.member("ours"), self.member("theirs")
        self.assertEqual(self.delete("theirs", ours).status_code, 401)
        self.assertEqual(self.client.get("/w/theirs/api/notebooks", headers=theirs).status_code, 200)

    def test_guessing_the_password_to_delete_is_slowed_down_too(self):
        headers = self.member("team")
        answers = [self.delete("team", headers, f"guess {number}").status_code for number in range(6)]
        self.assertEqual(answers, [403] * 5 + [429])


class GuessingTest(ServerCase):
    settings = Settings(open=True, address_header="X-Forwarded-For")

    def join(self, address, password=PASSWORD, space_id="team", **more):
        headers = {"X-Forwarded-For": address, **more}
        return self.client.post("/api/join", json={"id": space_id, "password": password}, headers=headers).status_code

    def test_guessing_from_many_addresses_does_not_shut_out_someone_who_was_in_before(self):
        self.client.post("/api/spaces", json={"id": "team", "password": PASSWORD}, headers={"X-Forwarded-For": "198.51.100.1"})
        for number in range(10):
            for _ in range(5):
                self.assertEqual(self.join(f"203.0.113.{number}", "a guess"), 401)
        # A stranger now has to wait, even with the right password: guessing stays slow.
        self.assertEqual(self.join("203.0.113.200"), 429)
        self.assertEqual(self.join("198.51.100.1"), 200)

    def test_only_the_header_named_in_the_settings_says_where_a_visitor_is(self):
        self.client.post("/api/spaces", json={"id": "team", "password": PASSWORD}, headers={"X-Forwarded-For": "198.51.100.1"})
        answers = [self.join("203.0.113.9", "a guess", **{"X-Real-IP": f"10.1.1.{number}"}) for number in range(6)]
        self.assertEqual(answers, [401] * 5 + [429])

    def test_an_id_no_space_can_have_is_not_counted(self):
        for number in range(10):
            self.assertEqual(self.join("203.0.113.9", space_id=f"Not an ID {number}"), 401)
        self.assertEqual(list(self.app.state.server.slow.seen), [("try", "203.0.113.9")])

    def test_many_guesses_sent_at_the_same_moment_do_not_all_get_looked_at(self):
        self.client.post("/api/spaces", json={"id": "team", "password": PASSWORD}, headers={"X-Forwarded-For": "198.51.100.1"})
        accounts = self.app.state.server.accounts
        together = threading.Barrier(20)

        def guess():
            together.wait()
            self.join("203.0.113.9", "a guess")

        with mock.patch.object(accounts, "right_password", wraps=accounts.right_password) as looked_at:
            threads = [threading.Thread(target=guess) for _ in range(20)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()
        self.assertLessEqual(looked_at.call_count, 5)

    def test_the_count_of_tries_drops_its_oldest_keys_and_keeps_the_newest(self):
        slow = Slowdown()
        with mock.patch("dharana.accounts.MAX_COUNTS", 200):
            for number in range(250):
                slow.add(("old", number))
            for _ in range(5):
                slow.add("locked")
            for number in range(250):
                slow.add(("new", number))
        self.assertLessEqual(len(slow.seen), 201)
        self.assertNotIn(("old", 0), slow.seen)
        self.assertIn(("new", 249), slow.seen)


class PasswordTest(unittest.TestCase):
    def test_a_password_saved_the_old_way_still_works_and_is_then_saved_the_new_way(self):
        import hashlib

        from dharana import accounts

        self.assertGreaterEqual(accounts.SCRYPT[0] * accounts.SCRYPT[2], 2**17)
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
            path = Path(folder) / "spaces.db"
            db = sqlite3.connect(path)
            db.execute("create table spaces (id text primary key, salt blob not null, hash blob not null, created_at real not null)")
            old = hashlib.scrypt(PASSWORD.encode(), salt=b"s" * 16, n=2**14, r=8, p=1, dklen=32)
            db.execute("insert into spaces values ('old-one', ?, ?, 0)", (b"s" * 16, old))
            db.commit()
            db.close()

            with mock.patch("dharana.accounts.SCRYPT", QUICK):
                kept = accounts.Accounts(path, 5)
                self.assertFalse(kept.right_password("old-one", "not the password"))
                self.assertTrue(kept.right_password("old-one", PASSWORD))
                db = sqlite3.connect(path)
                self.assertEqual(db.execute("select n, r, p from spaces").fetchone(), QUICK)
                db.close()
                self.assertTrue(kept.right_password("old-one", PASSWORD))
                self.assertFalse(kept.right_password("old-one", "not the password"))


class SecretTest(unittest.TestCase):
    def test_a_key_that_is_too_short_stops_the_server_from_starting(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
            with mock.patch.dict(os.environ, {"DHARANA_SECRET": "short"}):
                with self.assertRaises(ValueError):
                    create_server(folder)
            (Path(folder) / "secret.key").write_bytes(b"")
            with mock.patch.dict(os.environ, {"DHARANA_SECRET": ""}):
                with self.assertRaises(ValueError):
                    create_server(folder)


class SocketLimitsTest(ServerCase):
    def test_one_sign_in_cannot_fill_the_room(self):
        ada = self.member("team")
        with mock.patch("dharana.hub.MAX_PER_TOKEN", 2, create=True):
            for _ in range(2):
                self.socket("team", {**ada, "X-Dharana-Client": new_id()})
            with self.client.websocket_connect("/w/team/ws") as third:
                third.send_json({"type": "hello", "token": ada["Authorization"].split()[1], "client": new_id()})
                with self.assertRaises(WebSocketDisconnect) as closed:
                    third.receive_json()
        self.assertEqual(closed.exception.code, 4429)

    def test_a_socket_is_closed_once_its_token_has_run_out(self):
        ada = self.member("team")
        socket = self.socket("team", ada)
        db = sqlite3.connect(self.folder / "spaces.db")
        db.execute("update tokens set expires_at = 1")
        db.commit()
        db.close()
        with mock.patch("dharana.hub.CHECK_EVERY", 0, create=True):
            socket.send_json({"type": "ping"})
            with self.assertRaises(WebSocketDisconnect) as closed:
                socket.receive_json()
        self.assertEqual(closed.exception.code, 4401)


if __name__ == "__main__":
    unittest.main()
