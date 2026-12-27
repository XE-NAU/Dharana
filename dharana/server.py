"""The hosted server: many shared spaces, each one the desktop app's own routes over its own folder."""
import asyncio
import hmac
import json
import math
import os
import secrets
import sqlite3
import threading
import time
import zipfile
from collections import OrderedDict
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path

from anyio import from_thread
from fastapi import FastAPI, Request, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from .accounts import SPACE_ID, Accounts, Refused, Slowdown
from .app import KEEP_DELETED, create_app, static_folder
from .files import MAX_UPLOAD, STORED_NAME, Files
from .hub import Hub
from .store import Invalid, Store

MB = 1024 * 1024
DAY = 24 * 60 * 60
OPEN_SPACES = 64
SMALL_BODY = 16 * 1024
# The biggest request each kind of route takes. A stored file may be as big as the server's upload limit.
FILE_BODIES = ("/api/files", "/api/pdf", "/api/paint/")
TEXT_BODY = 9 * MB
OTHER_BODY = MB
FETCHES = 120
MAX_DATA = 512 * 1024
MAX_SHEET = 10 * MB
FULL = "This shared space is full. Delete a whole node from the sidebar to make room."
WRONG = "The ID or password is not right."

# The page that sent the request now being handled, so its own change is not sent back to it.
asking = ContextVar("asking", default="")

# The only routes of the desktop app that a shared space has. Opening a file in a program, showing it in
# Explorer, exporting to Downloads and reading handwriting belong to the user's own PC and are left out.
SHARED_ROUTES = (
    "/api/notebooks", "/api/items", "/api/files", "/api/fetch-image", "/api/new-file", "/api/pdf",
    "/api/text/", "/api/sheet/", "/api/paint/", "/api/discard", "/api/preview", "/api/colors", "/api/palettes/",
)
# Reading these can take long or much memory, so only a few run at once.
HEAVY = ("/api/fetch-image", "/api/preview", "/api/sheet/")
# Changes to one stored file are made one at a time, so two people saving at once cannot spoil it.
FILE_EDITS = ("/api/text/", "/api/sheet/", "/api/paint/")

# Shown in the page. Everything else is only ever downloaded.
PICTURES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".avif": "image/avif",
    ".ico": "image/x-icon",
}
SHEETS = (".xlsx", ".xlsm", ".xltx", ".xltm")
TEXTS = {"title", "name", "text", "url", "link", "file", "key", "type", "video", "subtitle", "color", "from", "to", "textFont"}
NUMBERS = {"size", "fontSize", "start", "width", "textSize"}

PAGE_HEADERS = {
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:;"
        " connect-src 'self' data: blob: https://www.youtube.com; object-src 'none'; base-uri 'none';"
        " frame-ancestors 'none'; form-action 'none'"
    ),
}


@dataclass
class Settings:
    invite: str = ""
    max_upload: int = 25 * MB
    max_space: int = 200 * MB
    max_spaces: int = 20
    behind_proxy: bool = False


def settings_from_environment():
    env = os.environ
    return Settings(
        invite=env.get("DHARANA_INVITE", ""),
        max_upload=int(env.get("DHARANA_MAX_UPLOAD_MB", 25)) * MB,
        max_space=int(env.get("DHARANA_SPACE_MB", 200)) * MB,
        max_spaces=int(env.get("DHARANA_MAX_SPACES", 20)),
        behind_proxy=env.get("DHARANA_PROXY", "") == "1",
    )


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and abs(value) <= 1e7


def check_data(data):
    """Other people's screens draw whatever is kept here, so a value of the wrong kind is refused."""
    try:
        size = len(json.dumps(data, allow_nan=False))
    except ValueError:
        raise Invalid("That item holds a number that cannot be kept")
    if size > MAX_DATA:
        raise Invalid("That is too much to keep in one item")
    for name, value in data.items():
        if value is None:
            continue
        if name in TEXTS and not isinstance(value, str):
            raise Invalid(f"The {name} of an item has to be text")
        if name in NUMBERS and not is_number(value):
            raise Invalid(f"The {name} of an item has to be a number")
        if name == "points":
            if not isinstance(value, list) or len(value) < 2 or len(value) % 2 or not all(map(is_number, value)):
                raise Invalid("The points of a line have to be numbers")


