import json
import re
import sqlite3
import time
from contextlib import contextmanager

KINDS = {"node", "image", "video", "link", "text", "stroke", "edge"}
ID_PATTERN = re.compile(r"[A-Za-z0-9-]{8,64}")
ITEM_COLUMNS = "id, notebook_id, parent_id, kind, x, y, w, h, data"
DEFAULT_HEIGHT = 90
MARGIN = 60
GAP = 24

SCHEMA = """
create table if not exists notebooks (
    id text primary key,
    name text not null,
    created_at real not null,
    updated_at real not null
);
create table if not exists items (
    id text primary key,
    notebook_id text not null,
    parent_id text,
    kind text not null,
    x real not null default 0,
    y real not null default 0,
    w real not null default 0,
    h real not null default 0,
    data text not null default '{}',
    deleted integer not null default 0,
    created_at real not null,
    updated_at real not null
);
create index if not exists items_canvas on items (notebook_id, parent_id);
create table if not exists colors (
    id text primary key,
    hex text not null,
    source text not null default '',
    created_at real not null
);
create table if not exists palettes (
    id text primary key,
    name text not null,
    colors text not null default '[]',
    created_at real not null
);
"""

HEX = re.compile(r"#[0-9a-f]{6}")
SOURCE = re.compile(r"[A-Za-z0-9 ._:\[\]-]{0,100}")
PAGES = {".txt": "text", ".xlsx": "sheet", ".png": "paint", ".pdf": "pdf"}


class NotFound(Exception):
    pass


class Invalid(Exception):
    pass


def check_id(value):
    if not isinstance(value, str) or not ID_PATTERN.fullmatch(value):
        raise Invalid("That id is not valid")


def clean_name(name):
    name = " ".join(str(name).split())
    if not name:
        raise Invalid("A name is needed")
    return name[:120]


def clean_hex(value):
    value = str(value).strip().lower()
    if not HEX.fullmatch(value):
        raise Invalid("A colour is written like #3b5bdb")
    return value


def clean_source(value):
    """Where a colour was picked: a web site's name, kept to plain characters because it is shown on screen."""
    value = str(value).strip()
    if not SOURCE.fullmatch(value):
        raise Invalid("Where a colour came from is a short plain name, such as example.com")
    return value


def page_kind(data):
    """What opens for a node: a board of some type, or an editor chosen by the kind of file it holds."""
    kind = data.get("type", "plan")
    if kind not in ("file", "text"):
        return kind
    name = str(data.get("name", "")).lower()
    return next((page for ending, page in PAGES.items() if name.endswith(ending)), "file")


def as_item(row):
    item = dict(row)
    item["data"] = json.loads(item["data"])
    return item


def stored_files(rows):
    names = []
    for row in rows:
        name = json.loads(row["data"]).get("file")
        if name:
            names.append(name)
    return names


