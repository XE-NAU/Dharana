import argparse
import os
import socket
import threading
import time
import webbrowser
from pathlib import Path

import uvicorn

from dharana.app import create_app
from dharana.wifi import WifiSharing

PORT = 8765
# The browser extension looks for Dharana on these ports, in this order. Keep extension/queue.js the same.
KNOWN_PORTS = [8765, 8766, 8767, 8768, 8769]


def default_data_folder():
    base = os.environ.get("LOCALAPPDATA")
    if base:
        return Path(base) / "Dharana"
    return Path.home() / ".local" / "share" / "dharana"


def listen(ports):
    """Opens the first of these ports that is free. Port 0 means any free port."""
    for port in ports:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            sock.bind(("127.0.0.1", port))
            return sock
        except OSError:
            sock.close()
    raise OSError("No free port to run Dharana on")


def start_server(data, port, wifi_host="0.0.0.0"):
    sock = listen([port, *KNOWN_PORTS, 0])
    # Sharing on the same Wi-Fi keeps its spaces in a folder of its own, and comes on again if it was left on.
    wifi = WifiSharing(Path(data) / "wifi", host=wifi_host)
    wifi.resume()
    config = uvicorn.Config(create_app(data, wifi=wifi), log_config=None, access_log=False)
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    thread.start()
    while not server.started and thread.is_alive():
        time.sleep(0.05)
    return server, thread, f"http://127.0.0.1:{sock.getsockname()[1]}"


def main():
    parser = argparse.ArgumentParser(description="Dharana")
    parser.add_argument("--port", type=int, default=PORT)
    parser.add_argument("--data", default=str(default_data_folder()), help="folder for nodes and added files")
    parser.add_argument("--browser", action="store_true", help="open in the web browser instead of a window")
    parser.add_argument("--wifi-host", default="0.0.0.0", help="address that sharing on the same Wi-Fi listens on")
    args = parser.parse_args()

    server, thread, address = start_server(args.data, args.port, args.wifi_host)
    if args.browser:
        webbrowser.open(address)
        print(f"Dharana is running at {address}. Press Ctrl+C to stop.")
        try:
            while thread.is_alive():
                thread.join(0.5)
        except KeyboardInterrupt:
            pass
    else:
        import webview

        # A file in a shared space is downloaded instead of opened, which the window only allows when asked.
        webview.settings["ALLOW_DOWNLOADS"] = True
        webview.create_window("Dharana", address, width=1320, height=860, min_size=(900, 600))
        webview.start(private_mode=False, storage_path=str(Path(args.data) / "window"))
    server.should_exit = True
    thread.join(5)


if __name__ == "__main__":
    main()
