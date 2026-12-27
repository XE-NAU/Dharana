import json
import socket
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from dharana.app import create_app
from dharana.wifi import WifiSharing, network_address

# Everything here listens on this address only. Listening on every address would make Windows ask about its firewall.
HOST = "127.0.0.1"
PASSWORD = "correct horse"


def free_ports(count):
    """Ports nothing is using right now, so a test never meets the real app's sharing."""
    held = [socket.socket() for _ in range(count)]
    for sock in held:
        sock.bind((HOST, 0))
    ports = [sock.getsockname()[1] for sock in held]
    for sock in held:
        sock.close()
    return ports


def ask(address, path, body=None):
    """Asks a running server over a real connection. Gives the status and the answer."""
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(address + path, data=data, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=10) as answer:
            return answer.status, json.loads(answer.read())
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read() or b"{}")


class WifiCase(unittest.TestCase):
    def setUp(self):
        quick = mock.patch("dharana.accounts.SCRYPT", (2**10, 8, 1))
        quick.start()
        self.addCleanup(quick.stop)
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.ports = free_ports(3)
        self.sharing = self.new_sharing()

    def new_sharing(self):
        sharing = WifiSharing(self.folder / "wifi", host=HOST, ports=self.ports)
        self.addCleanup(sharing.stop)
        return sharing


