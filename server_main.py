"""Starts the hosted Dharana server: python server_main.py

PORT is the port to listen on (8080 when not set) and DHARANA_DATA the folder that keeps everything.
It listens on every address of the computer. DHARANA_HOST=127.0.0.1 keeps it to this computer, for testing.
New shared spaces need the code in DHARANA_INVITE. With no code set nobody can create one, unless DHARANA_OPEN=1
says that anyone who can reach the server may (for a home network).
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
        paths = [data]
        for folder, folders, names in os.walk(data):
            paths += [os.path.join(folder, name) for name in folders + names]
        for path in paths:
            # A link is handed over itself, never what it points to, which could be anywhere on the computer.
            os.chown(path, user.pw_uid, user.pw_gid, follow_symlinks=False)
        os.setgroups([])
        os.setgid(user.pw_gid)
        os.setuid(user.pw_uid)
        os.environ["HOME"] = user.pw_dir
    except OSError as error:
        sys.exit(f"Could not switch to the user {USER}, and the server does not run as root: {error}")


def creating(settings):
    """One line for the log about who can create shared spaces on this server."""
    if settings.invite:
        return "New shared spaces can be created with the invite code (DHARANA_INVITE)."
    if settings.open:
        return "OPEN: anyone who can reach this server can create shared spaces (DHARANA_OPEN=1). Meant for a home network only."
    return "Nobody can create a shared space yet. Set DHARANA_INVITE to a code of your choice (or DHARANA_OPEN=1 on a home network)."


def addresses(settings):
    if settings.address_header:
        return f"A visitor's address is read from the header {settings.address_header}."
    return (
        "A visitor's address is the one the connection comes from. Behind a proxy that is the proxy itself:"
        " set DHARANA_ADDRESS_HEADER to the header the proxy puts the visitor's address in."
    )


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
    settings = settings_from_environment()
    try:
        app = create_server(data, settings)
    except ValueError as error:
        sys.exit(str(error))
    print(f"Dharana server is listening on port {port}. Data is kept in {data.resolve()}.", flush=True)
    print(creating(settings), flush=True)
    print(addresses(settings), flush=True)
    # The access log is off because the address of a stored file is itself the key to that file.
    uvicorn.run(
        app, host=os.environ.get("DHARANA_HOST", "0.0.0.0"), port=port, access_log=False, server_header=False, proxy_headers=False,
        ws_max_size=64 * 1024, limit_concurrency=2000, log_level="warning",
    )


if __name__ == "__main__":
    main()
