import io
import json
import sqlite3
import struct
import tempfile
import threading
import time
import unittest
import uuid
import zipfile
import zlib
from contextlib import closing
from pathlib import Path
from xml.etree import ElementTree

from fastapi.testclient import TestClient

from dharana.app import create_app
from dharana.files import Files, blank_pdf, blank_png, check_public, picture_pdf
from dharana.ink import lines_of
from dharana.preview import read_head
from dharana.store import Invalid, NotFound, Store


def new_id():
    return str(uuid.uuid4())


class StoreTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.store = Store(Path(folder.name) / "test.db")
        self.notebook = new_id()
        self.store.create_notebook(self.notebook, "Plans")

    def add(self, kind="node", parent=None, **fields):
        item = {"id": new_id(), "notebook_id": self.notebook, "parent_id": parent, "kind": kind}
        item.update(fields)
        return self.store.create_item(item)

    def test_steps_show_on_the_parent_and_inside_it(self):
        trip = self.add(x=10, y=10, data={"title": "Trip"})
        self.add(parent=trip["id"], data={"title": "Book tickets", "done": True})
        self.add(parent=trip["id"], data={"title": "Pack"})

        outside = self.store.canvas(self.notebook)
        self.assertEqual([item["id"] for item in outside["items"]], [trip["id"]])
        self.assertEqual(
            [(step["title"], step["done"]) for step in outside["children"][trip["id"]]],
            [("Book tickets", True), ("Pack", False)],
        )

        inside = self.store.canvas(self.notebook, trip["id"])
        self.assertEqual([part["title"] for part in inside["path"]], ["Trip"])
        self.assertEqual([item["data"]["title"] for item in inside["items"]], ["Book tickets", "Pack"])

    def test_steps_without_a_position_stack_downwards(self):
        first = self.add()
        second = self.add()
        self.store.update_item(second["id"], {"h": 200})
        third = self.add()
        self.assertEqual((first["x"], first["y"]), (60, 60))
        self.assertGreater(second["y"], first["y"])
        self.assertGreaterEqual(third["y"], second["y"] + 200)

    def test_deleting_an_item_hides_its_arrow_until_it_is_restored(self):
        a = self.add(x=0, y=0)
        b = self.add(x=300, y=0)
        self.add(kind="edge", x=0, y=0, data={"from": a["id"], "to": b["id"]})

        self.store.update_item(b["id"], {"deleted": True})
        self.assertEqual([item["kind"] for item in self.store.canvas(self.notebook)["items"]], ["node"])

        self.store.update_item(b["id"], {"deleted": False})
        kinds = [item["kind"] for item in self.store.canvas(self.notebook)["items"]]
        self.assertEqual(sorted(kinds), ["edge", "node", "node"])

    def test_data_changes_merge_and_none_removes_a_value(self):
        node = self.add(x=0, y=0, data={"title": "Read", "link": "https://example.com"})
        changed = self.store.update_item(node["id"], {"data": {"done": True, "link": None}})
        self.assertEqual(changed["data"], {"title": "Read", "done": True})
        self.assertEqual((changed["x"], changed["y"]), (0, 0))

    def test_changes_arriving_together_are_both_kept(self):
        node = self.add(x=0, y=0, data={"title": "Read"})
        for round_number in range(25):
            link = f"https://example.com/{round_number}"
            ready = threading.Barrier(2)

            def change(changes):
                ready.wait()
                self.store.update_item(node["id"], changes)

            workers = [
                threading.Thread(target=change, args=({"data": {"link": link}},)),
                threading.Thread(target=change, args=({"h": 100 + round_number},)),
            ]
            for worker in workers:
                worker.start()
            for worker in workers:
                worker.join()

            saved = self.store.canvas(self.notebook)["items"][0]
            self.assertEqual((saved["data"].get("link"), saved["h"]), (link, 100 + round_number))

    def test_opening_a_deleted_node_fails(self):
        node = self.add(x=0, y=0)
        self.store.update_item(node["id"], {"deleted": True})
        with self.assertRaises(NotFound):
            self.store.canvas(self.notebook, node["id"])

    def test_purge_removes_old_deleted_items_and_everything_inside(self):
        old = self.add(x=0, y=0)
        self.add(kind="image", parent=old["id"], x=0, y=0, data={"file": "a" * 32})
        recent = self.add(x=0, y=200)
        kept = self.add(x=0, y=400)
        self.add(kind="edge", x=0, y=0, data={"from": old["id"], "to": kept["id"]})
        self.store.update_item(old["id"], {"deleted": True})
        self.store.update_item(recent["id"], {"deleted": True})
        with closing(sqlite3.connect(self.store.path)) as db, db:
            db.execute("update items set updated_at = ? where id = ?", (time.time() - 7200, old["id"]))

        removed = self.store.purge(3600)

        self.assertEqual(removed, ["a" * 32])
        self.store.update_item(recent["id"], {"deleted": False})
        left = self.store.canvas(self.notebook)["items"]
        self.assertEqual(sorted(item["id"] for item in left), sorted([recent["id"], kept["id"]]))
        with self.assertRaises(NotFound):
            self.store.update_item(old["id"], {"deleted": False})


class FilesTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.files = Files(self.folder)

    def test_upload_keeps_its_own_name_in_its_own_folder(self):
        saved = self.files.save(io.BytesIO(b"hello"), "..\\Report: Final?.PDF")
        self.assertEqual(saved["name"], "Report_ Final_.PDF")
        self.assertEqual(saved["size"], 5)
        path = self.files.path_of(saved["file"])
        self.assertEqual(path, self.folder / saved["file"] / "Report_ Final_.PDF")
        self.assertEqual(path.read_bytes(), b"hello")

    def test_office_lock_file_is_not_mistaken_for_the_file(self):
        saved = self.files.save(io.BytesIO(b"sheet"), "budget.xlsx")
        (self.folder / saved["file"] / "~$budget.xlsx").write_bytes(b"lock")
        self.assertEqual(self.files.path_of(saved["file"]).name, "budget.xlsx")

    def test_upload_over_the_limit_is_not_kept(self):
        with self.assertRaises(Invalid):
            self.files.save(io.BytesIO(b"x" * 10), "big.txt", limit=5)
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_only_generated_names_are_served(self):
        (self.folder.parent / "secret.txt").write_text("no")
        for name in ("..\\secret.txt", "../secret.txt", "secret.txt", "..", "a" * 32):
            with self.assertRaises(NotFound):
                self.files.path_of(name)

    def test_addresses_on_this_computer_are_refused(self):
        for address in ("http://127.0.0.1:8765/", "http://localhost/", "http://192.168.1.1/a.png", "file:///c:/a.png"):
            with self.assertRaises(Invalid):
                check_public(address)


class OpenTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.opened = []
        self.client = TestClient(create_app(folder.name, launch=self.opened.append), base_url="http://127.0.0.1")
        self.notebook = new_id()
        self.client.post("/api/notebooks", json={"id": self.notebook, "name": "Work"})

    def test_a_file_node_opens_the_file_it_holds(self):
        saved = self.client.post("/api/files", files={"file": ("Budget.xlsx", b"sheet")}).json()
        node = {"id": new_id(), "notebook_id": self.notebook, "kind": "node", "data": {"title": "Budget", **saved}}
        self.client.post("/api/items", json=node)

        self.assertEqual(self.client.post("/api/open", json={"item": node["id"]}).status_code, 200)
        self.assertEqual([path.name for path in self.opened], ["Budget.xlsx"])
        self.assertEqual(self.opened[0].read_bytes(), b"sheet")

    def test_only_web_addresses_and_real_files_are_opened(self):
        plain = {"id": new_id(), "notebook_id": self.notebook, "kind": "node", "data": {"title": "No file"}}
        self.client.post("/api/items", json=plain)
        for body in ({"item": plain["id"]}, {"url": "file:///C:/Windows/System32/calc.exe"}, {"url": "calc.exe"}):
            self.assertIn(self.client.post("/api/open", json=body).status_code, (400, 404))
        self.assertEqual(self.opened, [])

        self.client.post("/api/open", json={"url": "https://example.com/a"})
        self.assertEqual(self.opened, ["https://example.com/a"])
    def test_a_new_excel_sheet_is_a_real_workbook(self):
        saved = self.client.post("/api/new-file", json={"kind": "xlsx", "name": "Budget"}).json()
        self.assertEqual(saved["name"], "Budget.xlsx")
        raw = self.client.get(f"/files/{saved['file']}").content
        with zipfile.ZipFile(io.BytesIO(raw)) as book:
            self.assertIsNone(book.testzip())
            for part in ("[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/worksheets/sheet1.xml"):
                ElementTree.fromstring(book.read(part))
        self.assertEqual(self.client.post("/api/new-file", json={"kind": "exe", "name": "x"}).status_code, 400)

    def test_a_text_file_is_read_and_written_in_place(self):
        saved = self.client.post("/api/new-file", json={"kind": "txt", "name": "Ideas.txt"}).json()
        node = {"id": new_id(), "notebook_id": self.notebook, "kind": "node", "data": {"title": "Ideas", **saved}}
        self.client.post("/api/items", json=node)

        self.assertEqual(self.client.get(f"/api/text/{node['id']}").json(), {"text": ""})
        self.client.put(f"/api/text/{node['id']}", json={"text": "first\nsecond \u0915"})
        self.assertEqual(self.client.get(f"/api/text/{node['id']}").json()["text"], "first\r\nsecond \u0915")
        self.client.post("/api/open", json={"item": node["id"]})
        self.assertEqual(self.opened[0].read_bytes(), "first\r\nsecond \u0915".encode())

        sheet = self.client.post("/api/new-file", json={"kind": "xlsx", "name": "Sheet"}).json()
        other = {"id": new_id(), "notebook_id": self.notebook, "kind": "node", "data": {"title": "Sheet", **sheet}}
        self.client.post("/api/items", json=other)
        self.assertEqual(self.client.put(f"/api/text/{other['id']}", json={"text": "x"}).status_code, 400)


class EditorsTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.client = TestClient(create_app(folder.name, launch=lambda *args: None), base_url="http://127.0.0.1")
        self.notebook = new_id()
        self.client.post("/api/notebooks", json={"id": self.notebook, "name": "Work"})

    def file_node(self, kind, name):
        saved = self.client.post("/api/new-file", json={"kind": kind, "name": name}).json()
        node = {"id": new_id(), "notebook_id": self.notebook, "kind": "node", "data": {"title": name, "type": "file", **saved}}
        self.client.post("/api/items", json=node)
        return node["id"], saved

    def test_sheet_cells_keep_numbers_text_and_formulas(self):
        node, saved = self.file_node("xlsx", "Budget")
        self.assertEqual(self.client.get(f"/api/sheet/{node}").json()["rows"], [[""]])

        cells = {"A1": "Item", "B1": "12", "B2": "3.5", "B3": "=SUM(B1:B2)", "C1": "1,200"}
        self.assertEqual(self.client.put(f"/api/sheet/{node}", json={"sheet": "Sheet1", "cells": cells}).status_code, 200)
        read = self.client.get(f"/api/sheet/{node}").json()
        self.assertEqual(read["rows"], [["Item", 12, 1200], ["", 3.5, ""], ["", "=SUM(B1:B2)", ""]])
        self.assertEqual(read["sheets"], ["Sheet1"])

        self.client.put(f"/api/sheet/{node}", json={"sheet": "Sheet1", "cells": {"A1": ""}})
        self.assertEqual(self.client.get(f"/api/sheet/{node}").json()["rows"][0][0], "")
        for body in ({"sheet": "Nope", "cells": {"A1": "x"}}, {"sheet": "Sheet1", "cells": {"../A1": "x"}}):
            self.assertEqual(self.client.put(f"/api/sheet/{node}", json=body).status_code, 400)

    def test_first_edit_keeps_a_copy_of_the_original(self):
        node, saved = self.file_node("xlsx", "Budget")
        home = self.folder / "files" / saved["file"]
        before = (home / "Budget.xlsx").read_bytes()
        self.client.put(f"/api/sheet/{node}", json={"sheet": "Sheet1", "cells": {"A1": "changed"}})
        self.client.put(f"/api/sheet/{node}", json={"sheet": "Sheet1", "cells": {"A1": "again"}})
        self.assertEqual((home / "original" / "Budget.xlsx").read_bytes(), before)
        self.assertEqual(self.client.get(f"/api/sheet/{node}").json()["rows"][0][0], "again")

    def test_a_new_drawing_is_a_white_picture_and_only_pictures_replace_it(self):
        node, saved = self.file_node("png", "Sketch")
        raw = self.client.get(f"/files/{saved['file']}").content
        self.assertEqual(raw[:8], b"\x89PNG\r\n\x1a\n")
        self.assertEqual(struct.unpack(">II", raw[16:24]), (1280, 800))
        pixels = zlib.decompress(raw[raw.index(b"IDAT") + 4:raw.index(b"IEND") - 8])
        self.assertEqual(set(pixels[1:3841]), {255})

        drawn = raw[:-12] + b"more" + raw[-12:]
        self.assertEqual(self.client.put(f"/api/paint/{node}", files={"file": ("a.png", drawn)}).status_code, 200)
        self.assertEqual(self.client.get(f"/files/{saved['file']}").content, drawn)
        self.assertEqual(self.client.put(f"/api/paint/{node}", files={"file": ("a.png", b"<html>")}).status_code, 400)
        sheet, _ = self.file_node("xlsx", "Budget")
        self.assertEqual(self.client.put(f"/api/paint/{sheet}", files={"file": ("a.png", drawn)}).status_code, 400)

    def picture(self, mark, width=40, height=30):
        """A small PNG. The mark makes one picture differ from another of the same size."""
        raw = blank_png(width, height)
        return raw[:-12] + mark + raw[-12:]

    def save_layers(self, node, flat, facts, pictures, **more):
        parts = [("file", ("drawing.png", flat))] + [("layers", ("layer.png", layer)) for layer in pictures]
        return self.client.put(f"/api/paint/{node}/layers", files=parts, data={"info": json.dumps(facts)}, **more)

    def two_layers(self):
        paper = {"name": "Background", "visible": True, "opacity": 1.0, "paper": True}
        ink = {"name": "Ink", "visible": False, "opacity": 0.5, "paper": False}
        return {"active": 1, "layers": [paper, ink]}

    def test_layers_are_saved_beside_the_flat_picture_and_read_back(self):
        node, saved = self.file_node("png", "Sketch")
        none = {"active": 0, "layers": []}
        self.assertEqual(self.client.get(f"/api/paint/{node}/layers").json(), none)

        flat, paper, ink = self.picture(b"flat"), self.picture(b"paper"), self.picture(b"ink")
        self.assertEqual(self.save_layers(node, flat, self.two_layers(), [paper, ink]).status_code, 200)
        self.assertEqual(self.client.get(f"/files/{saved['file']}").content, flat)
        self.assertEqual(self.client.get(f"/api/paint/{node}/layers").json(), self.two_layers())
        self.assertEqual(self.client.get(f"/api/paint/{node}/layers/0").content, paper)
        self.assertEqual(self.client.get(f"/api/paint/{node}/layers/1").content, ink)
        self.assertEqual(self.client.get(f"/api/paint/{node}/layers/2").status_code, 404)

        again = {"active": 0, "layers": [{"name": "Only", "visible": True, "opacity": 1.0, "paper": False}]}
        self.assertEqual(self.save_layers(node, flat, again, [ink]).status_code, 200)
        self.assertEqual(self.client.get(f"/api/paint/{node}/layers").json(), again)
        self.assertEqual(self.client.get(f"/api/paint/{node}/layers/1").status_code, 404)

    def test_layers_are_dropped_once_another_program_changed_the_picture(self):
        node, saved = self.file_node("png", "Sketch")
        home = self.folder / "files" / saved["file"]
        flat = self.picture(b"flat")
        self.save_layers(node, flat, self.two_layers(), [flat, flat])
        self.assertTrue((home / ".layers.zip").exists())

        (home / "Sketch.png").write_bytes(self.picture(b"edited elsewhere"))
        self.assertEqual(self.client.get(f"/api/paint/{node}/layers").json(), {"active": 0, "layers": []})
        self.assertFalse((home / ".layers.zip").exists())
        self.assertEqual(self.client.get(f"/api/paint/{node}/layers/0").status_code, 404)
        self.assertEqual(self.client.get(f"/files/{saved['file']}").content, self.picture(b"edited elsewhere"))

    def test_layers_that_do_not_fit_the_picture_are_refused(self):
        node, saved = self.file_node("png", "Sketch")
        flat = self.picture(b"flat")
        good = self.two_layers()
        self.save_layers(node, flat, good, [flat, flat])

        def changed(**fields):
            return {"active": 1, "layers": [good["layers"][0], {**good["layers"][1], **fields}]}

        many = {"active": 0, "layers": [good["layers"][0]] * 21}
        refused = [
            (flat, many, [flat] * 21),
            (flat, good, [flat]),
            (flat, good, [flat, self.picture(b"", 41, 30)]),
            (flat, good, [flat, b"<html>"]),
            (b"<html>", good, [flat, flat]),
            (flat, changed(opacity=1.5), [flat, flat]),
            (flat, changed(name=" "), [flat, flat]),
            (flat, {**good, "active": 2}, [flat, flat]),
            (flat, {"layers": "none"}, [flat, flat]),
        ]
        for picture, facts, pictures in refused:
            self.assertEqual(self.save_layers(node, picture, facts, pictures).status_code, 400)
        self.assertEqual(self.client.get(f"/api/paint/{node}/layers").json(), good)
        self.assertEqual(self.client.get(f"/files/{saved['file']}").content, flat)

        sheet, _ = self.file_node("xlsx", "Budget")
        self.assertEqual(self.save_layers(sheet, flat, good, [flat, flat]).status_code, 400)
        self.assertEqual(self.save_layers(new_id(), flat, good, [flat, flat]).status_code, 404)
        elsewhere = {"Origin": "http://example.com"}
        self.assertEqual(self.save_layers(node, flat, good, [flat, flat], headers=elsewhere).status_code, 403)

    def test_a_file_node_opens_the_editor_for_its_kind_of_file(self):
        kinds = {}
        for kind, name in (("txt", "Notes"), ("xlsx", "Budget"), ("png", "Sketch"), ("pdf", "Form")):
            node, _ = self.file_node(kind, name)
            kinds[kind] = self.client.get(f"/api/notebooks/{self.notebook}/canvas", params={"parent": node}).json()["board"]
        self.assertEqual(kinds, {"txt": "text", "xlsx": "sheet", "png": "paint", "pdf": "file"})

    def test_exports_go_to_downloads_without_replacing_anything(self):
        downloads = self.folder / "Downloads"
        client = TestClient(
            create_app(self.folder / "data", launch=lambda *args: shown.append(args), downloads=downloads),
            base_url="http://127.0.0.1",
        )
        shown = []
        for body in (b"first", b"second"):
            client.post("/api/export", files={"file": ("x", body)}, data={"name": "Sunset.png"})
        self.assertEqual((downloads / "Sunset.png").read_bytes(), b"first")
        self.assertEqual((downloads / "Sunset (2).png").read_bytes(), b"second")
        self.assertEqual(shown[-1], (downloads / "Sunset (2).png", "show"))
        bad = client.post("/api/export", files={"file": ("x", b"MZ")}, data={"name": "..\\run.exe"})
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(len(list(downloads.iterdir())), 2)

    def test_only_files_nothing_uses_are_discarded(self):
        node, used = self.file_node("png", "Kept")
        spare = self.client.post("/api/new-file", json={"kind": "png", "name": "Spare"}).json()
        for stored in (used["file"], spare["file"]):
            self.client.post("/api/discard", json={"file": stored})
        self.assertEqual(self.client.get(f"/files/{used['file']}").status_code, 200)
        self.assertEqual(self.client.get(f"/files/{spare['file']}").status_code, 404)

    def test_saved_colours_and_named_palettes(self):
        self.client.post("/api/colors", json={"id": new_id(), "hex": "#3B5BDB", "source": "extension"})
        self.client.post("/api/colors", json={"id": new_id(), "hex": "#3b5bdb"})
        palette = new_id()
        self.client.put(f"/api/palettes/{palette}", json={"name": " Sunset ", "colors": ["#ff7a00", "#B3261E"]})
        got = self.client.put(f"/api/palettes/{palette}", json={"name": "Sunset", "colors": ["#ff7a00"]}).json()
        self.assertEqual([(c["hex"], c["source"]) for c in got["saved"]], [("#3b5bdb", "extension")])
        self.assertEqual(got["palettes"], [{"id": palette, "name": "Sunset", "colors": ["#ff7a00"]}])

        self.assertEqual(self.client.post("/api/colors", json={"id": new_id(), "hex": "red"}).status_code, 400)
        self.client.delete(f"/api/colors/{got['saved'][0]['id']}")
        self.assertEqual(self.client.delete(f"/api/palettes/{palette}").json(), {"saved": [], "palettes": []})