def check_box(item):
    for side in ("x", "y", "w", "h"):
        if item.get(side) is not None and not is_number(item[side]):
            raise Invalid("That place on the board is too far away")


def refuse(target, program=None):
    raise Invalid("A file in a shared space cannot be opened from here. Download it instead.")


def folder_size(folder):
    total = 0
    for path, _, names in os.walk(folder):
        for name in names:
            try:
                total += os.path.getsize(os.path.join(path, name))
            except OSError:
                pass
    return total


def unpacked_size(path):
    """How big an Excel file becomes when it is opened, read from its list of parts."""
    try:
        with zipfile.ZipFile(path) as book:
            return sum(part.file_size for part in book.infolist())
    except (zipfile.BadZipFile, OSError):
        return 0


class SharedStore(Store):
    """The same store as on the desktop, which also tells the other people in the space about each change."""

    def __init__(self, path, space):
        db = sqlite3.connect(path)
        # Lets people read a board while someone else is saving to it.
        db.execute("pragma journal_mode = wal")
        db.close()
        super().__init__(path)
        self.space = space
        # Changes are made and passed on one at a time, so everyone hears of them in the order they happened.
        self.lock = threading.Lock()

    def size(self):
        with self._db() as db:
            pages = db.execute("pragma page_count").fetchone()[0] - db.execute("pragma freelist_count").fetchone()[0]
            return pages * db.execute("pragma page_size").fetchone()[0]

    def create_notebook(self, notebook_id, name):
        with self.lock:
            self.space.check_room()
            made = super().create_notebook(notebook_id, name)
            self.space.tell({"type": "root", "root": made})
        return made

    def rename_notebook(self, notebook_id, name):
        with self.lock:
            renamed = super().rename_notebook(notebook_id, name)
            self.space.tell({"type": "root", "root": renamed})
        return renamed

    def delete_notebook(self, notebook_id):
        with self.lock:
            gone = super().delete_notebook(notebook_id)
            self.space.tell({"type": "root-gone", "id": notebook_id})
        return gone

    def create_item(self, item):
        check_box(item)
        check_data(item.get("data") or {})
        with self.lock:
            self.space.check_room()
            made = super().create_item(item)
            self.space.tell({"type": "item", "item": made, "new": True, "deleted": False, "saved": False})
        return made

    def update_item(self, item_id, changes):
        check_box(changes)
        data = changes.get("data") or {}
        check_data(data)
        with self.lock:
            if data:
                self.space.check_room()
                with self._db() as db:
                    row = db.execute("select length(data) from items where id = ?", (item_id,)).fetchone()
                if row and row[0] + len(json.dumps(data)) > MAX_DATA:
                    raise Invalid("That is too much to keep in one item")
            item = super().update_item(item_id, changes)
            with self._db() as db:
                deleted = bool(db.execute("select deleted from items where id = ?", (item_id,)).fetchone()[0])
            # A new size means the file this node holds was saved again or swapped for another.
            self.space.tell({"type": "item", "item": item, "new": False, "deleted": deleted, "saved": "size" in data})
        return item


class SharedFiles(Files):
    """Stored files of one shared space: kept within its limits, and never run by a browser."""

    def __init__(self, folder, space):
        super().__init__(folder)
        self.space = space

    def save(self, stream, name, limit=MAX_UPLOAD):
        limit = min(limit, self.space.settings.max_upload)
        room = self.space.room()
        try:
            saved = super().save(stream, name, min(limit, max(room, 0)))
        except Invalid:
            if room < limit:
                raise Invalid(FULL)
            raise
        if saved["name"].lower().endswith(SHEETS) and unpacked_size(self.path_of(saved["file"])) > MAX_SHEET:
            self.remove([saved["file"]])
            raise Invalid(f"That Excel file is too big to open here. The limit is {MAX_SHEET // MB} MB when unpacked.")
        self.space.grew(saved["size"])
        saved["key"] = self.space.sign(saved["file"])
        return saved

    def editable(self, stored, ending):
        self.space.check_room()
        path = super().editable(stored, ending)
        if ending in SHEETS and unpacked_size(path) > MAX_SHEET:
            raise Invalid("This Excel file has grown too big to change here. Download it and use Excel.")
        return path

    def write_text(self, stored, text):
        self.space.check_room()
        return super().write_text(stored, text)

    def response(self, stored, download=False):
        path = self.path_of(stored)
        headers = {
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
            "Access-Control-Allow-Origin": "*",
            "Cross-Origin-Resource-Policy": "cross-origin",
            "Cache-Control": "private, no-cache",
        }
        kind = PICTURES.get(path.suffix.lower())
        if kind and not download:
            return FileResponse(
                path, media_type=kind, filename=path.name, content_disposition_type="inline", headers=headers
            )
        # An SVG keeps its type so a card can still show it as a picture, but opened by itself it is downloaded.
        kind = "image/svg+xml" if path.suffix.lower() == ".svg" else "application/octet-stream"
        return FileResponse(path, media_type=kind, filename=path.name, headers=headers)


