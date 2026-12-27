"""Starts the hosted Dharana server: python server_main.py

PORT is the port to listen on (8080 when not set) and DHARANA_DATA the folder that keeps everything.
It listens on every address of the computer. DHARANA_HOST=127.0.0.1 keeps it to this computer, for testing.
"""
import os
import sys
from pathlib import Path

import uvicorn

from dharana.server import create_server, settings_from_environment

USER = "dharana"


def leave_root(data):
    """A host that mounts the data folder as root has to start the server as root too.
    The folder is handed to the ordinary user, and the server carries on as that user."""
    if not hasattr(os, "geteuid") or os.geteuid() != 0:
        return
    import pwd

    try:
        user = pwd.getpwnam(USER)
    except KeyError:
        return
    try:
        for path in [data, *data.rglob("*")]:
            os.chown(path, user.pw_uid, user.pw_gid)
        os.setgroups([])
        os.setgid(user.pw_gid)
        os.setuid(user.pw_uid)
        os.environ["HOME"] = user.pw_dir
    except OSError as error:
        print(f"Could not switch to the user {USER}, so the server stays root: {error}", flush=True)


def main():
    port = int(os.environ.get("PORT", 8080))
    data = Path(os.environ.get("DHARANA_DATA", "data"))
    data.mkdir(parents=True, exist_ok=True)
    leave_root(data)
    if not os.access(data, os.W_OK):
        sys.exit(
            f"The data folder {data} cannot be written to. On Railway a volume belongs to root: "
            "add the variable RAILWAY_RUN_UID=0 so the server can take the folder over when it starts."
        )
    app = create_server(data, settings_from_environment())
    print(f"Dharana server is listening on port {port}. Data is kept in {data.resolve()}.", flush=True)
    # The access log is off because the address of a stored file is itself the key to that file.
    uvicorn.run(
        app, host=os.environ.get("DHARANA_HOST", "0.0.0.0"), port=port, access_log=False, server_header=False, proxy_headers=False,
        ws_max_size=64 * 1024, limit_concurrency=2000, log_level="warning",
    )


if __name__ == "__main__":
    main()
