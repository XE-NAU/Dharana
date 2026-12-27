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
MAX_KNOWN = 200
WINDOW = 15 * 60
MAX_COUNTS = 20000
# How hard a password is to work out: scrypt's n, r and p. Each one takes 64 MB of memory and about half a second,
# which is why only one is worked out at a time. Passwords saved before this was raised keep their own numbers.
SCRYPT = (2**16, 8, 2)
OLD_SCRYPT = (2**14, 8, 1)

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
create table if not exists known (
    space_id text not null,
    who text not null,
    seen real not null,
    primary key (space_id, who)
);
"""


class Refused(Exception):
    """A request the server will not carry out, with the HTTP status that says why."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def hash_password(password, salt, cost):
    n, r, p = cost
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, maxmem=2**28, dklen=32)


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
        """Counts one more for a key and gives back its new count."""
        now = time.time()
        with self.lock:
            if len(self.seen) > MAX_COUNTS:
                self.seen = {name: entry for name, entry in self.seen.items() if entry[1] + WINDOW > now}
            if len(self.seen) > MAX_COUNTS:
                # The list never grows without end. The keys not counted for the longest time go, the rest stay.
                for old in list(self.seen)[:len(self.seen) - MAX_COUNTS + 100]:
                    del self.seen[old]
            # Taking the key out and putting it back keeps the list in the order the keys were last counted.
            count, started = self.seen.pop(key, (0, now))
            if started + WINDOW <= now:
                count, started = 0, now
            self.seen[key] = (count + 1, started)
            return count + 1

    def clear(self, key):
        with self.lock:
            self.seen.pop(key, None)

    def give_back(self, key):
        """Takes one off a key's count, for a try that was counted and then turned out fine."""
        with self.lock:
            count, started = self.seen.get(key, (0, 0))
            if count > 0:
                self.seen[key] = (count - 1, started)

    def refuse(self, key, what):
        minutes = math.ceil(max(self.wait(key, 0), 1) / 60)
        raise Refused(429, f"{what} Wait {minutes} minute{'s' if minutes > 1 else ''}, then try again.")

    def check(self, key, limit, what):
        if self.wait(key, limit):
            self.refuse(key, what)

    def take(self, key, limit, what):
        """Counts a try before it is looked at, so many tries sent at the same moment cannot all slip through."""
        if self.add(key) > limit:
            self.refuse(key, what)


class Accounts:
    """The list of shared spaces with their passwords, and the tokens handed out to people who joined."""

    def __init__(self, path, max_spaces):
        self.path = str(path)
        self.max_spaces = max_spaces
        # One password is worked out at a time, so many sign-ins at once cannot use up the memory.
        self.hashing = threading.Lock()
        with self._db() as db:
            db.execute("pragma journal_mode = wal")
            db.executescript(SCHEMA)
            if "n" not in [column[1] for column in db.execute("pragma table_info(spaces)")]:
                # A list made before the numbers were kept with each password: those were all made the old way.
                for name, value in zip("nrp", OLD_SCRYPT):
                    db.execute(f"alter table spaces add column {name} integer not null default {value}")
            db.execute("delete from tokens where expires_at < ?", (time.time(),))

    @contextmanager
    def _db(self):
        db = sqlite3.connect(self.path, timeout=15)
        # What is deleted is wiped from the file too, so a deleted space leaves no password hash behind.
        db.execute("pragma secure_delete = on")
        try:
            with db:
                yield db
        finally:
            db.close()

    def _hash(self, password, salt, cost):
        if not self.hashing.acquire(timeout=10):
            raise Refused(503, "The server is busy. Try again in a moment.")
        try:
            return hash_password(password, salt, cost)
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
        hashed = self._hash(password, salt, SCRYPT)
        with self._db() as db:
            db.execute("begin immediate")
            if db.execute("select count(*) from spaces").fetchone()[0] >= self.max_spaces:
                raise Refused(403, "This server already holds as many shared spaces as it allows.")
            try:
                db.execute(
                    "insert into spaces (id, salt, hash, created_at, n, r, p) values (?, ?, ?, ?, ?, ?, ?)",
                    (space_id, salt, hashed, time.time(), *SCRYPT),
                )
            except sqlite3.IntegrityError:
                raise Invalid("That ID is already taken. Choose another one.")

    def delete(self, space_id):
        """Takes a space off the list, with every token and everything else kept about it."""
        with self._db() as db:
            db.execute("begin immediate")
            for table in ("tokens", "known"):
                db.execute(f"delete from {table} where space_id = ?", (space_id,))
            db.execute("delete from spaces where id = ?", (space_id,))

    def right_password(self, space_id, password):
        """True when the password is right. A space that does not exist costs the same time as a wrong password."""
        row = None
        if isinstance(space_id, str) and SPACE_ID.fullmatch(space_id):
            with self._db() as db:
                row = db.execute("select salt, hash, n, r, p from spaces where id = ?", (space_id,)).fetchone()
        if not isinstance(password, str) or len(password) > MAX_PASSWORD:
            password = ""
        salt, known, *cost = row if row else (b"no such space...", b"", *SCRYPT)
        right = hmac.compare_digest(self._hash(password, salt, cost), known)
        if right and tuple(cost) != SCRYPT:
            self._harden(space_id, password)
        return right

    def _harden(self, space_id, password):
        """Saves a password again the way new ones are saved, now that it has just been typed in."""
        salt = secrets.token_bytes(16)
        hashed = self._hash(password, salt, SCRYPT)
        with self._db() as db:
            db.execute("update spaces set salt = ?, hash = ?, n = ?, r = ?, p = ? where id = ?", (salt, hashed, *SCRYPT, space_id))

    def know(self, space_id, who):
        """Remembers that someone at this address got into the space with its password."""
        with self._db() as db:
            db.execute("begin immediate")
            db.execute("insert or replace into known values (?, ?, ?)", (space_id, who, time.time()))
            db.execute(
                "delete from known where space_id = ? and who not in"
                " (select who from known where space_id = ? order by seen desc limit ?)",
                (space_id, space_id, MAX_KNOWN),
            )

    def knows(self, space_id, who):
        with self._db() as db:
            return db.execute("select 1 from known where space_id = ? and who = ?", (space_id, who)).fetchone() is not None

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
