import io
import sys
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, Form, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ValidationError
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .files import MAX_IMAGE, MAX_LAYERS, Files, export_file, launch, picture_pdf, safe_name
from .ink import read_handwriting
from .preview import preview
from .sheets import read_sheet, write_cells
from .store import Invalid, NotFound, Store

KEEP_DELETED = 30 * 24 * 60 * 60
# The one address the browser extension may send to, and how much it may send and fill.
PICKED = "/api/colors/picked"
MAX_PICKED_BYTES = 300
MAX_SAVED = 1000


def static_folder():
    bundled = getattr(sys, "_MEIPASS", None)
    if bundled:
        return Path(bundled) / "static"
    return Path(__file__).resolve().parent.parent / "static"


def is_picked_color(request, origin):
    """True for the only thing a browser extension may do: add one saved colour with a small request."""
    if urlsplit(origin).scheme != "chrome-extension":
        return False
    if request.method != "POST" or request.url.path != PICKED:
        return False
    size = request.headers.get("content-length", "")
    return size.isdecimal() and int(size) <= MAX_PICKED_BYTES


class NotebookIn(BaseModel):
    id: str
    name: str


class NameIn(BaseModel):
    name: str


class ItemIn(BaseModel):
    id: str
    notebook_id: str
    parent_id: str | None = None
    kind: str
    x: float | None = None
    y: float | None = None
    w: float = 0
    h: float = 0
    data: dict = {}


class ItemPatch(BaseModel):
    x: float | None = None
    y: float | None = None
    w: float | None = None
    h: float | None = None
    data: dict | None = None
    deleted: bool | None = None


class UrlIn(BaseModel):
    url: str


class OpenIn(BaseModel):
    item: str | None = None
    url: str | None = None
    program: str | None = None


class NewFileIn(BaseModel):
    kind: str
    name: str


class TextIn(BaseModel):
    text: str


class StrokesIn(BaseModel):
    strokes: list[list[float]]


class CellsIn(BaseModel):
    sheet: str
    cells: dict[str, str]


class ColorIn(BaseModel):
    id: str
    hex: str
    source: str = ""


class PaletteIn(BaseModel):
    name: str
    colors: list[str]


class DiscardIn(BaseModel):
    file: str


class WifiIn(BaseModel):
    on: bool


class LayerIn(BaseModel):
    name: str
    visible: bool = True
    opacity: float = 1
    paper: bool = False


class LayersIn(BaseModel):
    active: int = 0
    layers: list[LayerIn]