class Space:
    """One shared space on the server: its folder, its limits and its own copy of the app."""

    def __init__(self, space_id, folder, server):
        self.id = space_id
        self.server = server
        self.settings = server.settings
        self.folder = Path(folder)
        self.folder.mkdir(parents=True, exist_ok=True)
        self.store = SharedStore(self.folder / "dharana.db", self)
        self.files = SharedFiles(self.folder / "files", self)
        self.editing = asyncio.Lock()
        self.size = 0
        self.measured = -1000
        self.purged = time.time()
        self.app = create_app(self.folder, launch=refuse, downloads=self.folder / "downloads", shared=self)
        routes = self.app.router.routes
        routes[:] = [route for route in routes if getattr(route, "path", "").startswith(SHARED_ROUTES)]

    def sign(self, stored):
        return self.server.sign(self.id, stored)

    def tell(self, message):
        from_thread.run_sync(self.server.hub.publish, self.id, message, asking.get())

    def used(self):
        """Bytes this space takes on the disk. Measured again every few seconds at most."""
        now = time.monotonic()
        if now - self.measured > 15:
            self.size = self.store.size() + folder_size(self.folder / "files")
            self.measured = now
        return self.size

    def grew(self, size):
        self.size += size

    def room(self):
        return self.settings.max_space - self.used()

    def check_room(self):
        if self.room() <= 0:
            raise Invalid(FULL)

    def purge(self):
        self.purged = time.time()
        self.files.remove(self.store.purge(KEEP_DELETED))


def read_secret(path):
    """The key that signs file links. Made once and kept beside the data, unless DHARANA_SECRET is set."""
    given = os.environ.get("DHARANA_SECRET", "")
    if given:
        return given.encode("utf-8")
    if not path.exists():
        path.write_bytes(secrets.token_bytes(32))
    return path.read_bytes()


class Server:
    """Everything the hosted program keeps: the accounts, the open spaces and the live connections."""

    def __init__(self, data_dir, settings):
        self.folder = Path(data_dir)
        self.folder.mkdir(parents=True, exist_ok=True)
        self.settings = settings
        self.secret = read_secret(self.folder / "secret.key")
        self.accounts = Accounts(self.folder / "spaces.db", settings.max_spaces)
        self.hub = Hub()
        self.slow = Slowdown()
        self.spaces = OrderedDict()
        self.lock = threading.Lock()
        self.heavy = asyncio.Semaphore(4)
        self.warned = False

    def sign(self, space_id, stored):
        """The key that makes a file's link: only this server can work it out, and it fits this one file only."""
        return hmac.new(self.secret, f"{space_id}/{stored}".encode("utf-8"), "sha256").hexdigest()[:40]

    def space(self, space_id):
        """The open space with this ID, or None when there is no such space."""
        with self.lock:
            space = self.spaces.get(space_id)
            if space is None:
                if not SPACE_ID.fullmatch(space_id) or not self.accounts.exists(space_id):
                    return None
                # The folder name has a prefix so no ID can be a name Windows keeps for itself, such as "con".
                space = Space(space_id, self.folder / "spaces" / f"s-{space_id}", self)
                self.spaces[space_id] = space
            self.spaces.move_to_end(space_id)
            while len(self.spaces) > OPEN_SPACES:
                self.spaces.popitem(last=False)
        if time.time() - space.purged > DAY:
            space.purge()
        return space

    def enter(self, space_id, token):
        """The space, for someone holding a good token for it. Anything else gets the same refusal."""
        if not token or self.accounts.space_of(token) != space_id:
            raise Refused(401, "Sign in to this shared space again.")
        return self.space(space_id)

    def address(self, headers, client):
        """Where a request comes from. Behind the host's proxy the real address is in a header it sets."""
        if self.settings.behind_proxy:
            real = headers.get("x-real-ip") or headers.get("x-forwarded-for", "").split(",")[-1]
            if real.strip():
                return real.strip()[:64]
            if not self.warned:
                self.warned = True
                print(
                    "DHARANA_PROXY=1 is set, but a request came without an X-Real-IP or X-Forwarded-For header."
                    " Everyone now counts as one address for the sign-in limits. Unset DHARANA_PROXY if no proxy is in front.",
                    flush=True,
                )
        return client.host if client else "unknown"


