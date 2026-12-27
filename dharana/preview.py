from html.parser import HTMLParser
from urllib.parse import urljoin

from .files import open_public
from .store import Invalid

MAX_PAGE = 600_000


class Head(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta = {}
        self.title = ""
        self.in_title = False

    def handle_starttag(self, tag, attrs):
        if tag == "title":
            self.in_title = True
        if tag != "meta":
            return
        attrs = dict(attrs)
        key = (attrs.get("property") or attrs.get("name") or "").lower()
        if key and attrs.get("content") and key not in self.meta:
            self.meta[key] = attrs["content"]

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title += data


def read_head(html, url):
    """Finds a page's title and cover picture, and whether the page says it is a video."""
    head = Head()
    head.feed(html)
    meta = head.meta
    title = meta.get("og:title") or meta.get("twitter:title") or head.title
    image = meta.get("og:image") or meta.get("og:image:url") or meta.get("twitter:image")
    video = meta.get("og:type", "").startswith("video") or any(
        key in meta for key in ("og:video", "og:video:url", "og:video:secure_url", "twitter:player")
    )
    return {
        "title": " ".join(title.split())[:200],
        "image": urljoin(url, image) if image else None,
        "video": bool(video),
    }


def preview(url):
    try:
        with open_public(url) as response:
            kind = response.headers.get_content_type()
            if kind != "text/html":
                return {"title": "", "image": None, "video": kind.startswith("video/")}
            charset = response.headers.get_content_charset() or "utf-8"
            page = response.read(MAX_PAGE)
            address = response.geturl()
    except Invalid:
        raise
    except Exception:
        raise Invalid("That page could not be read")
    try:
        text = page.decode(charset, errors="replace")
    except LookupError:
        text = page.decode("utf-8", errors="replace")
    return read_head(text, address)
