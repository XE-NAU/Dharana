import hashlib
import hmac
import math
import re
import secrets
import sqlite3
import threading
import time
from contextlib import contextmanager

from .store import Invalid

SPACE_ID = re.compile(r"[a-z0-9][a-z0-9-]{2,31}")
MIN_PASSWORD = 8
MAX_PASSWORD = 200
TOKEN_LIFE = 90 * 24 * 60 * 60
DAY = 24 * 60 * 60
MAX_TOKENS = 100
WINDOW = 15 * 60

SCHEMA = """
create table if not exists spaces (
    id text primary key,
    salt blob not null,
    hash blob not null,
    created_at real not null
);
create table if not exists tokens (
    hash text primary key,
    space_id text not null,
    expires_at real not null,
    created_at real not null
);
create index if not exists tokens_space on tokens (space_id);
"""


class Refused(Exception):
    """A request the server will not carry out, with the HTTP status that says why."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def hash_password(password, salt):
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=32)


def hash_token(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


class Slowdown:
    """Counts things that went wrong, by key, and says when a key has had too many for now."""

    def __init__(self):
        self.seen = {}
        self.lock = threading.Lock()

    def wait(self, key, limit):
        """How many seconds this key still has to wait. 0 when it may go on."""
        with self.lock:
            count, started = self.seen.get(key, (0, 0))
        left = started + WINDOW - time.time()
        return left if count >= limit and left > 0 else 0

    def add(self, key):
        now = time.time()
        with self.lock:
            if len(self.seen) > 20000:
                self.seen = {name: entry for name, entry in self.seen.items() if entry[1] + WINDOW > now}
            if len(self.seen) > 20000:
                # Never let the list grow without end, even if that forgets who was being slowed down.
                self.seen = {}
            count, started = self.seen.get(key, (0, now))
            if started + WINDOW <= now:
                count, started = 0, now
            self.seen[key] = (count + 1, started)

    def clear(self, key):
        with self.lock:
            self.seen.pop(key, None)

    def check(self, key, limit, what):
        left = self.wait(key, limit)
        if left:
            minutes = math.ceil(left / 60)
            raise Refused(429, f"{what} Wait {minutes} minute{'s' if minutes > 1 else ''}, then try again.")


class Accounts:
    """The list of shared spaces with their passwords, and the tokens handed out to people who joined."""

    def __init__(self, path, max_spaces):
        self.path = str(path)
        self.max_spaces = max_spaces
        # One password is worked out at a time: each one takes 16 MB of memory and a moment of processor time.
        self.hashing = threading.Lock()
        with self._db() as db:
            db.execute("pragma journal_mode = wal")
            db.executescript(SCHEMA)
            db.execute("delete from tokens where expires_at < ?", (time.time(),))

    @contextmanager
    def _db(self):
        db = sqlite3.connect(self.path, timeout=15)
        try:
            with db:
                yield db
        finally:
            db.close()

    def _hash(self, password, salt):
        if not self.hashing.acquire(timeout=10):
            raise Refused(503, "The server is busy. Try again in a moment.")
        try:
            return hash_password(password, salt)
        finally:
            self.hashing.release()

    def exists(self, space_id):
        with self._db() as db:
            return db.execute("select 1 from spaces where id = ?", (space_id,)).fetchone() is not None

    def create(self, space_id, password):
        if not isinstance(space_id, str) or not SPACE_ID.fullmatch(space_id):
            raise Invalid("An ID is 3 to 32 small letters, digits or hyphens, and starts with a letter or digit.")
        if not isinstance(password, str) or len(password) < MIN_PASSWORD:
            raise Invalid(f"A password needs at least {MIN_PASSWORD} characters.")
        if len(password) > MAX_PASSWORD:
            raise Invalid(f"A password can be at most {MAX_PASSWORD} characters.")
        if self.exists(space_id):
            raise Invalid("That ID is already taken. Choose another one.")
        salt = secrets.token_bytes(16)
        hashed = self._hash(password, salt)
        with self._db() as db:
            db.execute("begin immediate")
            if db.execute("select count(*) from spaces").fetchone()[0] >= self.max_spaces:
                raise Refused(403, "This server already holds as many shared spaces as it allows.")
            try:
                db.execute("insert into spaces values (?, ?, ?, ?)", (space_id, salt, hashed, time.time()))
            except sqlite3.IntegrityError:
                raise Invalid("That ID is already taken. Choose another one.")

    def right_password(self, space_id, password):
        """True when the password is right. A space that does not exist costs the same time as a wrong password."""
        row = None
        if isinstance(space_id, str) and SPACE_ID.fullmatch(space_id):
            with self._db() as db:
                row = db.execute("select salt, hash from spaces where id = ?", (space_id,)).fetchone()
        if not isinstance(password, str) or len(password) > MAX_PASSWORD:
            password = ""
        salt, known = row if row else (b"no such space...", b"")
        return hmac.compare_digest(self._hash(password, salt), known)

    def new_token(self, space_id):
        token = secrets.token_urlsafe(32)
        now = time.time()
        with self._db() as db:
            db.execute("begin immediate")
            db.execute("insert into tokens values (?, ?, ?, ?)", (hash_token(token), space_id, now + TOKEN_LIFE, now))
            # A space keeps its newest tokens only, so signing in again and again cannot fill the list.
            db.execute(
                "delete from tokens where space_id = ? and hash not in"
                " (select hash from tokens where space_id = ? order by created_at desc limit ?)",
                (space_id, space_id, MAX_TOKENS),
            )
        return token

    def space_of(self, token):
        """The space a token signs in to, or None. A token in use is kept alive."""
        if not isinstance(token, str) or not 20 <= len(token) <= 100:
            return None
        hashed = hash_token(token)
        now = time.time()
        with self._db() as db:
            row = db.execute("select space_id, expires_at from tokens where hash = ?", (hashed,)).fetchone()
            if row is None or row[1] < now:
                return None
            if row[1] < now + TOKEN_LIFE - DAY:
                db.execute("update tokens set expires_at = ? where hash = ?", (now + TOKEN_LIFE, hashed))
        return row[0]

    def forget(self, token):
        with self._db() as db:
            db.execute("delete from tokens where hash = ?", (hash_token(token),))
