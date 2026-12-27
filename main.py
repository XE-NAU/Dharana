import argparse
import os
import socket
import threading
import time
import webbrowser
from pathlib import Path

import uvicorn

from dharana.app import create_app

PORT = 8765


def default_data_folder():
    base = os.environ.get("LOCALAPPDATA")
    if base:
        return Path(base) / "Dharana"
    return Path.home() / ".local" / "share" / "dharana"


def listen(port):
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.bind(("127.0.0.1", port))
    except OSError:
        sock.bind(("127.0.0.1", 0))
    return sock


def start_server(data, port):
    sock = listen(port)
    config = uvicorn.Config(create_app(data), log_config=None, access_log=False)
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
    args = parser.parse_args()

    server, thread, address = start_server(args.data, args.port)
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
