# Dharana

A planning board that stays out of the way. You write a node and fill it with bullets you tick off. A bullet can be a plain step, a text file, a spreadsheet, a drawing, a whiteboard or any file. Nodes connect with arrows, and pictures, links and videos sit on the same endless board.

Dharana is a Windows desktop app, with an Android app for shared spaces. Your own nodes are stored on your own computer.

## Download

| | |
|---|---|
| **Windows** | [Dharana.exe](https://github.com/XE-NAU/Dharana/releases/latest/download/Dharana.exe) |
| **Android** | [Dharana.apk](https://github.com/XE-NAU/Dharana/releases/latest/download/Dharana.apk) |
| **Chrome and Edge extension** | [Dharana-extension.zip](https://github.com/XE-NAU/Dharana/releases/latest/download/Dharana-extension.zip) |

These links always give the newest version. Every version, with its notes, is on the [Releases page](https://github.com/XE-NAU/Dharana/releases).

- **Windows:** the exe is one file with nothing to install. Double-click it. It is not signed, so the first time Windows may show "Windows protected your PC": choose "More info", then "Run anyway". It needs the Microsoft Edge WebView2 runtime, which Windows 10 and 11 already include.
- **Android:** open the APK on the phone and allow installing from that source when Android asks. See [Dharana on a phone](#dharana-on-a-phone).
- **Extension:** unzip it, then follow [Pick colours from the browser](#pick-colours-from-the-browser), choosing the unzipped folder.

Your nodes are kept in `%LOCALAPPDATA%\Dharana`. Copy that folder to back up or move them. `--data C:\some\folder` uses another folder.

## Build it yourself

Build the exe (you need Python 3.10 or newer):

```
build.bat
```

This creates `dist\Dharana.exe` and copies the extension to `dist\extension`.

To run from source instead:

```
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python main.py
```

## The window

- **First screen:** with no node open you see a tile for each node and a "New node" tile. "All nodes" in the sidebar, or the name Dharana, brings you back to it.
- **Menu bar:** File (new node, add a file or link, save a page as PDF, Settings), Edit (undo, redo, delete), View (zoom, show all) and Colors (the Colours page). The gear at the right opens Settings.
- **Address line:** Back and Forward step through the pages you have visited, and Home goes to the top board of the node you are in. Next to them is where you are. A node's name in the address is only a label, because a node has no page of its own.
- **Left:** your top-level nodes under Local, and the shared spaces you have joined under Shared.
- **Right:** the tools, and Properties for whatever is selected. In the Friendly theme the tools float over the bottom of the board instead.

## Settings

Open Settings with the gear at the top right, or File, then Settings.

- **Theme:** Friendly (light and roomy), Studio (dark and compact, like a drawing program) or Document (plain, text first). Boards and pages stay light paper in every theme.
- **Keyboard shortcuts:** every tool of the board and of the drawing page is listed with its key. Click a tool and press a letter or a digit to change it. A key that another tool already has is refused, and you are told which tool has it. The cross clears a shortcut, and "Reset to defaults" brings the original keys back.

Settings are kept on this computer.

## Nodes and bullets

Each top-level node under Local opens as a board.

On a board, double-click empty space (or use the Node tool) to add a node. Type its title and press Enter, or click anywhere else, to save. Escape cancels.

A node is a list of bullets. Double-click its title to rename it. With a node selected, **Text size** in Properties makes its text bigger or smaller.

### Bullets

Click "Add bullet", type, and press Enter for a plain step. Pointing at "Add bullet" opens a list beside it with the other kinds. Each kind shows its icon at the end of the bullet and opens on double-click:

| Kind | What opens |
|---|---|
| Text | A text editor inside Dharana (a real `.txt` file) |
| Whiteboard | A page where double-click writes text and the Draw tool draws |
| Drawing | A painting page inside Dharana (a real `.png` picture) |
| Excel sheet | A spreadsheet inside Dharana (a real `.xlsx` file) |
| PDF | A new blank one-page `.pdf`, shown inside Dharana |
| File from this computer | Any file you choose. Text, Excel, PNG and PDF files open inside Dharana, the rest in their own program |

Type a name before choosing the kind to use it for the new bullet. Dropping files onto a node adds them as bullets too. A plain step is renamed on double-click. Right-click any bullet for its menu, which includes "Open in another program".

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

### PDF

A PDF opens inside Dharana, with the viewer's own buttons for pages, zoom, search and printing. No other program is needed. This goes for a PDF bullet and for a PDF dropped on a board. "Open in another program" is still there for filling in or editing one. On a phone, and in a shared space opened in a web browser, a PDF is downloaded instead.

### Drawing

A painting page with layers. The picture is a real `.png` that opens in any program.

- **Tools:** Select (S), Brush (B), Eraser (E), Fill (G), Line (L), Box (R), Oval (O), Picker (I). The brush shows a ring of its own size; the eraser is a square box and rubs out exactly that square.
- **Two colours:** the left mouse button draws with the primary colour, the right button with the secondary. Click one of the two swatches to choose which the colour wheel changes. X swaps them. The row of ready colours sets the primary with a left click and the secondary with a right click.
- **Select:** drag to select an area, drag inside it to move it, arrow keys move it by one pixel (ten with Shift). Delete clears it. Ctrl + C, X and V copy, cut and paste, also to and from other programs. Ctrl + A selects everything. Escape, Enter or a click outside sets it down. Crop to selection makes the picture that size.
- **Layers:** add, duplicate, delete, move up or down, merge down, hide, rename (double-click) and set the opacity. Tools work on the highlighted layer. The Background layer is paper: rubbing it out leaves white. Up to 20 layers.
- **Size:** drag the handles on the right edge, bottom edge or corner, or press Resize to type a size, from 16 to 4000 pixels. Resize the canvas adds or cuts space around the picture; Stretch the picture scales it.
- **Zoom:** the − and + buttons, Ctrl + scroll, and the percent button to fit the picture in the window.
- **Undo and redo:** Ctrl + Z and Ctrl + Y, for everything above.

The layers are kept in a file named `.layers.zip` beside the PNG. If another program changes the PNG, the layers no longer match it and the picture opens as one layer.

## Colours

Colors in the menu bar opens the Colours page, where palettes are made.

- **Wheel:** every colour of the palette is a dot. Drag a dot, and the other colours move with it to keep the colour rule. The slider under the wheel sets the brightness of the selected colour.
- **Colour rule:** Analogous, Monochromatic, Complementary, Split complementary, Triad, Square, Compound and Shades. Custom lets each colour be changed by itself.
- **Number of colours:** from 2 to 10.
- **Strips:** click a strip to select that colour. Its code, such as `#3B5BDB`, can be typed over. The two buttons on a strip copy its code and open "Edit colour".
- **Edit colour:** a popup with the code as HEX, RGB or HSL, a colour square, hue and brightness sliders, and your saved colours.
- **Palette from a picture:** choose a picture, or drop one on the page, to get its main colours.
- **Save palette:** keeps the palette under its name. Saving again with the same name updates it. Click a saved palette to open it.
- **Export:** saves the palette to your Downloads folder as a picture (`.png`) or as a list of colour codes (`.txt`).
- **Save this colour:** keeps the selected colour by itself. Colours picked with the browser extension are listed here too.

Saved colours and palette colours are offered as pen colours in the Draw tool, and in the colour panel beside every drawing.

## Tools

| Tool | Key | What it does |
|---|---|---|
| Select | V | Drag a card to move it. Drag empty space to move around the board. Double-click empty space to add a node (or to write, on a whiteboard). |
| Node | N | Click where a new node should go. |
| Text | T | Click and write plain text on the board. Select the text to set its size and colour in Properties. |
| Draw | D | Drag to draw. Right-click a line to erase it. The rainbow swatch among the pen colours chooses any colour. |
| Erase | E | Drag over drawings or arrows to erase them. |
| Connect | C | Drag from one card to another to join them with an arrow. |

The keys above are the ones Dharana starts with; change them in Settings.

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
- **Videos:** drag a video from YouTube (its thumbnail or the address). A video link becomes a card with the video's cover picture, and double-click opens it in your browser. Vimeo, Dailymotion, Twitch, TikTok and pages that mark themselves as video are recognised too.
- **Video previews:** a dragged thumbnail is both a picture and a link, so Dharana asks which to keep: the video link, a still picture, or the moving picture (GIF).
- **Links:** any other address becomes a link card.

Deleted things come back with Ctrl + Z while you stay on the same board, and are removed for good after 30 days. Deleting a top-level node cannot be undone.

## Shared spaces

A shared space is a set of nodes kept on a server, so several computers can work in it at once. It has an ID and a password. Anyone who has both can open it and change what is in it.

In the sidebar under **Shared**, choose **Create a shared space** or **Join a shared space** and give the server address, the ID and the password. The space is then listed with its nodes, a mark that says Live or Reconnecting, and how many people are in it. Its menu has New node, Copy ID, Leave and Delete this shared space. Deleting asks for the password again and removes the space and everything in it for everyone. A local node's menu has **Copy to shared space**.

A shared board works like a local one. What other people do appears at once, including a line while it is being drawn. Text files and drawings are saved whole: if someone saves the file you are changing, you are asked whether to load their version or keep yours. Excel cells from both people are kept. A file in a shared space is downloaded instead of opened in another program.

The same server also shows Dharana in a web browser: open its address, sign in with the ID and password, and work in the space from any computer or phone.

Not there yet: changing a space's password and seeing who is in it. Two people cannot type in the same text file letter by letter.

### Share on the same Wi-Fi

The Windows app can keep shared spaces on your own PC, for the devices on the same Wi-Fi. No internet is needed.

In the sidebar under **Shared**, switch on **Share on this Wi-Fi**. The first time, Windows may ask whether to allow Dharana on private networks: choose Allow. An address such as `http://192.168.1.20:8780` appears, with a Copy button.

Then press **Create a shared space**, leave **This Wi-Fi** chosen, and give it an ID and a password. Only this PC can create spaces here. To put a local node into it, open that node's menu and choose **Copy to shared space**.

On another PC, press **Join a shared space** and give the address as the server address, with the ID and password. On a phone, join the same way in the Dharana app, typing the address. A space kept this way has the word Wi-Fi beside its name.

The PC must stay on with Dharana open, and the choice is remembered the next time it starts. These spaces are kept in the `wifi` folder inside your Dharana data folder. Use this on a network you trust: on the Wi-Fi the connection is not encrypted. If the router gives the PC a new address, the other devices join again with the new one.

### Running the server
`python server_main.py` starts it. Settings are environment variables:

| Variable | Meaning | Default |
|---|---|---|
| `PORT` | port to listen on | 8080 |
| `DHARANA_DATA` | folder that keeps everything | `data` |
| `DHARANA_INVITE` | code needed to create a space. With none set, nobody can create one | none |
| `DHARANA_OPEN` | `1` lets anyone who can reach the server create spaces, for a home network | off |
| `DHARANA_ADDRESS_HEADER` | the header in which the host's proxy puts a visitor's address | none |
| `DHARANA_MAX_UPLOAD_MB` | biggest file | 25 |
| `DHARANA_SPACE_MB` | storage per space | 200 |
| `DHARANA_MAX_SPACES` | number of spaces | 20 |
| `DHARANA_SECRET` | key for file links, at least 32 characters | made and kept in the data folder |

The `Dockerfile` and `railway.json` host it on Railway with a volume mounted at `/data`. To back up, copy the data folder. Run one copy of the server only.

When it starts, the server's log says who can create spaces and how it finds a visitor's address. A shared space holds at most 5,000 stored files, and a board at most 5,000 items.

## Pick colours from the browser
Dharana comes with a small extension for Chrome and Edge. It lets you pick any colour you see on a web page and saves it in Dharana's saved colours. Firefox is not supported, because it has no eyedropper.

**Install it once**

1. Open Edge and type `edge://extensions` in the address bar (in Chrome: `chrome://extensions`).
2. Turn on **Developer mode** (a switch on that page).
3. Press **Load unpacked**.
4. Choose the `extension` folder inside the Dharana folder and press **Select folder**.
5. Press the puzzle-piece button on the toolbar and pin "Dharana colour picker", so its button stays visible.

**Use it**

1. Open a web page and press the Dharana button on the toolbar.
2. Press **Pick a colour from this page**. The pointer becomes a magnifier.
3. Click the colour you want. Press Esc to cancel.

The colour appears in Dharana within a few seconds, on the Colours page and beside a drawing. Its tooltip says which site it came from.

If Dharana is closed, the colour is kept in the extension and the button shows how many are waiting. They are sent the next time you open the popup, pick another colour, or start the browser while Dharana is open.

The popup also lists your last colours. Click one to copy its code.

**Good to know**

- The eyedropper does not run on browser pages (settings, new tab), the extension store, PDF files, or pages whose address starts with `http://`. The popup tells you when that happens.
- The extension talks only to Dharana on this computer. It cannot read your pages, and it sends nothing to the internet.
- If you move the Dharana folder, remove the extension and load it again from the new place.

## Dharana on a phone

Install the Android app, or open your Dharana server in the phone's browser and sign in with a shared space's ID and password.

- **Layout:** on a narrow screen the node list is behind the menu button at the top left, and File, Edit and View are behind the button at the top right. The tools are a bar under the board, or at the right when the phone is held sideways. Tap a card to select it; its details slide up above the tools.
- **Touch:** one finger moves a card or the board, two fingers move and zoom. Double-tap empty space to add a node, double-tap a bullet to open it, and hold a finger on a card, bullet or line for its menu. In Draw, hold on a line to erase it.
- **Drawing:** one finger draws and two fingers move and zoom the picture. A long press with Fill or Picker uses the secondary colour, and with Select opens Cut, Copy and Paste. The colour wheel and the layers open from the two buttons beside the zoom buttons.

### Android app

The app has Dharana inside it, so it opens at once and works without a connection. The same code runs on the phone as on the PC; the `android` folder holds only a small shell around it.

- **Local nodes** are kept on the phone, in the app's own storage. They stay through updates, and are removed if you uninstall the app or clear its storage. They are separate from the local nodes on your PC.
- On the phone a local node can hold cards, bullets, text files, drawings, whiteboards, pictures and files. Excel sheets, new PDFs and "Save page as PDF" need the desktop app or a shared space. A file you open from a local node is saved to the phone's Downloads folder.
- **Shared spaces:** open the menu, then "Join a shared space" or "Create a shared space". The server address is filled in; type the ID and password.
- **Sync over Wi-Fi:** on the PC, switch on "Share on this Wi-Fi"; it shows an address such as `192.168.18.225:8780`. On the phone choose "Join a shared space" and type that address, the ID and the password. Both devices must be on the same Wi-Fi, and the PC must stay on with Dharana open. No internet is needed.
- To have a node on both the phone and the PC, put it in a shared space: "Copy to shared space" in the node's menu.
- Back closes what is open, goes back a page, and at the first page offers Close, Stay and Reload.

To install it, open the APK on the phone and allow installing from that source when Android asks. It is a test build signed with a debug key, not a Play Store release. Updating from version 1.0 or 1.1 of the app forgets which shared spaces were joined: join them again with their ID and password.

Build it with `android\build.bat`; the APK is `android\app\build\outputs\apk\debug\app-debug.apk`. The build needs a JDK 17 and the Android SDK; `build.bat` looks for them in `C:\Users\acer\dharana-work\tools`, or in the folder named by `DHARANA_TOOLS`. The pages are copied into the app when it is built, so build it again after changing anything in `static`.
## Not built yet

- One pen that tidies shapes and reads handwriting by itself
- An Export button for boards

## For developers

- `main.py` starts a local server and shows it in a window (pywebview). `--browser` opens it in a web browser instead.
- `dharana/` is the Python backend (FastAPI):
  - `store.py` keeps nodes, colours and palettes in a SQLite file.
  - `files.py` stores added files and makes blank Excel, text, PDF and PNG files.
  - `sheets.py` reads and writes Excel cells with openpyxl.
  - `ink.py` reads handwriting through the Windows ink recogniser.
  - `preview.py` reads a web page's title, cover picture and whether it is a video.
  - `app.py` has the routes.
  - `wifi.py` runs that same server inside the desktop app for sharing on the same Wi-Fi.
  - `server.py`, `accounts.py` and `hub.py` are the hosted server for shared spaces: each space is the same app over its own folder, behind a sign-in, with a WebSocket that passes changes on. `server_main.py` starts it.
- `extension/` is the browser extension that picks colours.
- `android/` is the Android app: one Kotlin screen with a WebView. `static/js/touch.js` turns finger gestures into what the board expects, and `static/mobile.css` with `static/js/mobile.js` is the narrow layout. In the app, `static/js/device.js` and `devicestore.js` keep local nodes in the phone's own storage and answer the calls the desktop's backend answers.
- `static/` is the screen, in plain JavaScript with no build step:
  - `canvas.js`, `input.js`, `actions.js` and `cards.js` are the board.
  - `api.js` sends each call to the desktop app or to a shared space's server, and `share.js` is the Shared section and the live updates.
  - `text.js`, `sheet.js`, `paint.js` and `reader.js` (PDF) are the pages that open from a bullet, with their logic in `lists.js`, `formula.js` and `fill.js`.
  - The drawing page is split into `paintdoc.js` (layers and pixels), `paintselect.js`, `paintlayers.js`, `paintresize.js`, `paintcolors.js`, `painthistory.js` (undo), `paintmath.js` and `painticons.js`, with its styles in `paint.css`.
  - `settings.js`, `themes.js` and `theme-first.js` are Settings and the three themes, and `picker.js` is the "Edit colour" popup.
  - `studio.js` is the Colours page, with the colour rules and the picture palette in `harmony.js`. `colors.js` is the small colour panel beside a drawing.
- Every card, drawing and arrow is one row in the `items` table. A node's bullets are the nodes inside it. A node that holds a file opens the editor for that kind of file.

Run the tests with:

```
.venv\Scripts\python -m unittest discover -s tests
node --test tests/
```
