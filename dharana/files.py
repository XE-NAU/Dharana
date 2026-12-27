import hashlib
import http.client
import io
import ipaddress
import json
import math
import mimetypes
import os
import re
import shutil
import socket
import ssl
import struct
import subprocess
import sys
import threading
import time
import urllib.request
import uuid
import webbrowser
import zipfile
import zlib
from pathlib import Path
from urllib.parse import unquote, urlsplit

from fastapi.responses import FileResponse

from .store import Invalid, NotFound

MAX_UPLOAD = 500 * 1024 * 1024
MAX_IMAGE = 30 * 1024 * 1024
MAX_TEXT = 2 * 1024 * 1024
CHUNK = 1024 * 1024
FETCH_SECONDS = 30
# When the fetch from the web now running in this thread has to be over.
fetching = threading.local()
STORED_NAME = re.compile(r"[0-9a-f]{32}")
PNG_START = b"\x89PNG\r\n\x1a\n"
MAX_LAYERS = 20
MAX_LAYER_BYTES = 8 * MAX_IMAGE
MAX_LAYER_NAME = 60
# The layers of a drawing are kept in this file beside its PNG. The dot keeps it from being taken for the picture.
LAYERS = ".layers.zip"
UNSAFE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
RESERVED = {"con", "prn", "aux", "nul"} | {f"{port}{n}" for port in ("com", "lpt") for n in range(1, 10)}

INLINE = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".avif": "image/avif",
    ".ico": "image/x-icon",
    ".svg": "image/svg+xml",
}

IMAGE_TYPES = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/bmp": ".bmp",
    "image/avif": ".avif",
    "image/x-icon": ".ico",
    "image/vnd.microsoft.icon": ".ico",
    "image/svg+xml": ".svg",
}

# Opening one of these would run it, so the folder is shown instead.
RUNNABLE = {
    ".exe", ".bat", ".cmd", ".com", ".scr", ".msi", ".msp", ".ps1", ".vbs", ".vbe", ".js", ".jse",
    ".wsf", ".wsh", ".lnk", ".hta", ".cpl", ".pif", ".reg", ".jar", ".url", ".msc", ".inf", ".dll",
    ".py", ".pyw", ".sh", ".application", ".appref-ms",
}


def safe_name(name):
    name = re.split(r"[\\/]", str(name or ""))[-1]
    name = UNSAFE.sub("_", name).strip(" .")
    stem, dot, extension = name.rpartition(".")
    if not dot or not stem:
        stem, extension = name, ""
    if stem.lower() in RESERVED:
        stem = "_" + stem
    stem = stem[:100] or "file"
    return f"{stem}.{extension[:15]}" if extension else stem


def check_public(url):
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise Invalid("Only web addresses starting with http or https can be used")
    try:
        found = socket.getaddrinfo(parts.hostname, None)
    except (socket.gaierror, UnicodeError):
        raise Invalid("That web address could not be found")
    for entry in found:
        check_address(entry[4][0])


def check_address(text):
    address = ipaddress.ip_address(text.split("%")[0])
    address = getattr(address, "ipv4_mapped", None) or address
    if not address.is_global:
        raise Invalid("That address is not on the public internet")


def too_slow():
    if time.monotonic() > getattr(fetching, "deadline", math.inf):
        raise TimeoutError("That web address answers too slowly")


def connect_public(host, port, timeout):
    """Connects to a web address, at a place its name leads to, after checking that every such place is public.
    The name is looked up only once here, so it cannot lead somewhere else between the check and the connection."""
    too_slow()
    try:
        found = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError):
        raise Invalid("That web address could not be found")
    for entry in found:
        check_address(entry[4][0])
    problem = OSError("That web address could not be reached")
    for entry in found:
        try:
            return socket.create_connection(entry[4][:2], timeout)
        except OSError as error:
            problem = error
    raise problem


class Hurried(io.RawIOBase):
    """What comes in from a web address, given up once the whole fetch has taken too long.
    Without it an address that sends one byte every few seconds could keep a fetch going for hours."""

    def __init__(self, raw):
        self.raw = raw

    def readable(self):
        return True

    def readinto(self, buffer):
        too_slow()
        return self.raw.readinto(buffer)

    def close(self):
        self.raw.close()
        super().close()


