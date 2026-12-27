# Dharana

A planning board that stays out of the way. You write a node, give it some content, and fill it with bullets you tick off. A bullet can be a plain step, a file, a drawing or a whiteboard. Nodes connect with arrows, and pictures, links and videos sit on the same endless board.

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

## Nodes and bullets

Everything is a node. The list on the left holds your top-level nodes, and each one opens as a board.

On a board, double-click empty space (or use the Node tool) to add a node:

1. Type the title and press Enter.
2. Type the content under it. Shift + Enter starts a new line.
3. Choose what the node is: **Steps** (a list of bullets), **Whiteboard**, **Drawing** or **File**.
4. Press Enter, or click anywhere else, to save. Escape cancels.

Double-click a Steps node to change its title, content or type. The small arrow on it opens the node as a board of its own.

### Bullets

Type in "Add a step" and press Enter for a plain step. The **+** next to it adds another kind of bullet:

| Bullet | What opens on double-click |
|---|---|
| Whiteboard | A page where double-click writes text and the Draw tool draws |
| Drawing | A page that opens with the pen ready |
| Text file | A text-only editor inside Dharana. It is a real `.txt` file, and "Open in Notepad" opens the same file there |
| Excel sheet | A new blank `.xlsx`, opened in your spreadsheet program |
| Blank PDF | A new one-page `.pdf`, opened in your PDF program |
| File from this computer | Any file you choose, opened in its own program |

Type a name before pressing **+** to use it for the new bullet. Dropping files onto a Steps node adds them as bullets too.

A plain step is renamed on double-click. Right-click any bullet for its menu.

If Windows has no program set for a kind of file, it asks which one to use.

## Tools

| Tool | Key | What it does |
|---|---|---|
| Select | V | Drag a card to move it. Drag empty space to move around the board. Double-click empty space to add a node (or to write, on a whiteboard). |
| Node | N | Click where a new node should go. |
| Text | T | Click and write plain text on the board. |
| Draw | D | Drag to draw. Right-click a line to erase it. |
| Erase | E | Drag over drawings or arrows to erase them. |
| Connect | C | Drag from one card to another to join them with an arrow. |

The Draw tool has three pens, plus colour and thickness:

- **Pen:** draws exactly what you draw.
- **Shape:** a rough line, circle, oval or rectangle becomes a perfect one. Anything else stays as drawn.
- **Write:** handwriting becomes typed text about a second after you stop. It uses the handwriting reader built into Windows, works offline, and reads the languages Windows has handwriting installed for. If it cannot read something, the drawing is kept.

Other controls:

- **Opening:** everything opens on double-click. A single click only selects.
- **Connecting in Select:** hover a card and drag from one of the four dots on its edges to another card.
- **Menu:** right-click a card or a bullet.
- **Zoom:** Ctrl + scroll, or the buttons at the top right. "Show all" brings the whole board into view.
- **Undo and redo:** Ctrl + Z and Ctrl + Y.
- **Delete:** select a card or an arrow and press Delete.
- **Save as PDF:** on a whiteboard or drawing page, this saves the page as a PDF next to it. The PDF is a picture of the page, so its text cannot be selected.

## Adding things

- **Pictures:** drag them in from a web browser or from your computer, or paste with Ctrl + V. Drag the corner of a selected picture to resize it.
- **Files:** drag in any file, or use "Add file". On the board it becomes a File node; on a Steps node it becomes a bullet.
- **Videos:** drag a video from YouTube (its thumbnail or the address) or use "Add link or video". It becomes a card with the video's cover picture, and double-click opens it in your browser. YouTube cards can start at a time you set. Vimeo, Dailymotion, Twitch, TikTok and pages that mark themselves as video are recognised too. Nothing is downloaded except the cover picture.
- **Links:** any other address becomes a link card. It shows the page's title when the site gives one, otherwise the address.

Deleted things come back with Ctrl + Z while you stay on the same board, and are removed for good after 30 days. Deleting a top-level node cannot be undone.

## Not built yet

- Colour tools: saved colours, a palette from a picture, colour-theory palettes
- Accounts, shared workspaces and sync between devices
- Android app
- Browser extension with a colour picker
- Previews of Word, Excel and PDF files inside the board

## For developers

- `main.py` starts a local server and shows it in a window (pywebview). `--browser` opens it in a web browser instead.
- `dharana/` is the Python backend (FastAPI):
  - `store.py` keeps everything in a SQLite file.
  - `files.py` stores added files and makes blank Excel, text and PDF files.
  - `ink.py` reads handwriting through the Windows ink recogniser.
  - `preview.py` reads a web page's title, cover picture and whether it is a video.
  - `app.py` has the routes.
- `static/` is the screen, in plain JavaScript with no build step. `shapes.js` turns rough strokes into perfect shapes, and `pdf.js` paints a board as a picture for "Save as PDF".
- Every card, drawing and arrow is one row in the `items` table. A node's bullets are the nodes inside it, and `data.type` says what each one is. Top-level nodes are rows in the `notebooks` table.

Run the tests with:

```
.venv\Scripts\python -m unittest discover -s tests
node --test tests/shapes.test.mjs
```
