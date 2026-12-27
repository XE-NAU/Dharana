# Dharana

A planning board that stays out of the way. You write a node, give it some content, break it into steps and tick them off. Nodes connect with arrows, and pictures, files, links and videos sit on the same endless board.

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

## Nodes

Everything is a node. The list on the left holds your top-level nodes, and each one opens as a board.

On a board, double-click empty space (or use the Node tool) to add a node:

1. Type the title and press Enter.
2. Type the content under it. Shift + Enter starts a new line.
3. Choose what the node is:
   - **Steps:** a list of steps you tick off. Each step is a node of its own and can be opened.
   - **Whiteboard:** opens as a page for drawing and writing.
   - **File:** holds a file such as an Excel sheet, PDF or Word document. Clicking it opens the file in its own program.
4. Press Enter, or click anywhere else, to save. Escape cancels.

Select a node and press Enter to change its title, content or type.

## Tools

| Tool | Key | What it does |
|---|---|---|
| Select | V | Drag a card to move it. Drag empty space to move around the board. Double-click empty space to add a node. |
| Node | N | Click where a new node should go. |
| Text | T | Click and write plain text on the board. |
| Draw | D | Drag to draw. Pick the colour and thickness at the top. Right-click a line to erase it. |
| Erase | E | Drag over drawings or arrows to erase them. |
| Connect | C | Drag from one card to another to join them with an arrow. |

Other controls:

- **Connecting in Select:** hover a card and drag from one of the four dots on its edges to another card.
- **Opening:** double-click a node or a step to go inside. The path at the top takes you back.
- **Menu:** right-click a card or a step.
- **Zoom:** Ctrl + scroll, or the buttons at the top right. "Show all" brings the whole board into view.
- **Undo and redo:** Ctrl + Z and Ctrl + Y.
- **Delete:** select a card or an arrow and press Delete.

## Adding things

- **Pictures:** drag them in from a web browser or from your computer, or paste with Ctrl + V. Drag the corner of a selected picture to resize it.
- **Files:** drag in any file, or use "Add file". It becomes a File node.
- **Links and videos:** use "Add link or video" or paste a web address. A YouTube link becomes a card showing the video's cover picture; clicking it opens the video in your browser at the start time you set. Nothing is downloaded.

Deleted things come back with Ctrl + Z while you stay on the same board, and are removed for good after 30 days. Deleting a top-level node cannot be undone.

## Not built yet

- Colour tools: saved colours, a palette from a picture, colour-theory palettes
- Accounts, shared workspaces and sync between devices
- Android app
- Browser extension with a colour picker
- Previews of Word and Excel files inside the board

## For developers

- `main.py` starts a local server and shows it in a window (pywebview). `--browser` opens it in a web browser instead.
- `dharana/` is the Python backend (FastAPI): `store.py` keeps everything in a SQLite file, `files.py` handles added files, `app.py` has the routes.
- `static/` is the screen, in plain JavaScript with no build step.
- Every card, drawing and arrow is one row in the `items` table. A node's steps are the nodes inside it. Top-level nodes are rows in the `notebooks` table.

Run the tests with:

```
.venv\Scripts\python -m unittest discover -s tests
```