class PublicResponse(http.client.HTTPResponse):
    def __init__(self, sock, *args, **kwargs):
        super().__init__(sock, *args, **kwargs)
        self.fp = io.BufferedReader(Hurried(self.fp.detach()))


class PublicHTTP(http.client.HTTPConnection):
    response_class = PublicResponse

    def connect(self):
        self.sock = connect_public(self.host, self.port, self.timeout)


class PublicHTTPS(http.client.HTTPSConnection):
    response_class = PublicResponse

    def connect(self):
        sock = connect_public(self.host, self.port, self.timeout)
        self.sock = ssl.create_default_context().wrap_socket(sock, server_hostname=self.host)


class PublicHTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req):
        return self.do_open(PublicHTTP, req)


class PublicHTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(PublicHTTPS, req)


class PublicRedirects(urllib.request.HTTPRedirectHandler):
    max_redirections = 5

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_public(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def open_public(url):
    check_public(url)
    handlers = [PublicRedirects]
    # Through a proxy the computer reached is the proxy itself, so that check is left out.
    if not urllib.request.getproxies():
        handlers += [PublicHTTPHandler, PublicHTTPSHandler]
    opener = urllib.request.build_opener(*handlers)
    agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
    request = urllib.request.Request(url, headers={"User-Agent": agent, "Accept-Language": "en"})
    fetching.deadline = time.monotonic() + FETCH_SECONDS
    return opener.open(request, timeout=15)


def launch(target, program=None):
    if isinstance(target, str):
        webbrowser.open(target)
    elif os.name != "nt":
        subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(target)])
    elif program == "notepad":
        subprocess.Popen(["notepad.exe", str(target)])
    elif program == "show" or target.suffix.lower() in RUNNABLE:
        subprocess.Popen(["explorer", f"/select,{target}"])
    else:
        try:
            os.startfile(target)
        except OSError:
            # No program is set for this kind of file, so Windows asks which one to use.
            os.startfile(target, "openas")


XLSX_PARTS = {
    "[Content_Types].xml": (
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        "</Types>"
    ),
    "_rels/.rels": (
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Target="xl/workbook.xml" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"/>'
        "</Relationships>"
    ),
    "xl/workbook.xml": (
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'
    ),
    "xl/_rels/workbook.xml.rels": (
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Target="worksheets/sheet1.xml" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/>'
        "</Relationships>"
    ),
    "xl/worksheets/sheet1.xml": (
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>'
    ),
}


def blank_xlsx():
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as book:
        for name, xml in XLSX_PARTS.items():
            book.writestr(name, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + xml)
    return out.getvalue()


def build_pdf(objects):
    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % number + body + b"\nendobj\n"
    table = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    for offset in offsets:
        out += b"%010d 00000 n \n" % offset
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, table)
    return bytes(out)


def blank_pdf():
    return build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >>",
    ])


def jpeg_size(data):
    """Reads the width and height out of a JPEG picture."""
    if data[:2] != b"\xff\xd8":
        raise Invalid("That is not a JPEG picture")
    at = 2
    while at + 9 < len(data) and data[at] == 0xFF:
        marker = data[at + 1]
        length = int.from_bytes(data[at + 2:at + 4], "big")
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            return int.from_bytes(data[at + 7:at + 9], "big"), int.from_bytes(data[at + 5:at + 7], "big")
        at += 2 + length
    raise Invalid("That is not a JPEG picture")


def picture_pdf(jpeg, scale):
    """Makes a one-page PDF showing a JPEG. scale is picture pixels per screen pixel."""
    width, height = jpeg_size(jpeg)
    page_w = width / scale * 0.75
    page_h = height / scale * 0.75
    draw = b"q %.2f 0 0 %.2f 0 0 cm /Im0 Do Q" % (page_w, page_h)
    picture = (
        b"<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB"
        b" /BitsPerComponent 8 /Filter /DCTDecode /Length %d >>\nstream\n" % (width, height, len(jpeg))
    )
    return build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.2f %.2f] /Contents 5 0 R"
        b" /Resources << /XObject << /Im0 4 0 R >> >> >>" % (page_w, page_h),
        picture + jpeg + b"\nendstream",
        b"<< /Length %d >>\nstream\n" % len(draw) + draw + b"\nendstream",
    ])