class SharingTest(WifiCase):
    def test_it_is_off_until_switched_on_and_stops_when_switched_off(self):
        self.assertEqual(self.sharing.state(), {"available": True, "on": False})
        self.sharing.switch(True)
        state = self.sharing.state()
        self.assertEqual((state["on"], state["own"], state["address"]), (True, f"http://{HOST}:{self.ports[0]}", f"http://{HOST}:{self.ports[0]}"))
        self.assertEqual(ask(state["own"], "/healthz"), (200, {"ok": True}))
        self.sharing.switch(True)
        self.assertEqual(self.sharing.state()["own"], state["own"])

        self.sharing.switch(False)
        self.assertEqual(self.sharing.state(), {"available": True, "on": False})
        with self.assertRaises(OSError):
            urllib.request.urlopen(state["own"] + "/healthz", timeout=3)
        # The port is free again at once, for the next time.
        socket.create_server((HOST, self.ports[0])).close()

    def test_the_choice_is_remembered_for_the_next_start(self):
        fresh = self.new_sharing()
        fresh.resume()
        self.assertFalse(fresh.state()["on"])

        self.sharing.switch(True)
        made = ask(self.sharing.state()["own"], "/api/spaces", {"id": "home", "password": PASSWORD, "invite": self.sharing.invite()})
        self.sharing.stop()
        again = self.new_sharing()
        again.resume()
        state = again.state()
        self.assertEqual((state["on"], state["own"]), (True, f"http://{HOST}:{self.ports[0]}"))
        # The spaces and the sign-ins are still there.
        token = made[1]["token"]
        request = urllib.request.Request(state["own"] + "/w/home/api/notebooks", headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(json.loads(urllib.request.urlopen(request, timeout=10).read()), [])

        again.switch(False)
        after = self.new_sharing()
        after.resume()
        self.assertFalse(after.state()["on"])

    def test_when_its_port_is_taken_it_uses_the_next_and_then_keeps_to_that_one(self):
        taken = socket.create_server((HOST, self.ports[0]))
        self.addCleanup(taken.close)
        self.sharing.switch(True)
        self.assertEqual(self.sharing.state()["own"], f"http://{HOST}:{self.ports[1]}")
        self.sharing.stop()
        taken.close()
        # The first port is free now, but the spaces joined on this PC know the other one.
        again = self.new_sharing()
        again.resume()
        self.assertEqual(again.state()["own"], f"http://{HOST}:{self.ports[1]}")

    def test_with_every_port_taken_the_app_still_starts_with_sharing_off(self):
        self.sharing.switch(True)
        self.sharing.stop()
        held = [socket.create_server((HOST, port)) for port in self.ports]
        for sock in held:
            self.addCleanup(sock.close)
        again = self.new_sharing()
        again.resume()
        self.assertFalse(again.state()["on"])
        with self.assertRaises(OSError):
            again.switch(True)

    def test_only_this_pc_creates_spaces_and_others_join(self):
        self.sharing.switch(True)
        state = self.sharing.state()
        refused = ask(state["own"], "/api/spaces", {"id": "home", "password": PASSWORD})
        self.assertEqual(refused[0], 403)
        self.assertEqual(ask(state["own"], "/api/spaces", {"id": "home", "password": PASSWORD, "invite": "a guess"})[0], 403)
        made = ask(state["own"], "/api/spaces", {"id": "home", "password": PASSWORD, "invite": state["invite"]})
        self.assertEqual(made[0], 200)
        joined = ask(state["own"], "/api/join", {"id": "home", "password": PASSWORD})
        self.assertEqual((joined[0], joined[1]["id"]), (200, "home"))

    def test_the_wifi_server_never_gives_out_its_invite_code(self):
        self.sharing.switch(True)
        state = self.sharing.state()
        self.assertGreaterEqual(len(state["invite"]), 30)
        # Its page is told that nobody creates spaces there, so no device is even asked for a code.
        self.assertEqual(ask(state["own"], "/api/config"), (200, {"mode": "server", "invite": False, "create": False}))
        for path in ("/api/wifi", "/invite.key", "/static/../invite.key", "/static/..%2f..%2fwifi/invite.key", "/f/invite.key", "/api/config?invite=1"):
            request = urllib.request.Request(state["own"] + path)
            try:
                found = urllib.request.urlopen(request, timeout=10).read()
            except urllib.error.HTTPError as error:
                found = error.read()
            self.assertNotIn(state["invite"].encode(), found, path)

    def test_the_address_for_other_devices_is_this_pcs_own_on_its_network(self):
        found = network_address()
        if found is not None:
            parts = [int(part) for part in found.split(".")]
            self.assertTrue(parts[0] == 10 or parts[:2] == [192, 168] or (parts[0] == 172 and 16 <= parts[1] <= 31), found)
        everywhere = WifiSharing(self.folder / "other", ports=self.ports)
        with mock.patch.object(everywhere, "server", object()), mock.patch.object(everywhere, "port", 8780), \
                mock.patch("dharana.wifi.network_address", return_value="192.168.1.20"):
            state = everywhere.state()
        self.assertEqual((state["address"], state["own"]), ("http://192.168.1.20:8780", "http://127.0.0.1:8780"))


class RouteTest(WifiCase):
    def setUp(self):
        super().setUp()
        self.client = TestClient(create_app(self.folder / "data", wifi=self.sharing), base_url="http://127.0.0.1")

    def test_the_desktop_page_switches_it_on_and_off_and_gets_the_code(self):
        self.assertEqual(self.client.get("/api/wifi").json(), {"available": True, "on": False})
        on = self.client.post("/api/wifi", json={"on": True}).json()
        self.assertEqual((on["on"], on["invite"]), (True, self.sharing.invite()))
        self.assertEqual(ask(on["own"], "/healthz")[0], 200)
        self.assertEqual(self.client.get("/api/wifi").json(), on)
        self.assertEqual(self.client.post("/api/wifi", json={"on": False}).json(), {"available": True, "on": False})

    def test_the_route_is_closed_to_other_computers_and_other_sites(self):
        self.client.post("/api/wifi", json={"on": True})
        # Asked for under any name but this PC's own, as another computer or a web page playing tricks would.
        for host in ("192.168.1.20:8765", "evil.example", "dharana.evil.example"):
            self.assertEqual(self.client.get("/api/wifi", headers={"Host": host}).status_code, 400, host)
        # A page of another site cannot switch it, and cannot read the answer when it only looks.
        for origin in ("https://evil.example", "http://127.0.0.1:9999", "null"):
            switched = self.client.post("/api/wifi", json={"on": False}, headers={"Origin": origin})
            self.assertEqual(switched.status_code, 403, origin)
            looked = self.client.get("/api/wifi", headers={"Origin": origin})
            self.assertNotIn("access-control-allow-origin", looked.headers)
        self.assertTrue(self.sharing.state()["on"])

    def test_a_copy_of_the_app_without_sharing_says_so(self):
        plain = TestClient(create_app(self.folder / "plain"), base_url="http://127.0.0.1")
        self.assertEqual(plain.get("/api/wifi").json(), {"available": False})
        self.assertEqual(plain.post("/api/wifi", json={"on": True}).status_code, 400)


if __name__ == "__main__":
    unittest.main()
