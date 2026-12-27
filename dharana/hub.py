import asyncio
import json
import math
import re
import time

from starlette.concurrency import run_in_threadpool

MAX_SOCKETS = 1000
MAX_PEOPLE = 40
# One address may hold this many connections, and this many that have not yet shown a token.
MAX_FROM_ONE = 60
MAX_UNKNOWN = 8
# One sign-in may hold this many connections in its space: a few windows, not the whole room.
MAX_PER_TOKEN = 8
# A page says something every half minute. A connection that stays quiet this long is closed,
# and every so often a connection has to show that its sign-in still counts.
QUIET_SECONDS = 120
CHECK_EVERY = 600
MAX_WAITING = 200
HELLO_SECONDS = 10
MAX_MESSAGE = 32 * 1024
MAX_POINTS = 2000
FAST = 40
TOO_FAST = 400

BAD_TOKEN = 4401
NO_HELLO = 4408
GONE = 4410
TOO_BIG = 4413
TOO_MANY = 4429

ID = re.compile(r"[A-Za-z0-9-]{8,64}")
COLOUR = re.compile(r"#[0-9a-fA-F]{6}")


def number(value, low, high):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and low <= value <= high


def pen_message(message):
    """A line being drawn, rebuilt from only the parts that are allowed. None when it is not a proper one."""
    stroke, root, parent = message.get("id"), message.get("root"), message.get("parent")
    if not isinstance(stroke, str) or not ID.fullmatch(stroke):
        return None
    if not isinstance(root, str) or not ID.fullmatch(root):
        return None
    if parent is not None and (not isinstance(parent, str) or not ID.fullmatch(parent)):
        return None
    pen = {"type": "pen", "id": stroke, "root": root, "parent": parent}
    if message.get("end") is True:
        pen["end"] = True
        return pen
    colour, width, points = message.get("color"), message.get("width"), message.get("points")
    if not isinstance(colour, str) or not COLOUR.fullmatch(colour) or not number(width, 0.5, 64):
        return None
    if not isinstance(points, list) or not 2 <= len(points) <= MAX_POINTS or len(points) % 2:
        return None
    if not all(number(value, -1e7, 1e7) for value in points):
        return None
    pen.update(color=colour, width=width, points=points)
    return pen


def count(counts, key, change):
    """Adds to a count kept by key, and drops the key when its count is back to nothing."""
    counts[key] = counts.get(key, 0) + change
    if counts[key] <= 0:
        del counts[key]


class Member:
    """One open connection: the page it belongs to and the messages waiting to go out to it."""

    def __init__(self, socket, client, token):
        self.socket = socket
        self.client = client
        self.token = token
        self.waiting = asyncio.Queue(MAX_WAITING)
        self.closing = None
        self.checked = time.monotonic()

    async def send_all(self):
        try:
            while True:
                await self.socket.send_text(await self.waiting.get())
        except Exception:
            # The connection is gone. The reading side notices and tidies up.
            return

    def close(self, code):
        """Closes the connection from outside its own loop, which then ends by itself."""
        if self.closing is None:
            self.closing = asyncio.create_task(self.shut(code))

    async def shut(self, code):
        try:
            await self.socket.close(code)
        except Exception:
            return