def blank_png(width=1280, height=800):
    """A plain white picture, written by hand so no picture library is needed."""

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    row = b"\x00" + b"\xff" * (width * 3)
    head = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(row * height, 9)) + chunk(b"IEND", b"")


def png_size(data):
    """Reads the width and height out of a PNG picture."""
    if not data.startswith(PNG_START) or data[12:16] != b"IHDR" or len(data) < 24:
        raise Invalid("That is not a PNG picture")
    return struct.unpack(">II", data[16:24])


def check_layers(facts, pictures, size):
    """Makes sure the layers of a drawing fit together before anything is written.

    facts is {"active": number, "layers": [{"name", "visible", "opacity", "paper"}, ...]} with the bottom layer first.
    pictures holds one PNG for each layer, and each must have the size of the flat picture.
    """
    layers = facts["layers"]
    if not 1 <= len(layers) <= MAX_LAYERS:
        raise Invalid(f"A drawing has between 1 and {MAX_LAYERS} layers")
    if len(pictures) != len(layers) or not 0 <= facts["active"] < len(layers):
        raise Invalid("The layers do not match their pictures")
    for layer in layers:
        if not layer["name"].strip() or len(layer["name"]) > MAX_LAYER_NAME or not 0 <= layer["opacity"] <= 1:
            raise Invalid("A layer has a name or an opacity that cannot be used")
    if sum(len(picture) for picture in pictures) > MAX_LAYER_BYTES:
        raise Invalid("The layers are too large to save")
    for picture in pictures:
        if png_size(picture) != size:
            raise Invalid("Every layer must be a PNG picture of the same size as the drawing")


BLANK = {"xlsx": blank_xlsx, "pdf": blank_pdf, "txt": bytes, "png": blank_png}


def export_file(folder, name, data):
    """Writes an exported file into the Downloads folder without replacing anything already there."""
    name = safe_name(name)
    if Path(name).suffix.lower() not in (".png", ".txt"):
        raise Invalid("That kind of file cannot be exported")
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    stem, ending = Path(name).stem, Path(name).suffix
    target = folder / name
    count = 1
    while target.exists():
        count += 1
        target = folder / f"{stem} ({count}){ending}"
    target.write_bytes(data)
    return target