def bearer(headers):
    kind, _, token = headers.get("authorization", "").partition(" ")
    return token.strip() if kind.lower() == "bearer" else ""


def answer(status, message, headers=None):
    return JSONResponse({"detail": message}, status_code=status, headers=headers)


class TooLarge(Exception):
    pass


class BodyLimit:
    """Refuses a request whose body is bigger than its route may take. When the request says how long it is,
    that happens before any of it is read. Otherwise the reading stops as soon as the limit is passed."""

    def __init__(self, app, settings):
        self.app = app
        self.settings = settings

    def limit(self, path):
        """The most bytes a request to this path may carry, and what to say when it carries more."""
        too_much = "That is too much to send at once."
        if not path.startswith("/w/"):
            return SMALL_BODY, too_much
        route = "/" + path.split("/", 3)[-1]
        if route.startswith(FILE_BODIES):
            most = self.settings.max_upload
            # The extra megabyte is for what a browser wraps around a file when it sends it.
            return most + MB, f"That file is larger than {most // MB} MB, the most this server takes."
        return (TEXT_BODY if route.startswith("/api/text/") else OTHER_BODY), too_much

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        limit, message = self.limit(scope["path"])
        refusal = answer(413, message)
        length = dict(scope["headers"]).get(b"content-length", b"")
        if length.isdigit() and int(length) > limit:
            await refusal(scope, receive, send)
            return
        seen = {"bytes": 0, "answered": False}

        async def counted():
            message = await receive()
            seen["bytes"] += len(message.get("body", b""))
            if seen["bytes"] > limit:
                raise TooLarge()
            return message

        async def sending(message):
            seen["answered"] = True
            await send(message)

        try:
            await self.app(scope, counted, sending)
        except TooLarge:
            if not seen["answered"]:
                await refusal(scope, receive, send)


class Gate:
    """Everything under /w/<space id>/ comes through here: the token is checked, then that space's own app answers."""

    def __init__(self, server):
        self.server = server

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await send({"type": "websocket.close", "code": 1008})
            return
        request = Request(scope)
        space_id, _, rest = scope["path"][len(scope.get("root_path", "")):].lstrip("/").partition("/")
        path = "/" + rest
        try:
            space = await run_in_threadpool(self.server.enter, space_id, bearer(request.headers))
        except Refused as error:
            await answer(error.status, str(error), {"WWW-Authenticate": "Bearer"})(scope, receive, send)
            return
        if space is None or not path.startswith(SHARED_ROUTES):
            await answer(404, "Not found")(scope, receive, send)
            return
        if path.startswith(("/api/fetch-image", "/api/preview")):
            # The server fetches these from the web itself, so one space may not ask for too many.
            wait = self.server.slow.wait(("fetch", space_id), FETCHES)
            if wait:
                await answer(429, "Too many links and pictures were fetched. Try again in a few minutes.")(scope, receive, send)
                return
            self.server.slow.add(("fetch", space_id))
        asking.set(request.headers.get("x-dharana-client", "")[:64])
        inner = dict(scope, path=path, raw_path=path.encode("utf-8"), root_path="")
        if path.startswith(FILE_EDITS):
            async with space.editing:
                await self.heavy(path, space.app, inner, receive, send)
        else:
            await self.heavy(path, space.app, inner, receive, send)

    async def heavy(self, path, app, scope, receive, send):
        if not path.startswith(HEAVY):
            await app(scope, receive, send)
            return
        try:
            await asyncio.wait_for(self.server.heavy.acquire(), 10)
        except asyncio.TimeoutError:
            await answer(503, "The server is busy. Try again in a moment.")(scope, receive, send)
            return
        try:
            await app(scope, receive, send)
        finally:
            self.server.heavy.release()


