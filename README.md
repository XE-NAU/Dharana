# Dharana

A planning board that stays out of the way. You write a node, give it some content, and fill it with bullets you tick off. A bullet can be a plain step, a text file, a spreadsheet, a drawing, a whiteboard or any file. Nodes connect with arrows, and pictures, links and videos sit on the same endless board.

Dharana is a Windows desktop app. Everything is stored on your own computer.

## Get the app

Build the exe once (you need Python 3.10 or newer):

```
build.bat
```

This creates `dist\Dharana.exe`. Double-click it to open the app. The exe is one file and can be copied anywhere. It needs the Microsoft Edge WebView2 runtime, which Windows 10 and 11 already include.

To run from source instead:

```
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python main.py
```

Your nodes are kept in `%LOCALAPPDATA%\Dharana`. Copy that folder to back up or move them. `--data C:\some\folder` uses another folder.

## The window

- **Menu bar:** File (new node, add a file or link, save a page as PDF), Edit (undo, redo, delete), View (zoom, show all) and Colors (the colour panel).
- **Address line:** shows where you are and takes you back up.
- **Left:** your top-level nodes under Main. Shared is a placeholder until sharing is built.
- **Right:** the tools, and Properties for whatever is selected.

## Nodes and bullets

Everything is a node. Each top-level node opens as a board.

On a board, double-click empty space (or use the Node tool) to add a node:

1. Type the title and press Enter.
2. Type the content under it. Shift + Enter starts a new line.
3. Choose what the node is: **Steps** (a list of bullets), **Whiteboard** or **File**.
4. Press Enter, or click anywhere else, to save. Escape cancels.

Double-click a Steps node to change its title, content or type. The small arrow on it opens the node as a board of its own.

### Bullets

Type in "Add bullet" and press Enter for a plain step. Point at **Kind** next to it to add another kind. Each kind shows its icon at the end of the bullet and opens on double-click:

| Kind | What opens |
|---|---|
| Text | A text editor inside Dharana (a real `.txt` file) |
| Whiteboard | A page where double-click writes text and the Draw tool draws |
| Drawing | A painting page inside Dharana (a real `.png` picture) |
| Excel sheet | A spreadsheet inside Dharana (a real `.xlsx` file) |
| PDF | A new blank one-page `.pdf`, opened in your PDF program |
| File from this computer | Any file you choose. Text, Excel and PNG files open inside Dharana, the rest in their own program |

Type a name before choosing the kind to use it for the new bullet. Dropping files onto a Steps node adds them as bullets too. A plain step is renamed on double-click. Right-click any bullet for its menu, which includes "Open in another program".

The first time a file is changed inside Dharana, a copy of the original is kept in an `original` folder beside it.

### Text

The text file stays plain text, so it opens anywhere.

- **Font, size, bold and italic** apply to the whole file, as in Notepad, and are remembered by Dharana.
- **Lists:** the list buttons turn the selected lines into a bullet list or a numbered list. Enter adds the next item, and Enter on an empty item ends the list.
- **Lists inside lists:** Tab moves a line in and gives it its own numbers. Shift + Tab moves it back out.

### Excel sheet

A basic grid. Type into a cell and press Enter or Tab. Arrow keys move, Delete clears, F2 or double-click edits, and a block copied from another spreadsheet can be pasted in.

A cell starting with `=` is a formula: `+ - * /`, brackets, other cells such as `B2`, and `SUM`, `AVERAGE`, `MIN`, `MAX` and `COUNT` over a range such as `=SUM(B2:B9)`.

A sheet shows up to 500 rows and 52 columns. Formatting, charts and other formulas in a file made elsewhere are not shown, and charts or pictures in it can be lost when it is saved here.

### Drawing

A simple painting page: Brush, Eraser, Fill, Line, Box, Oval and Picker, with a size slider, Undo, Redo and Clear. Keys: B, E, G, L, R, O, I, and Ctrl + Z.

### Colours

The colour panel sits beside every drawing, and Colors in the menu bar opens the same panel over a board.

- **Wheel:** click for the colour, and use the slider under it for brightness. A colour code such as `#3b5bdb` can be typed.
- **Saved colours:** Save keeps the current colour. Colours sent by the browser extension will be listed here too, once it is built.
- **Palettes:** New palette makes a named palette. **+** adds the current colour to it.
- Click any swatch to use it. Right-click a swatch to remove it.

Over a board, the colour you pick becomes the Draw tool's colour.

## Tools

| Tool | Key | What it does |
|---|---|---|
| Select | V | Drag a card to move it. Drag empty space to move around the board. Double-click empty space to add a node (or to write, on a whiteboard). |
| Node | N | Click where a new node should go. |
| Text | T | Click and write plain text on the board. |
| Draw | D | Drag to draw. Right-click a line to erase it. |
| Erase | E | Drag over drawings or arrows to erase them. |
| Connect | C | Drag from one card to another to join them with an arrow. |

The Draw tool has three pens: **Pen** draws freely, **Shape** turns a rough line, circle, oval or rectangle into a perfect one, and **Write** turns handwriting into typed text with the reader built into Windows.

Other controls:

- **Opening:** everything opens on double-click. A single click only selects.
- **Connecting in Select:** hover a card and drag from one of the four dots on its edges to another card.
- **Menu:** right-click a card or a bullet.
- **Zoom:** Ctrl + scroll, or the buttons at the bottom right.
- **Undo and redo:** Ctrl + Z and Ctrl + Y.
- **Delete:** select a card or an arrow and press Delete.
- **Save page as PDF:** in the File menu on a whiteboard. The PDF is a picture of the page, saved next to it.

## Adding things

- **Pictures:** drag them in from a web browser or from your computer, or paste with Ctrl + V. Drag the corner of a selected picture to resize it.
- **Files:** drag in any file, or use File, then Add file.
- **Videos:** drag a video from YouTube (its thumbnail or the address). It becomes a card with the video's cover picture, and double-click opens it in your browser. Vimeo, Dailymotion, Twitch, TikTok and pages that mark themselves as video are recognised too.
- **Links:** any other address becomes a link card.

Deleted things come back with Ctrl + Z while you stay on the same board, and are removed for good after 30 days. Deleting a top-level node cannot be undone.

## Not built yet

- Shared nodes with an ID and password, synced live between computers
- One pen that tidies shapes and reads handwriting by itself
- An Export button
- Browser extension that sends picked colours to Dharana
- Palette from a picture, and colour-theory palettes
- Android app

## For developers

- `main.py` starts a local server and shows it in a window (pywebview). `--browser` opens it in a web browser instead.
- `dharana/` is the Python backend (FastAPI):
  - `store.py` keeps nodes, colours and palettes in a SQLite file.
  - `files.py` stores added files and makes blank Excel, text, PDF and PNG files.
  - `sheets.py` reads and writes Excel cells with openpyxl.
  - `ink.py` reads handwriting through the Windows ink recogniser.
  - `preview.py` reads a web page's title, cover picture and whether it is a video.
  - `app.py` has the routes.
- `static/` is the screen, in plain JavaScript with no build step:
  - `canvas.js`, `input.js`, `actions.js` and `cards.js` are the board.
  - `text.js`, `sheet.js` and `paint.js` are the pages that open from a bullet, with their logic in `lists.js`, `formula.js` and `fill.js`.
  - `colors.js` is the colour panel.
- Every card, drawing and arrow is one row in the `items` table. A node's bullets are the nodes inside it. A node that holds a file opens the editor for that kind of file.

Run the tests with:

```
.venv\Scripts\python -m unittest discover -s tests
node --test tests/shapes.test.mjs tests/editors.test.mjs
```
