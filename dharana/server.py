"""The hosted server: many shared spaces, each one the desktop app's own routes over its own folder."""
import asyncio
import hmac
import json
import math
import os
import secrets
import shutil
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
from .app import KEEP_DELETED, MAX_SAVED, PICKED, create_app, static_folder
from .files import LAYERS, MAX_UPLOAD, STORED_NAME, Files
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
# Even an empty stored file takes a folder on the disk, so each one counts for at least this much.
MIN_FILE = 8 * 1024
MAX_FILES = 5000
MAX_PALETTES = 200
# A board is sent to the screen whole, with the bullets of its cards, so it may only hold so much.
MAX_BOARD_ITEMS = 5000
MAX_BOARD_BYTES = 16 * MB
MAX_BULLETS = 5000
# How long a request may wait for its turn, and how long its body may take to arrive or its answer to be read.
WAIT = 15
SLOW_SECONDS = 180
FULL = "This shared space is full. Delete a whole node from the sidebar to make room."
TOO_MANY_FILES = "This shared space holds as many files as it can. Delete a node that has files in it to make room."
BOARD_FULL = "This board holds as much as it can. Put new things in another node or on another whiteboard."
BUSY = "The server is busy. Try again in a moment."
WRONG = "The ID or password is not right."
CLOSED = (
    "This server does not take new shared spaces: no invite code has been set on it."
    " Ask the person who runs it, or join a shared space that already exists."
)

# The page that sent the request now being handled, so its own change is not sent back to it.
asking = ContextVar("asking", default="")

# The only routes of the desktop app that a shared space has. Opening a file in a program, showing it in
# Explorer, exporting to Downloads and reading handwriting belong to the user's own PC and are left out.
SHARED_ROUTES = (
    "/api/notebooks", "/api/items", "/api/files", "/api/fetch-image", "/api/new-file", "/api/pdf",
    "/api/text/", "/api/sheet/", "/api/paint/", "/api/discard", "/api/preview", "/api/colors", "/api/palettes/",
)
# Two routes under those are left out all the same. Picking a colour with the browser extension belongs to the
# user's own PC. Saving a drawing as one flat picture is no longer done by the app (it saves the layers with it),
# and was the one way of writing a file whose size could not be checked against the room left.
NOT_SHARED = (PICKED, "/api/paint/{item_id}")
# Reading these can take long or much memory, so each space runs one at a time and the server a few.
FETCHED = ("/api/fetch-image", "/api/preview")
HEAVY = FETCHED + ("/api/sheet/",)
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
# The parts of an item that have to be text, and how long each may be.
TEXTS = {
    "title": 500, "name": 255, "subtitle": 2000, "url": 2000, "link": 2000, "text": MAX_DATA, "file": 64, "key": 64,
    "type": 20, "video": 64, "color": 32, "from": 64, "to": 64, "textFont": 64,
}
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
    # New spaces need this code. With no code, nobody can create one unless open says anyone may.
    invite: str = ""
    open: bool = False
    # False when only the program that runs the server knows the code, so its page offers nobody to create a space.
    invite_shown: bool = True
    max_upload: int = 25 * MB
    max_space: int = 200 * MB
    max_spaces: int = 20
    # The header in which the host's proxy puts a visitor's address. Empty when no proxy is in front.
    address_header: str = ""