class Store:
    def __init__(self, path):
        self.path = str(path)
        with self._db() as db:
            db.executescript(SCHEMA)

    @contextmanager
    def _db(self):
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    @contextmanager
    def _write(self):
        with self._db() as db:
            db.execute("begin immediate")
            yield db

    def notebooks(self):
        with self._db() as db:
            rows = db.execute("select id, name from notebooks order by created_at").fetchall()
        return [dict(row) for row in rows]

    def create_notebook(self, notebook_id, name):
        check_id(notebook_id)
        name = clean_name(name)
        now = time.time()
        with self._db() as db:
            try:
                db.execute("insert into notebooks values (?, ?, ?, ?)", (notebook_id, name, now, now))
            except sqlite3.IntegrityError:
                raise Invalid("That notebook already exists")
        return {"id": notebook_id, "name": name}

    def rename_notebook(self, notebook_id, name):
        name = clean_name(name)
        with self._db() as db:
            done = db.execute(
                "update notebooks set name = ?, updated_at = ? where id = ?",
                (name, time.time(), notebook_id),
            )
            if done.rowcount == 0:
                raise NotFound("Notebook not found")
        return {"id": notebook_id, "name": name}

    def delete_notebook(self, notebook_id):
        with self._write() as db:
            rows = db.execute("select data from items where notebook_id = ?", (notebook_id,)).fetchall()
            db.execute("delete from items where notebook_id = ?", (notebook_id,))
            done = db.execute("delete from notebooks where id = ?", (notebook_id,))
            if done.rowcount == 0:
                raise NotFound("Notebook not found")
        return stored_files(rows)

    def canvas(self, notebook_id, parent_id=None):
        with self._db() as db:
            notebook = db.execute("select id, name from notebooks where id = ?", (notebook_id,)).fetchone()
            if notebook is None:
                raise NotFound("Notebook not found")
            path = self._path(db, notebook_id, parent_id)
            rows = db.execute(
                f"select {ITEM_COLUMNS} from items"
                " where notebook_id = ? and parent_id is ? and deleted = 0 order by created_at",
                (notebook_id, parent_id),
            ).fetchall()
            items = [as_item(row) for row in rows]
            shown = {item["id"] for item in items if item["kind"] != "edge"}
            items = [
                item
                for item in items
                if item["kind"] != "edge"
                or (item["data"].get("from") in shown and item["data"].get("to") in shown)
            ]
            children = self._children(db, [item["id"] for item in items if item["kind"] == "node"])
            node = {}
            if parent_id is not None:
                node = json.loads(db.execute("select data from items where id = ?", (parent_id,)).fetchone()["data"])
        board = path[-1]["type"] if path else "plan"
        return {
            "notebook": dict(notebook),
            "path": path,
            "board": board,
            "node": node,
            "items": items,
            "children": children,
        }

    def file_of(self, item_id):
        with self._db() as db:
            row = db.execute("select data from items where id = ? and deleted = 0", (item_id,)).fetchone()
        stored = json.loads(row["data"]).get("file") if row else None
        if not stored:
            raise NotFound("There is no file here")
        return stored

    def uses_file(self, stored):
        with self._db() as db:
            found = db.execute("select 1 from items where instr(data, ?) > 0 limit 1", (f'"{stored}"',)).fetchone()
        return found is not None

    def _path(self, db, notebook_id, node_id):
        path = []
        while node_id is not None:
            row = db.execute(
                "select id, parent_id, data from items"
                " where id = ? and notebook_id = ? and kind = 'node' and deleted = 0",
                (node_id, notebook_id),
            ).fetchone()
            if row is None:
                raise NotFound("Node not found")
            data = json.loads(row["data"])
            path.append({"id": row["id"], "title": data.get("title", ""), "type": page_kind(data)})
            node_id = row["parent_id"]
        path.reverse()
        return path

    def _children(self, db, node_ids):
        children = {}
        if not node_ids:
            return children
        marks = ",".join("?" * len(node_ids))
        rows = db.execute(
            f"select id, parent_id, data from items where parent_id in ({marks})"
            " and kind = 'node' and deleted = 0 order by created_at",
            node_ids,
        ).fetchall()
        for row in rows:
            data = json.loads(row["data"])
            children.setdefault(row["parent_id"], []).append(
                {
                    "id": row["id"],
                    "title": data.get("title", ""),
                    "done": bool(data.get("done")),
                    "type": page_kind(data),
                    "name": data.get("name", ""),
                }
            )
        return children

    def colors(self):
        with self._db() as db:
            saved = db.execute("select id, hex, source from colors order by created_at").fetchall()
            palettes = db.execute("select id, name, colors from palettes order by created_at").fetchall()
        return {
            "saved": [dict(row) for row in saved],
            "palettes": [{"id": row["id"], "name": row["name"], "colors": json.loads(row["colors"])} for row in palettes],
        }

    def save_color(self, color_id, value, source=""):
        check_id(color_id)
        value = clean_hex(value)
        source = clean_source(source)
        with self._write() as db:
            if db.execute("select 1 from colors where hex = ?", (value,)).fetchone() is None:
                db.execute(
                    "insert into colors values (?, ?, ?, ?)", (color_id, value, source, time.time())
                )

    def delete_color(self, color_id):
        with self._write() as db:
            db.execute("delete from colors where id = ?", (color_id,))

    def save_palette(self, palette_id, name, colors):
        check_id(palette_id)
        name = clean_name(name)
        colors = json.dumps([clean_hex(value) for value in colors][:64])
        with self._write() as db:
            done = db.execute("update palettes set name = ?, colors = ? where id = ?", (name, colors, palette_id))
            if done.rowcount == 0:
                db.execute("insert into palettes values (?, ?, ?, ?)", (palette_id, name, colors, time.time()))

    def delete_palette(self, palette_id):
        with self._write() as db:
            db.execute("delete from palettes where id = ?", (palette_id,))

    def create_item(self, item):
        check_id(item["id"])
        if item["kind"] not in KINDS:
            raise Invalid("Unknown kind of item")
        notebook_id = item["notebook_id"]
        parent_id = item.get("parent_id")
        now = time.time()
        with self._write() as db:
            if db.execute("select 1 from notebooks where id = ?", (notebook_id,)).fetchone() is None:
                raise NotFound("Notebook not found")
            if parent_id is not None:
                parent = db.execute(
                    "select 1 from items where id = ? and notebook_id = ? and kind = 'node'",
                    (parent_id, notebook_id),
                ).fetchone()
                if parent is None:
                    raise NotFound("Parent node not found")
            x, y = item.get("x"), item.get("y")
            if x is None or y is None:
                x, y = self._free_spot(db, notebook_id, parent_id)
            try:
                db.execute(
                    "insert into items (id, notebook_id, parent_id, kind, x, y, w, h, data, created_at, updated_at)"
                    " values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        item["id"],
                        notebook_id,
                        parent_id,
                        item["kind"],
                        x,
                        y,
                        item.get("w") or 0,
                        item.get("h") or 0,
                        json.dumps(item.get("data") or {}),
                        now,
                        now,
                    ),
                )
            except sqlite3.IntegrityError:
                raise Invalid("That item already exists")
            row = db.execute(f"select {ITEM_COLUMNS} from items where id = ?", (item["id"],)).fetchone()
        return as_item(row)

    def _free_spot(self, db, notebook_id, parent_id):
        bottom = db.execute(
            "select max(y + case when h > 0 then h else ? end) from items"
            " where notebook_id = ? and parent_id is ? and deleted = 0 and kind not in ('edge', 'stroke')",
            (DEFAULT_HEIGHT, notebook_id, parent_id),
        ).fetchone()[0]
        if bottom is None:
            return MARGIN, MARGIN
        return MARGIN, bottom + GAP

    def update_item(self, item_id, changes):
        with self._write() as db:
            row = db.execute(f"select {ITEM_COLUMNS}, deleted from items where id = ?", (item_id,)).fetchone()
            if row is None:
                raise NotFound("Item not found")
            data = json.loads(row["data"])
            for key, value in (changes.get("data") or {}).items():
                if value is None:
                    data.pop(key, None)
                else:
                    data[key] = value
            box = [row[key] if changes.get(key) is None else changes[key] for key in ("x", "y", "w", "h")]
            deleted = row["deleted"] if changes.get("deleted") is None else int(changes["deleted"])
            db.execute(
                "update items set x = ?, y = ?, w = ?, h = ?, data = ?, deleted = ?, updated_at = ? where id = ?",
                (*box, json.dumps(data), deleted, time.time(), item_id),
            )
            row = db.execute(f"select {ITEM_COLUMNS} from items where id = ?", (item_id,)).fetchone()
        return as_item(row)

    def purge(self, max_age):
        cutoff = time.time() - max_age
        with self._write() as db:
            rows = db.execute(
                """
                with recursive gone(id) as (
                    select id from items where deleted = 1 and updated_at < ?
                    union
                    select items.id from items join gone on items.parent_id = gone.id
                )
                select items.id, items.data from items join gone on items.id = gone.id
                """,
                (cutoff,),
            ).fetchall()
            if not rows:
                return []
            ids = {row["id"] for row in rows}
            for edge in db.execute("select id, data from items where kind = 'edge'").fetchall():
                ends = json.loads(edge["data"])
                if ends.get("from") in ids or ends.get("to") in ids:
                    ids.add(edge["id"])
            db.executemany("delete from items where id = ?", [(item_id,) for item_id in ids])
        return stored_files(rows)