def create_app(data_dir, launch=launch, downloads=None, shared=None, wifi=None):
    # shared is given by dharana/server.py when this app serves one shared space instead of the desktop's nodes.
    # wifi is given by main.py: the switch for sharing on the same Wi-Fi (dharana/wifi.py). Without it there is none.
    data_dir = Path(data_dir)
    data_dir.mkdir(parents=True, exist_ok=True)
    downloads = Path(downloads) if downloads else Path.home() / "Downloads"
    static = static_folder()
    store = shared.store if shared else Store(data_dir / "dharana.db")
    files = shared.files if shared else Files(data_dir / "files")
    files.remove(store.purge(KEEP_DELETED))

    app = FastAPI(title="Dharana")
    if not shared:
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])

    @app.middleware("http")
    async def guard(request, call_next):
        origin = request.headers.get("origin")
        if not shared and request.method not in ("GET", "HEAD") and origin:
            if urlsplit(origin).netloc != request.headers.get("host") and not is_picked_color(request, origin):
                return JSONResponse({"detail": "Requests from other sites are not allowed"}, status_code=403)
        response = await call_next(request)
        if request.url.path == "/" or request.url.path.startswith("/static/"):
            response.headers["Cache-Control"] = "no-cache"
        return response

    @app.exception_handler(NotFound)
    async def not_found(request, error):
        return JSONResponse({"detail": str(error)}, status_code=404)

    @app.exception_handler(Invalid)
    async def invalid(request, error):
        return JSONResponse({"detail": str(error)}, status_code=400)

    @app.get("/")
    def index():
        return FileResponse(static / "index.html")

    @app.get("/api/config")
    def config():
        return {"mode": "desktop"}

    @app.get("/api/wifi")
    def wifi_state():
        return wifi.state() if wifi else {"available": False}

    @app.post("/api/wifi")
    def wifi_switch(body: WifiIn):
        if not wifi:
            raise Invalid("Sharing on this Wi-Fi is not part of this copy of Dharana")
        try:
            wifi.switch(body.on)
        except OSError:
            raise Invalid("Sharing could not be started: the ports it uses are taken by another program")
        return wifi.state()

    @app.get("/api/notebooks")
    def list_notebooks():
        return store.notebooks()

    @app.post("/api/notebooks")
    def create_notebook(body: NotebookIn):
        return store.create_notebook(body.id, body.name)

    @app.patch("/api/notebooks/{notebook_id}")
    def rename_notebook(notebook_id: str, body: NameIn):
        return store.rename_notebook(notebook_id, body.name)

    @app.delete("/api/notebooks/{notebook_id}")
    def delete_notebook(notebook_id: str):
        files.remove(store.delete_notebook(notebook_id))
        return {"ok": True}

    @app.get("/api/notebooks/{notebook_id}/canvas")
    def canvas(notebook_id: str, parent: str | None = None):
        return store.canvas(notebook_id, parent or None)

    @app.post("/api/items")
    def create_item(body: ItemIn):
        return store.create_item(body.model_dump())

    @app.patch("/api/items/{item_id}")
    def update_item(item_id: str, body: ItemPatch):
        return store.update_item(item_id, body.model_dump(exclude_unset=True))

    @app.post("/api/files")
    def upload(file: UploadFile):
        return files.save(file.file, file.filename)

    @app.post("/api/fetch-image")
    def fetch_image(body: UrlIn):
        return files.fetch_image(body.url)

    @app.post("/api/open")
    def open_outside(body: OpenIn):
        if body.item:
            path = files.path_of(store.file_of(body.item))
            if body.program == "notepad" and path.suffix.lower() == ".txt":
                launch(path, "notepad")
            else:
                launch(path)
        elif body.url and urlsplit(body.url).scheme in ("http", "https"):
            launch(body.url)
        else:
            raise Invalid("That cannot be opened")
        return {"ok": True}

    @app.post("/api/new-file")
    def new_file(body: NewFileIn):
        return files.create(body.kind, body.name)

    @app.post("/api/pdf")
    def make_pdf(file: UploadFile, name: str = Form(), scale: float = Form(1)):
        jpeg = file.file.read(MAX_IMAGE + 1)
        if len(jpeg) > MAX_IMAGE or not 0.1 <= scale <= 8:
            raise Invalid("That page is too large to save as a PDF")
        return files.save(io.BytesIO(picture_pdf(jpeg, scale)), f"{safe_name(name)}.pdf")

    @app.get("/api/text/{item_id}")
    def read_text(item_id: str):
        return {"text": files.read_text(store.file_of(item_id))}

    @app.put("/api/text/{item_id}")
    def write_text(item_id: str, body: TextIn):
        size = files.write_text(store.file_of(item_id), body.text)
        store.update_item(item_id, {"data": {"size": size}})
        return {"size": size}

    @app.post("/api/export")
    def export(file: UploadFile, name: str = Form()):
        data = file.file.read(MAX_IMAGE + 1)
        if len(data) > MAX_IMAGE:
            raise Invalid("That is too large to export")
        saved = export_file(downloads, name, data)
        launch(saved, "show")
        return {"name": saved.name, "folder": str(saved.parent)}

    @app.post("/api/discard")
    def discard(body: DiscardIn):
        # Only files that nothing on a board points to are removed.
        if not store.uses_file(body.file):
            files.remove([body.file])
        return {"ok": True}

    @app.get("/api/sheet/{item_id}")
    def get_sheet(item_id: str, sheet: str | None = None):
        return read_sheet(files.path_of(store.file_of(item_id)), sheet)

    @app.put("/api/sheet/{item_id}")
    def put_sheet(item_id: str, body: CellsIn):
        path = files.editable(store.file_of(item_id), ".xlsx")
        write_cells(path, body.sheet, body.cells)
        store.update_item(item_id, {"data": {"size": path.stat().st_size}})
        return {"ok": True}

    @app.put("/api/paint/{item_id}")
    def put_paint(item_id: str, file: UploadFile):
        picture = file.file.read(MAX_IMAGE + 1)
        if len(picture) > MAX_IMAGE or not picture.startswith(b"\x89PNG\r\n\x1a\n"):
            raise Invalid("That picture could not be saved")
        path = files.editable(store.file_of(item_id), ".png")
        path.write_bytes(picture)
        store.update_item(item_id, {"data": {"size": len(picture)}})
        return {"ok": True}

    @app.get("/api/paint/{item_id}/layers")
    def get_layers(item_id: str):
        return files.layers(store.file_of(item_id)) or {"active": 0, "layers": []}

    @app.get("/api/paint/{item_id}/layers/{number}")
    def get_layer(item_id: str, number: int):
        picture = files.layer_picture(store.file_of(item_id), number)
        headers = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
        return Response(picture, media_type="image/png", headers=headers)

    @app.put("/api/paint/{item_id}/layers")
    def put_layers(item_id: str, file: UploadFile, layers: list[UploadFile], info: str = Form()):
        try:
            facts = LayersIn.model_validate_json(info).model_dump()
        except ValidationError:
            raise Invalid("The layers could not be read")
        picture = file.file.read(MAX_IMAGE + 1)
        pictures = [layer.file.read(MAX_IMAGE + 1) for layer in layers[:MAX_LAYERS + 1]]
        if max(len(data) for data in [picture, *pictures]) > MAX_IMAGE:
            raise Invalid("That picture is too large to save")
        files.save_drawing(store.file_of(item_id), picture, facts, pictures)
        store.update_item(item_id, {"data": {"size": len(picture)}})
        return {"ok": True}

    @app.get("/api/colors")
    def get_colors():
        return store.colors()

    @app.post("/api/colors")
    def save_color(body: ColorIn):
        store.save_color(body.id, body.hex, body.source)
        return store.colors()

    @app.get("/api/hello")
    def hello():
        # The browser extension asks this to tell Dharana from another program on the same port.
        return {"app": "dharana"}

    @app.post(PICKED)
    def save_picked_color(body: ColorIn):
        if len(store.colors()["saved"]) >= MAX_SAVED:
            raise Invalid("There are too many saved colours. Remove some in Dharana, then pick again.")
        store.save_color(body.id, body.hex, body.source)
        # The answer goes to an extension, so it says nothing about what is saved.
        return {"ok": True}

    @app.delete("/api/colors/{color_id}")
    def delete_color(color_id: str):
        store.delete_color(color_id)
        return store.colors()

    @app.put("/api/palettes/{palette_id}")
    def save_palette(palette_id: str, body: PaletteIn):
        store.save_palette(palette_id, body.name, body.colors)
        return store.colors()

    @app.delete("/api/palettes/{palette_id}")
    def delete_palette(palette_id: str):
        store.delete_palette(palette_id)
        return store.colors()

    @app.post("/api/recognize")
    def recognize(body: StrokesIn):
        if len(body.strokes) > 400 or any(len(stroke) > 20000 for stroke in body.strokes):
            raise Invalid("That is too much handwriting to read at once")
        return {"text": read_handwriting(body.strokes)}

    @app.get("/api/preview")
    def page_preview(url: str):
        return preview(url)

    @app.get("/files/{stored}")
    def get_file(stored: str):
        return files.response(stored)

    app.mount("/static", StaticFiles(directory=static), name="static")
    return app