class Files:
    def __init__(self, folder):
        self.folder = Path(folder)
        self.folder.mkdir(parents=True, exist_ok=True)

    def save(self, stream, name, limit=MAX_UPLOAD):
        name = safe_name(name)
        stored = uuid.uuid4().hex
        home = self.folder / stored
        home.mkdir()
        size = 0
        try:
            with open(home / name, "wb") as out:
                while chunk := stream.read(CHUNK):
                    size += len(chunk)
                    if size > limit:
                        break
                    out.write(chunk)
        except Exception:
            # What was being read broke off part of the way, so the half-written file is not kept.
            shutil.rmtree(home, ignore_errors=True)
            raise
        if size > limit:
            shutil.rmtree(home, ignore_errors=True)
            raise Invalid(f"That file is larger than {limit // (1024 * 1024)} MB")
        return {"file": stored, "name": name, "size": size}

    def create(self, kind, name):
        if kind not in BLANK:
            raise Invalid("That kind of file cannot be created")
        name = safe_name(name)
        if not name.lower().endswith(f".{kind}"):
            name = f"{name}.{kind}"
        return self.save(io.BytesIO(BLANK[kind]()), name)

    def editable(self, stored, ending):
        """The path of a stored file about to be changed here. The first time, a copy of the original is kept."""
        path = self.path_of(stored)
        if path.suffix.lower() != ending:
            raise Invalid("That file cannot be edited here")
        backup = path.parent / "original"
        if not backup.exists():
            backup.mkdir()
            shutil.copy2(path, backup / path.name)
        return path

    def read_text(self, stored):
        path = self.path_of(stored)
        if path.suffix.lower() != ".txt" or path.stat().st_size > MAX_TEXT:
            raise Invalid("That file cannot be edited here")
        data = path.read_bytes()
        try:
            return data.decode("utf-8-sig")
        except UnicodeDecodeError:
            return data.decode("cp1252", errors="replace")

    def write_text(self, stored, text):
        path = self.path_of(stored)
        if path.suffix.lower() != ".txt" or len(text) > MAX_TEXT:
            raise Invalid("That file cannot be edited here")
        data = text.replace("\r\n", "\n").replace("\n", "\r\n").encode("utf-8")
        path.write_bytes(data)
        return len(data)

    def save_drawing(self, stored, picture, facts, pictures):
        """Saves a drawing: the flat PNG that any program can open, and its layers in one file beside it.

        A fingerprint of the PNG is kept with the layers, to notice later when another program changed the picture.
        """
        path = self.editable(stored, ".png")
        check_layers(facts, pictures, png_size(picture))
        path.write_bytes(picture)
        facts = {**facts, "fingerprint": hashlib.sha256(picture).hexdigest()}
        new = path.parent / (LAYERS + ".new")
        with zipfile.ZipFile(new, "w") as box:
            box.writestr("layers.json", json.dumps(facts))
            for number, layer in enumerate(pictures):
                box.writestr(f"{number}.png", layer)
        os.replace(new, path.parent / LAYERS)

    def layers(self, stored):
        """The layers saved for a drawing, without their pictures, or None when there are none to use.

        When the PNG is no longer the picture the layers were saved with, another program changed it.
        The old layers are then removed, and the drawing opens as that one picture.
        """
        path = self.path_of(stored)
        kept = path.parent / LAYERS
        if not kept.exists():
            return None
        try:
            with zipfile.ZipFile(kept) as box:
                facts = json.loads(box.read("layers.json"))
            if facts["fingerprint"] == hashlib.sha256(path.read_bytes()).hexdigest():
                return {"active": facts["active"], "layers": facts["layers"]}
        except (OSError, zipfile.BadZipFile, KeyError, TypeError, ValueError):
            pass
        kept.unlink(missing_ok=True)
        return None

    def layer_picture(self, stored, number):
        """The PNG of one saved layer. Number 0 is the bottom layer."""
        try:
            with zipfile.ZipFile(self.path_of(stored).parent / LAYERS) as box:
                return box.read(f"{number}.png")
        except (OSError, zipfile.BadZipFile, KeyError):
            raise NotFound("Layer not found")

    def fetch_image(self, url):
        try:
            with open_public(url) as response:
                extension = IMAGE_TYPES.get(response.headers.get_content_type())
                if extension is None:
                    raise Invalid("That address is not an image")
                name = Path(unquote(urlsplit(url).path)).stem or "image"
                return self.save(response, name[:80] + extension, MAX_IMAGE)
        except (OSError, http.client.HTTPException):
            raise Invalid("The image could not be downloaded")

    def remove(self, names):
        for name in names:
            if STORED_NAME.fullmatch(name):
                shutil.rmtree(self.folder / name, ignore_errors=True)

    def path_of(self, stored):
        if not isinstance(stored, str) or not STORED_NAME.fullmatch(stored):
            raise NotFound("File not found")
        home = self.folder / stored
        if home.is_dir():
            # Office leaves "~$name" lock files next to a file while it is open.
            for path in sorted(home.iterdir()):
                if path.is_file() and not path.name.startswith(("~$", ".")):
                    return path
        raise NotFound("File not found")

    def response(self, stored):
        path = self.path_of(stored)
        headers = {"X-Content-Type-Options": "nosniff"}
        kind = INLINE.get(path.suffix.lower())
        if kind is None:
            guessed = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
            return FileResponse(path, media_type=guessed, filename=path.name, headers=headers)
        if kind == "image/svg+xml":
            headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
        return FileResponse(
            path, media_type=kind, filename=path.name, content_disposition_type="inline", headers=headers
        )