class Pages(StaticFiles):
    """The app's own files. A browser asks each time whether one has changed, so a new version shows at once."""

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "no-cache"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response


class SpaceIn(BaseModel):
    id: str = ""
    password: str = ""
    invite: str = ""


def create_server(data_dir, settings=None):
    settings = settings or Settings()
    server = Server(data_dir, settings)
    static = static_folder()

    app = FastAPI(title="Dharana server", docs_url=None, redoc_url=None, openapi_url=None)
    app.state.server = server
    app.add_middleware(BodyLimit, settings=settings)
    # The desktop app's page lives on the user's own PC and calls this server from there. Nothing here uses
    # cookies: a request counts only with a token in its header, which another site cannot add.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "X-Dharana-Client"],
        max_age=7200,
    )

    @app.exception_handler(Refused)
    async def refused(request, error):
        return answer(error.status, str(error))

    @app.exception_handler(Invalid)
    async def invalid(request, error):
        return answer(400, str(error))

    def attempt(request):
        """Counts one try at signing in or creating from this address, and stops an address that tries too often."""
        address = server.address(request.headers, request.client)
        server.slow.check(("try", address), 60, "Too many tries from this address.")
        server.slow.add(("try", address))
        return address

    @app.get("/")
    def index():
        return FileResponse(static / "index.html", headers=PAGE_HEADERS)

    @app.get("/favicon.ico")
    def icon():
        return FileResponse(static.parent / "assets" / "dharana.ico")

    @app.get("/healthz")
    def health():
        return {"ok": True}

    @app.get("/api/config")
    def config():
        return {"mode": "server", "invite": bool(settings.invite)}

    @app.post("/api/spaces")
    def create_space(body: SpaceIn, request: Request):
        address = attempt(request)
        if settings.invite:
            server.slow.check(("invite", address), 5, "Too many wrong invite codes.")
            if not hmac.compare_digest(body.invite.encode("utf-8"), settings.invite.encode("utf-8")):
                server.slow.add(("invite", address))
                raise Refused(403, "That invite code is not right. Ask the person who runs this server for it.")
        server.accounts.create(body.id, body.password)
        return {"id": body.id, "token": server.accounts.new_token(body.id)}

    @app.post("/api/join")
    def join(body: SpaceIn, request: Request):
        address = attempt(request)
        space_id = body.id[:64]
        server.slow.check((space_id, address), 5, "Too many wrong passwords.")
        server.slow.check((space_id, "*"), 50, "Too many wrong passwords for this shared space.")
        if not server.accounts.right_password(space_id, body.password):
            server.slow.add((space_id, address))
            server.slow.add((space_id, "*"))
            raise Refused(401, WRONG)
        server.slow.clear((space_id, address))
        return {"id": space_id, "token": server.accounts.new_token(space_id)}

    @app.post("/api/leave")
    async def leave(request: Request):
        token = bearer(request.headers)
        space_id = await run_in_threadpool(server.accounts.space_of, token)
        if space_id:
            await run_in_threadpool(server.accounts.forget, token)
            server.hub.drop(space_id, token)
        return {"ok": True}

    @app.get("/f/{space_id}/{stored}/{key}")
    def stored_file(space_id: str, stored: str, key: str, download: bool = False):
        good = SPACE_ID.fullmatch(space_id) and STORED_NAME.fullmatch(stored)
        if not good or not hmac.compare_digest(key.encode("utf-8"), server.sign(space_id, stored).encode("utf-8")):
            raise Refused(404, "File not found")
        space = server.space(space_id)
        if space is None:
            raise Refused(404, "File not found")
        return space.files.response(stored, download)

    @app.websocket("/w/{space_id}/ws")
    async def live(socket: WebSocket, space_id: str):
        address = server.address(socket.headers, socket.client)
        await server.hub.serve(socket, space_id, server.accounts.space_of, address)

    app.mount("/w", Gate(server))
    app.mount("/static", Pages(directory=static), name="static")
    return app
