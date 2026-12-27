"""Sharing on the same Wi-Fi: the desktop app runs the server for shared spaces itself, for the devices around it."""
import ipaddress
import secrets
import socket
import threading
import time
from pathlib import Path

import uvicorn

from .server import Settings, create_server

# The port other devices type. The next few are tried when it is taken.
PORTS = list(range(8780, 8790))


def network_address():
    """This PC's own address on its network, such as 192.168.1.20. None when it is on no network.
    Nothing is sent and the internet is not needed: Windows is only asked which of its addresses leads outward."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("192.0.2.1", 9))
        found = [probe.getsockname()[0]]
    except OSError:
        # No way outward at all, as on a network without a router. The PC's own name still leads to its addresses.
        found = socket.gethostbyname_ex(socket.gethostname())[2]
    finally:
        probe.close()
    for address in found:
        checked = ipaddress.ip_address(address)
        if checked.is_private and not checked.is_loopback and not checked.is_link_local:
            return address
    return None


def listen(host, ports):
    """Opens the first of these ports that is free."""
    for port in ports:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            sock.bind((host, port))
            return sock
        except OSError:
            sock.close()
    raise OSError("No free port to share on")


class WifiSharing:
    """Runs the server for shared spaces inside the desktop app, in a thread of its own, while it is switched on.

    host is the address it listens on: every address of this PC in the real app, so other devices can reach it.
    Tests give 127.0.0.1, because listening on every address makes Windows ask the user about its firewall.
    """

    def __init__(self, folder, host="0.0.0.0", ports=PORTS):
        self.folder = Path(folder)
        self.host = host
        self.ports = list(ports)
        self.server = None
        self.thread = None
        self.port = None
        self.lock = threading.Lock()

    def invite(self):
        """The code that creating a space here needs. Only this PC's own app knows it, so only it can create one."""
        kept = self.folder / "invite.key"
        if not kept.exists():
            self.folder.mkdir(parents=True, exist_ok=True)
            kept.write_text(secrets.token_urlsafe(24), encoding="utf-8")
        return kept.read_text(encoding="utf-8").strip()

    def last_port(self):
        """The port used when sharing was last on, or None when it was last switched off."""
        try:
            return int((self.folder / "on").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def resume(self):
        """Switches sharing on again when the app starts, if it was on when the app was closed."""
        if self.last_port() is None:
            return
        try:
            self.switch(True)
        except OSError:
            # Every port is taken. The app still starts, with sharing off.
            return

    def switch(self, on):
        with self.lock:
            if on and self.server is None:
                self.start()
            if not on:
                self.stop()
                (self.folder / "on").unlink(missing_ok=True)

    def start(self):
        # The port used last time comes first, so the spaces joined on this PC keep their address.
        ports = [port for port in [self.last_port()] if port] + self.ports
        sock = listen(self.host, ports)
        # Other devices join with ID and password. The invite code is not shown to them, and they are not offered to create.
        settings = Settings(invite=self.invite(), invite_shown=False)
        config = uvicorn.Config(
            create_server(self.folder, settings), log_config=None, access_log=False, server_header=False,
            ws_max_size=64 * 1024, timeout_graceful_shutdown=3,
        )
        self.server = uvicorn.Server(config)
        self.thread = threading.Thread(target=self.server.run, kwargs={"sockets": [sock]}, daemon=True)
        self.thread.start()
        while not self.server.started and self.thread.is_alive():
            time.sleep(0.05)
        self.port = sock.getsockname()[1]
        (self.folder / "on").write_text(str(self.port), encoding="utf-8")

    def stop(self):
        """Stops the server and waits until it has let go of its port. The choice to share is left as it is."""
        if self.server is None:
            return
        self.server.should_exit = True
        self.thread.join(10)
        self.server = None
        self.thread = None
        self.port = None

    def state(self):
        """What the desktop page needs to know. address is what other devices type, own what this PC itself uses,
        which stays the same when the router gives this PC another address."""
        if self.server is None:
            return {"available": True, "on": False}
        there = network_address() if self.host == "0.0.0.0" else self.host
        return {
            "available": True,
            "on": True,
            "address": f"http://{there}:{self.port}" if there else None,
            "own": f"http://127.0.0.1:{self.port}",
            "invite": self.invite(),
        }