def settings_from_environment():
    env = os.environ
    return Settings(
        invite=env.get("DHARANA_INVITE", ""),
        open=env.get("DHARANA_OPEN", "") == "1",
        max_upload=int(env.get("DHARANA_MAX_UPLOAD_MB", 25)) * MB,
        max_space=int(env.get("DHARANA_SPACE_MB", 200)) * MB,
        max_spaces=int(env.get("DHARANA_MAX_SPACES", 20)),
        address_header=env.get("DHARANA_ADDRESS_HEADER", "").strip(),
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
        if name in TEXTS and len(value) > TEXTS[name]:
            raise Invalid(f"The {name} of an item is too long. It can be at most {TEXTS[name]} characters.")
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

    def used_files(self):
        """The stored names that any item, deleted or not, still points to."""
        names = set()
        with self._db() as db:
            for row in db.execute("select data from items where instr(data, '\"file\"') > 0"):
                names.update(STORED_NAME.findall(row[0]))
        return names

    def check_board(self, notebook_id, parent_id, more, adding):
        """Refuses what would make one board hold more than may be sent to a screen at once."""
        with self._db() as db:
            count, size = db.execute(
                "select count(*), coalesce(sum(length(data)), 0) from items"
                " where notebook_id = ? and parent_id is ? and deleted = 0",
                (notebook_id, parent_id),
            ).fetchone()
        if size + more > MAX_BOARD_BYTES or (adding and count >= MAX_BOARD_ITEMS):
            raise Invalid(BOARD_FULL)

    def check_bullets(self, notebook_id, parent_id):
        """A new bullet is also sent with the board its card is on, so the cards there may only have so many."""
        with self._db() as db:
            card = db.execute("select parent_id from items where id = ?", (parent_id,)).fetchone()
            if card is None:
                return
            count = db.execute(
                "select count(*) from items as card join items as bullet"
                " on bullet.notebook_id = card.notebook_id and bullet.parent_id = card.id"
                " where card.notebook_id = ? and card.parent_id is ? and card.kind = 'node' and card.deleted = 0"
                " and bullet.kind = 'node' and bullet.deleted = 0",
                (notebook_id, card[0]),
            ).fetchone()[0]
        if count >= MAX_BULLETS:
            raise Invalid(BOARD_FULL)

    def check_added(self, notebook_id, parent_id, kind, more):
        self.check_board(notebook_id, parent_id, more, True)
        if kind == "node" and parent_id is not None:
            self.check_bullets(notebook_id, parent_id)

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
        data = item.get("data") or {}
        check_data(data)
        with self.lock:
            self.space.check_room()
            self.check_added(item["notebook_id"], item.get("parent_id"), item["kind"], len(json.dumps(data)))
            made = super().create_item(item)
            self.space.tell({"type": "item", "item": made, "new": True, "deleted": False, "saved": False})
        return made

    def update_item(self, item_id, changes):
        check_box(changes)
        data = changes.get("data") or {}
        check_data(data)
        with self.lock:
            with self._db() as db:
                row = db.execute("select notebook_id, parent_id, kind, length(data) from items where id = ?", (item_id,)).fetchone()
            if row and data:
                self.space.check_room()
                more = len(json.dumps(data))
                if row[3] + more > MAX_DATA:
                    raise Invalid("That is too much to keep in one item")
                self.check_board(row[0], row[1], more, False)
            if row and changes.get("deleted") is False:
                # Bringing a deleted item back puts it on its board again.
                self.check_added(row[0], row[1], row[2], 0)
            item = super().update_item(item_id, changes)
            with self._db() as db:
                deleted = bool(db.execute("select deleted from items where id = ?", (item_id,)).fetchone()[0])
            # A new size means the file this node holds was saved again or swapped for another.
            saved = "size" in data
            if saved:
                self.space.recount(item["data"].get("file"))
            self.space.tell({"type": "item", "item": item, "new": False, "deleted": deleted, "saved": saved})
        return item

    def save_color(self, color_id, value, source=""):
        self.space.check_room()
        if len(self.colors()["saved"]) >= MAX_SAVED:
            raise Invalid("There are too many saved colours. Remove some first.")
        super().save_color(color_id, value, source)

    def save_palette(self, palette_id, name, colors):
        self.space.check_room()
        others = [palette for palette in self.colors()["palettes"] if palette["id"] != palette_id]
        if len(others) >= MAX_PALETTES:
            raise Invalid("There are too many palettes. Remove some first.")
        super().save_palette(palette_id, name, colors)


class SharedFiles(Files):
    """Stored files of one shared space: kept within its limits, and never run by a browser."""

    def __init__(self, folder, space):
        super().__init__(folder)
        self.space = space
        # One file is taken in at a time, so several arriving together cannot each use the same last bit of room.
        self.saving = threading.Lock()

    def save(self, stream, name, limit=MAX_UPLOAD):
        with self.saving:
            self.space.check_room()
            if self.space.file_count() >= MAX_FILES:
                raise Invalid(TOO_MANY_FILES)
            limit = min(limit, self.space.settings.max_upload)
            room = self.space.room()
            try:
                saved = super().save(stream, name, min(limit, room))
            except Invalid:
                if room < limit:
                    raise Invalid(FULL)
                raise
            if saved["name"].lower().endswith(SHEETS) and unpacked_size(self.path_of(saved["file"])) > MAX_SHEET:
                self.remove([saved["file"]])
                raise Invalid(f"That Excel file is too big to open here. The limit is {MAX_SHEET // MB} MB when unpacked.")
            self.space.recount(saved["file"])
        saved["key"] = self.space.sign(saved["file"])
        return saved

    def editable(self, stored, ending):
        self.space.check_room()
        path = self.path_of(stored)
        # The first change keeps a copy of the file as it was, and that copy needs room too.
        if not (path.parent / "original").exists() and path.stat().st_size > self.space.room():
            raise Invalid(FULL)
        # A change to a sheet can add as much as the request that carries it, so that much has to be free.
        if ending in SHEETS and self.space.room() < OTHER_BODY:
            raise Invalid(FULL)
        path = super().editable(stored, ending)
        self.space.recount(stored)
        if ending in SHEETS and unpacked_size(path) > MAX_SHEET:
            raise Invalid("This Excel file has grown too big to change here. Download it and use Excel.")
        return path

    def check_growth(self, old, new):
        """Refuses a save that would make a file bigger by more than the room that is left."""
        self.space.check_room()
        if new - old > self.space.room():
            raise Invalid(FULL)

    def write_text(self, stored, text):
        # Each line end may become one byte longer when the text is written.
        self.check_growth(self.path_of(stored).stat().st_size, len(text.encode("utf-8")) + text.count("\n"))
        size = super().write_text(stored, text)
        self.space.recount(stored)
        return size

    def save_drawing(self, stored, picture, facts, pictures):
        path = self.path_of(stored)
        kept = path.parent / LAYERS
        old = path.stat().st_size + (kept.stat().st_size if kept.exists() else 0)
        # The few KB are for what the file of layers needs besides the pictures themselves.
        self.check_growth(old, len(picture) + sum(len(layer) for layer in pictures) + 4096)
        super().save_drawing(stored, picture, facts, pictures)
        self.space.recount(stored)

    def remove(self, names):
        super().remove(names)
        for name in names:
            self.space.recount(name)

    def response(self, stored, download=False):
        path = self.path_of(stored)
        headers = {
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
            "Access-Control-Allow-Origin": "*",
            # The desktop page reads the file's own name from here when it downloads it.
            "Access-Control-Expose-Headers": "Content-Disposition",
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
        # One change to a stored file at a time and one slow piece of work at a time. Three such requests may be
        # in hand at once, each held in memory with its answer, from the first byte in to the last byte out.
        self.editing = asyncio.Lock()
        self.heavy = asyncio.Semaphore(1)
        self.in_hand = asyncio.Semaphore(3)
        # What each stored file takes on the disk, by its stored name, and when all of them were last looked at.
        self.sizes = {}
        self.measured = -100000
        self.counting = threading.Lock()
        self.app = create_app(self.folder, launch=refuse, downloads=self.folder / "downloads", shared=self)
        routes = self.app.router.routes
        routes[:] = [route for route in routes if shared_route(getattr(route, "path", ""))]
        self.purge()

    def sign(self, stored):
        return self.server.sign(self.id, stored)

    def tell(self, message):
        from_thread.run_sync(self.server.hub.publish, self.id, message, asking.get())

    def measure(self):
        """Looks at every stored file again, in case the count has drifted."""
        sizes = {}
        with os.scandir(self.folder / "files") as found:
            for entry in found:
                if entry.is_dir():
                    sizes[entry.name] = max(folder_size(entry.path), MIN_FILE)
        with self.counting:
            self.sizes = sizes
            self.measured = time.monotonic()

    def recount(self, stored):
        """Looks again at one stored file, after it was written to or removed."""
        if not isinstance(stored, str) or not STORED_NAME.fullmatch(stored):
            return
        folder = self.folder / "files" / stored
        with self.counting:
            if folder.is_dir():
                self.sizes[stored] = max(folder_size(folder), MIN_FILE)
            else:
                self.sizes.pop(stored, None)

    def file_count(self):
        self.used()
        return len(self.sizes)

    def used(self):
        """Bytes this space takes on the disk: its nodes and items, and its stored files."""
        if time.monotonic() - self.measured > 600:
            self.measure()
        with self.counting:
            return self.store.size() + sum(self.sizes.values())

    def room(self):
        return max(self.settings.max_space - self.used(), 0)

    def check_room(self):
        if self.room() <= 0:
            raise Invalid(FULL)

    def purge(self):
        """Clears out what was deleted long ago, and stored files that nothing has pointed to for a day."""
        self.purged = time.time()
        self.files.remove(self.store.purge(KEEP_DELETED))
        used = self.store.used_files()
        unused = []
        with os.scandir(self.folder / "files") as found:
            for entry in found:
                if entry.name not in used and entry.stat().st_mtime < self.purged - DAY:
                    unused.append(entry.name)
        self.files.remove(unused)


def shared_route(path):
    return path.startswith(SHARED_ROUTES) and path not in NOT_SHARED


def read_secret(path):
    """The key that signs file links. Made once and kept beside the data, unless DHARANA_SECRET is set."""
    given = os.environ.get("DHARANA_SECRET", "")
    if given and len(given.encode("utf-8")) < 32:
        raise ValueError("DHARANA_SECRET is too short. Give it at least 32 characters, or leave it out and the server makes its own key.")
    if given:
        return given.encode("utf-8")
    if not path.exists():
        path.write_bytes(secrets.token_bytes(32))
    secret = path.read_bytes()
    if len(secret) < 32:
        raise ValueError(
            f"The key in {path} is damaged: it should hold 32 bytes. Put the file back from a backup."
            " Deleting it makes a new key, but pictures and files stored so far will then no longer open."
        )
    return secret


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
        self.shown = 0

    def sign(self, space_id, stored):
        """The key that makes a file's link: only this server can work it out, and it fits this one file only."""
        return hmac.new(self.secret, f"{space_id}/{stored}".encode("utf-8"), "sha256").hexdigest()[:40]

    def who(self, space_id, address):
        """A mark for an address that has been in a space, kept instead of the address itself."""
        return hmac.new(self.secret, f"who/{space_id}/{address}".encode("utf-8"), "sha256").hexdigest()[:32]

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

    def remove(self, space_id):
        """Deletes a space for good: its place on the list, every sign-in to it, and its folder."""
        folder = self.folder / "spaces" / f"s-{space_id}"
        gone = self.folder / "spaces" / f"gone-{secrets.token_hex(8)}"
        # Under the same lock that opens a space, so nothing can open this one again while it goes.
        with self.lock:
            self.accounts.delete(space_id)
            self.spaces.pop(space_id, None)
            try:
                # Under another name first, so a new space with the same ID never sees what is left of this one.
                os.rename(folder, gone)
            except OSError:
                gone = folder
        shutil.rmtree(gone, ignore_errors=True)

    def address(self, headers, client):
        """Where a request comes from. Behind the host's proxy that is in the one header named in the settings.
        A proxy adds the address it saw to the end of what was there, so the last address in the header counts."""
        name = self.settings.address_header
        if name:
            real = headers.get(name, "").split(",")[-1].strip()
            if real:
                return real[:64]
            if not self.warned:
                self.warned = True
                print(
                    f"DHARANA_ADDRESS_HEADER is {name}, but a request came without that header."
                    " Everyone now counts as one address for the sign-in limits. Set it to the header the proxy really sends.",
                    flush=True,
                )
        return client.host if client else "unknown"

    def show_address(self, headers, client):
        """Prints, for the first few visitors, what could be their address. The person who runs the server compares
        it with their own address to choose DHARANA_ADDRESS_HEADER."""
        if self.shown >= 5:
            return
        self.shown += 1
        seen = {name: headers.get(name) for name in ("x-real-ip", "x-forwarded-for") if headers.get(name)}
        print(
            f"Visitor {self.shown} of 5: the connection came from {client.host if client else 'unknown'},"
            f" address headers: {seen or 'none'}, counted as {self.address(headers, client)}.",
            flush=True,
        )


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
        if space is None or not shared_route(path):
            await answer(404, "Not found")(scope, receive, send)
            return
        # The server fetches these from the web itself, so one space may not ask for too many.
        if path.startswith(FETCHED) and self.server.slow.add(("fetch", space_id)) > FETCHES:
            await answer(429, "Too many links and pictures were fetched. Try again in a few minutes.")(scope, receive, send)
            return
        asking.set(request.headers.get("x-dharana-client", "")[:64])
        inner = dict(scope, path=path, raw_path=path.encode("utf-8"), root_path="")
        turns = [space.editing] if path.startswith(FILE_EDITS) else []
        if path.startswith(HEAVY):
            turns += [space.heavy, self.server.heavy]
        if not turns:
            await space.app(inner, receive, send)
            return
        if not await got(space.in_hand):
            await answer(503, BUSY)(scope, receive, send)
            return
        try:
            await self.waited_for(turns, space.app, inner, scope, receive, send)
        finally:
            space.in_hand.release()

    async def waited_for(self, turns, app, inner, scope, receive, send):
        """Handles a request that others may have to wait for. All of it is read before its turn starts, and
        its answer is sent after its turn is over, so neither a slow sender nor a slow reader holds anybody up."""
        try:
            body = await asyncio.wait_for(read_body(receive), SLOW_SECONDS)
        except asyncio.TimeoutError:
            await answer(408, "That took too long to arrive. Try again on a better connection.")(scope, receive, send)
            return
        kept = await self.in_turn(turns, app, inner, Replay(body, receive))
        if kept is None:
            await answer(503, BUSY)(scope, receive, send)
            return
        try:
            await asyncio.wait_for(kept.send_on(send), SLOW_SECONDS)
        except asyncio.TimeoutError:
            # Whoever asked is not reading the answer, so the connection is given up.
            return

    async def in_turn(self, turns, app, scope, receive):
        """Waits for each turn in order, lets the app answer, and gives the turns back.
        Gives what the app answered, or None when a turn did not come in time."""
        held = []
        kept = Kept()
        try:
            for turn in turns:
                if not await got(turn):
                    return None
                held.append(turn)
            await app(scope, receive, kept)
        finally:
            for turn in held:
                turn.release()
        return kept


class Kept:
    """Keeps what the app answers, to be sent on once its turn is over."""

    def __init__(self):
        self.messages = []

    async def __call__(self, message):
        self.messages.append(message)

    async def send_on(self, send):
        for message in self.messages:
            await send(message)


async def got(turn):
    """Waits a while for a lock or a free place. False when it did not come free in time."""
    try:
        await asyncio.wait_for(turn.acquire(), WAIT)
    except asyncio.TimeoutError:
        return False
    return True


async def read_body(receive):
    parts = []
    while True:
        message = await receive()
        parts.append(message.get("body", b""))
        if message["type"] != "http.request" or not message.get("more_body"):
            return b"".join(parts)


class Replay:
    """Hands a request body that was already read to the app, as if it were arriving now."""

    def __init__(self, body, receive):
        self.body = body
        self.receive = receive

    async def __call__(self):
        if self.body is None:
            return await self.receive()
        body, self.body = self.body, None
        return {"type": "http.request", "body": body, "more_body": False}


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
        server.slow.take(("try", address), 60, "Too many tries from this address.")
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
    def config(request: Request):
        server.show_address(request.headers, request.client)
        # create says whether a new space can be made here at all, invite whether that takes a code.
        invite = bool(settings.invite) and settings.invite_shown
        return {"mode": "server", "invite": invite, "create": invite or settings.open}

    @app.post("/api/spaces")
    def create_space(body: SpaceIn, request: Request):
        address = attempt(request)
        if settings.invite:
            # Every try is counted before it is looked at. A right code is then taken off the count again.
            server.slow.take(("invite", address), 5, "Too many wrong invite codes.")
            if not hmac.compare_digest(body.invite.encode("utf-8"), settings.invite.encode("utf-8")):
                raise Refused(403, "That invite code is not right. Ask the person who runs this server for it.")
            server.slow.give_back(("invite", address))
        elif not settings.open:
            raise Refused(403, CLOSED)
        server.accounts.create(body.id, body.password)
        server.accounts.know(body.id, server.who(body.id, address))
        return {"id": body.id, "token": server.accounts.new_token(body.id)}

    def password_try(space_id, address):
        """Counts one try at a space's password from an address, before the password is looked at."""
        server.slow.take((space_id, address), 5, "Too many wrong passwords.")
        # Someone who got in from this address before is not shut out when strangers guess at the password.
        if server.accounts.knows(space_id, server.who(space_id, address)):
            return True
        server.slow.take((space_id, "*"), 50, "Too many wrong passwords for this shared space.")
        return False

    @app.post("/api/join")
    def join(body: SpaceIn, request: Request):
        address = attempt(request)
        space_id = body.id
        if not SPACE_ID.fullmatch(space_id):
            # No space can have such an ID, so nothing is counted under it.
            raise Refused(401, WRONG)
        known = password_try(space_id, address)
        if not server.accounts.right_password(space_id, body.password):
            raise Refused(401, WRONG)
        server.slow.clear((space_id, address))
        if not known:
            server.slow.give_back((space_id, "*"))
        server.accounts.know(space_id, server.who(space_id, address))
        return {"id": space_id, "token": server.accounts.new_token(space_id)}

    @app.post("/api/spaces/{space_id}/delete")
    def delete_space(space_id: str, body: SpaceIn, request: Request):
        """Deletes a whole space. It takes a token for the space and its password once more."""
        address = attempt(request)
        if not SPACE_ID.fullmatch(space_id) or server.accounts.space_of(bearer(request.headers)) != space_id:
            raise Refused(401, "Sign in to this shared space again.")
        server.slow.take((space_id, address), 5, "Too many wrong passwords.")
        if not server.accounts.right_password(space_id, body.password):
            raise Refused(403, "That password is not right.")
        server.slow.clear((space_id, address))
        server.remove(space_id)
        from_thread.run_sync(server.hub.close_room, space_id)
        return {"ok": True}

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
