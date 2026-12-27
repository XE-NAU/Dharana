import datetime
import re

from openpyxl import load_workbook

from .store import Invalid

MAX_ROWS = 500
MAX_COLS = 52
# The most text one cell holds in Excel, and the most text a whole sheet may send to the screen.
MAX_CELL = 32767
MAX_SHOWN = 5 * 1024 * 1024
CELL = re.compile(r"[A-Z]{1,2}[1-9][0-9]{0,4}")
UNREADABLE = "That Excel file could not be read"


def shown(value):
    """A cell's content as the editor shows it: a number, or text (a formula starts with =)."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, (int, float)):
        return value
    if isinstance(value, (datetime.datetime, datetime.date, datetime.time)):
        return value.isoformat()
    return str(value)[:MAX_CELL]


def typed(text):
    """What the user typed, as the value to keep: nothing, a formula, a number or text."""
    text = str(text).strip()
    if not text:
        return None
    if text.startswith("="):
        return text
    try:
        number = float(text.replace(",", ""))
    except ValueError:
        return text
    return int(number) if number.is_integer() and "." not in text and "e" not in text.lower() else number


def open_book(path):
    try:
        return load_workbook(path)
    except Exception:
        raise Invalid(UNREADABLE)


def read_sheet(path, name=None):
    book = open_book(path)
    sheet = book[name] if name in book.sheetnames else book.active
    if sheet is None or not hasattr(sheet, "iter_rows"):
        raise Invalid(UNREADABLE)
    found = sheet.iter_rows(
        min_row=1, max_row=min(sheet.max_row, MAX_ROWS), max_col=min(sheet.max_column, MAX_COLS), values_only=True
    )
    rows = []
    size = 0
    for row in found:
        rows.append([shown(value) for value in row])
        # Many cells can point at one long text, so a small file can ask for far more than it holds.
        size += sum(len(value) for value in rows[-1] if isinstance(value, str))
        if size > MAX_SHOWN:
            raise Invalid("That sheet holds too much text to show here. Open it in Excel instead.")
    return {
        "sheets": book.sheetnames,
        "sheet": sheet.title,
        "rows": rows,
        "cut": sheet.max_row > MAX_ROWS or sheet.max_column > MAX_COLS,
    }


def write_cells(path, name, cells):
    book = open_book(path)
    if name not in book.sheetnames:
        raise Invalid("That sheet does not exist")
    sheet = book[name]
    for cell, text in cells.items():
        if not CELL.fullmatch(cell):
            raise Invalid("That cell does not exist")
        if len(str(text)) > MAX_CELL:
            raise Invalid("A cell holds at most 32,767 characters")
        sheet[cell] = typed(text)
    book.save(path)