class Hub:
    """Keeps the open connections of every shared space and passes messages between them."""

    def __init__(self):
        self.rooms = {}
        self.open = 0
        self.by_address = {}
        self.unknown = {}

    def people(self, space_id):
        return len(self.rooms.get(space_id, ()))

    def publish(self, space_id, message, skip=""):
        """Sends a message to everyone in a space, except the page that made the change."""
        text = json.dumps(message)
        for member in list(self.rooms.get(space_id, ())):
            if skip and member.client == skip:
                continue
            try:
                member.waiting.put_nowait(text)
            except asyncio.QueueFull:
                # It cannot keep up. It is dropped, and reloads the board when it connects again.
                member.close(TOO_MANY)

    def drop(self, space_id, token):
        """Closes the connections that signed in with a token that has just been forgotten."""
        for member in list(self.rooms.get(space_id, ())):
            if member.token == token:
                member.close(BAD_TOKEN)

    def close_room(self, space_id):
        """Closes every connection to a space that has just been deleted."""
        for member in list(self.rooms.get(space_id, ())):
            member.close(GONE)

    async def hello(self, socket, space_id, space_of):
        """Reads the first message, which must carry a good token for this space."""
        try:
            first = await asyncio.wait_for(socket.receive(), HELLO_SECONDS)
        except asyncio.TimeoutError:
            await socket.close(NO_HELLO)
            return None
        text = first.get("text")
        if first["type"] != "websocket.receive" or not text or len(text) > MAX_MESSAGE:
            return None
        try:
            message = json.loads(text)
        except (ValueError, RecursionError):
            message = None
        token = message.get("token") if isinstance(message, dict) else None
        client = message.get("client") if isinstance(message, dict) else None
        good = isinstance(token, str) and isinstance(client, str) and ID.fullmatch(client)
        if not good or await run_in_threadpool(space_of, token) != space_id:
            await socket.close(BAD_TOKEN)
            return None
        return Member(socket, client, token)

    async def serve(self, socket, space_id, space_of, address):
        """Runs one connection from start to finish. space_of(token) gives the space a token belongs to."""
        crowded = self.by_address.get(address, 0) >= MAX_FROM_ONE or self.unknown.get(address, 0) >= MAX_UNKNOWN
        if self.open >= MAX_SOCKETS or crowded:
            await socket.close(TOO_MANY)
            return
        self.open += 1
        count(self.by_address, address, 1)
        try:
            await socket.accept()
            count(self.unknown, address, 1)
            try:
                member = await self.hello(socket, space_id, space_of)
            finally:
                count(self.unknown, address, -1)
            if member is None:
                return
            room = self.rooms.setdefault(space_id, set())
            same = sum(1 for other in room if other.token == member.token)
            if len(room) >= MAX_PEOPLE or same >= MAX_PER_TOKEN:
                await socket.close(TOO_MANY)
                return
            await self.stay(member, room, space_id, space_of)
        finally:
            self.open -= 1
            count(self.by_address, address, -1)

    async def stay(self, member, room, space_id, space_of):
        room.add(member)
        sending = asyncio.create_task(member.send_all())
        member.waiting.put_nowait(json.dumps({"type": "welcome", "people": len(room)}))
        self.publish(space_id, {"type": "people", "count": len(room)}, skip=member.client)
        try:
            await self.listen(member, space_id, space_of)
        finally:
            room.discard(member)
            if not room:
                self.rooms.pop(space_id, None)
            sending.cancel()
            self.publish(space_id, {"type": "people", "count": len(room)})

    async def still_in(self, member, space_id, space_of):
        """Looks again, every so often, whether the token still signs in to this space."""
        if time.monotonic() - member.checked < CHECK_EVERY:
            return True
        member.checked = time.monotonic()
        return await run_in_threadpool(space_of, member.token) == space_id

    async def listen(self, member, space_id, space_of):
        second, count = 0, 0
        while True:
            try:
                got = await asyncio.wait_for(member.socket.receive(), QUIET_SECONDS)
            except asyncio.TimeoutError:
                await member.socket.close(NO_HELLO)
                return
            if got["type"] != "websocket.receive":
                return
            if not await self.still_in(member, space_id, space_of):
                await member.socket.close(BAD_TOKEN)
                return
            text = got.get("text")
            if not text or len(text) > MAX_MESSAGE:
                await member.socket.close(TOO_BIG)
                return
            now = int(time.monotonic())
            if now != second:
                second, count = now, 0
            count += 1
            if count > TOO_FAST:
                await member.socket.close(TOO_MANY)
                return
            if count > FAST:
                continue
            try:
                message = json.loads(text)
            except (ValueError, RecursionError):
                continue
            if not isinstance(message, dict):
                continue
            if message.get("type") == "ping" and not member.waiting.full():
                member.waiting.put_nowait('{"type": "pong"}')
            elif message.get("type") == "pen":
                pen = pen_message(message)
                if pen:
                    self.publish(space_id, pen, skip=member.client)