def check_pdf(test, data):
    """Checks that every entry in the PDF's table points at the object it names."""
    test.assertTrue(data.startswith(b"%PDF-1.4"))
    test.assertTrue(data.rstrip().endswith(b"%%EOF"))
    table = int(data.rsplit(b"startxref", 1)[1].split()[0])
    test.assertTrue(data[table:].startswith(b"xref"))
    rows = data[table:].split(b"\n")[3:]
    count = int(data[table:].split(b"\n")[1].split()[1]) - 1
    for number in range(1, count + 1):
        offset = int(rows[number - 1].split()[0])
        test.assertTrue(data[offset:].startswith(b"%d 0 obj" % number))
    return count


class MadeFilesTest(unittest.TestCase):
    def test_blank_pdf_is_well_formed(self):
        self.assertEqual(check_pdf(self, blank_pdf()), 3)

    def test_page_picture_becomes_a_pdf_of_the_same_shape(self):
        header = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00" + bytes(9)
        frame = b"\xff\xc0\x00\x11\x08" + (300).to_bytes(2, "big") + (800).to_bytes(2, "big") + bytes(10)
        jpeg = header + frame + b"picture data \xff\xd9"
        pdf = picture_pdf(jpeg, 2)
        self.assertEqual(check_pdf(self, pdf), 5)
        self.assertIn(b"/MediaBox [0 0 300.00 112.50]", pdf)
        self.assertIn(b"/Width 800 /Height 300", pdf)
        self.assertIn(jpeg, pdf)
        with self.assertRaises(Invalid):
            picture_pdf(b"not a picture", 2)

    def test_handwritten_words_are_put_back_into_lines(self):
        words = [("LET", 9, 109, 62), ("there", 150, 115, 50), ("HI", 9, 9, 62), ("be", 320, 104, 60)]
        self.assertEqual(lines_of(words), "HI\nLET there be")

    def test_a_page_says_whether_it_is_a_video(self):
        page = """<html><head><title>Fallback</title>
            <meta property="og:title" content="Lake  walk">
            <meta property="og:type" content="video.other">
            <meta property="og:image" content="/covers/lake.jpg"></head></html>"""
        self.assertEqual(
            read_head(page, "https://videos.example/watch/7"),
            {"title": "Lake walk", "image": "https://videos.example/covers/lake.jpg", "video": True},
        )
        plain = read_head("<title>Just an article</title>", "https://example.com/a")
        self.assertEqual(plain, {"title": "Just an article", "image": None, "video": False})


if __name__ == "__main__":
    unittest.main()
