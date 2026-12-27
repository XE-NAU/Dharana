import ipaddress
import mimetypes
import os
import re
import shutil
import socket
import subprocess
import sys
import urllib.error
import urllib.request
import uuid
import webbrowser
from pathlib import Path
from urllib.parse import unquote, urlsplit

from fastapi.responses import FileResponse

from .store import Invalid, NotFound

MAX_UPLOAD = 500 * 1024 * 1024
MAX_IMAGE = 30 * 1024 * 1024
CHUNK = 1024 * 1024
STORED_NAME = re.compile(r"[0-9a-f]{32}")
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
        address = ipaddress.ip_address(entry[4][0].split("%")[0])
        if not address.is_global:
            raise Invalid("That address is not on the public internet")


class PublicRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_public(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def launch(target):
    if isinstance(target, str):
        webbrowser.open(target)
    elif os.name != "nt":
        subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(target)])
    elif target.suffix.lower() in RUNNABLE:
        subprocess.Popen(["explorer", f"/select,{target}"])
    else:
        os.startfile(target)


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
        with open(home / name, "wb") as out:
            while chunk := stream.read(CHUNK):
                size += len(chunk)
                if size > limit:
                    break
                out.write(chunk)
        if size > limit:
            shutil.rmtree(home, ignore_errors=True)
            raise Invalid(f"That file is larger than {limit // (1024 * 1024)} MB")
        return {"file": stored, "name": name, "size": size}

    def fetch_image(self, url):
        check_public(url)
        opener = urllib.request.build_opener(PublicRedirects)
        request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 Dharana"})
        try:
            with opener.open(request, timeout=15) as response:
                extension = IMAGE_TYPES.get(response.headers.get_content_type())
                if extension is None:
                    raise Invalid("That address is not an image")
                name = Path(unquote(urlsplit(url).path)).stem or "image"
                return self.save(response, name[:80] + extension, MAX_IMAGE)
        except (urllib.error.URLError, TimeoutError, ConnectionError):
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
