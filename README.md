# DeskPup

<img src="assets/icon.png" alt="Duster, the DeskPup desktop pet" width="72" height="72">

DeskPup is a free, offline Windows desktop pet for anyone working with metrics and measurements. Use it to convert units, read measurements from a screen snip, look up furniture dimensions, and plan rooms from a floor plan through individual wall elevations.

**Current build** · 1.2.0 · Windows x64

[Install](#install) · [Calculator](#calculator-and-conversions) · [Furniture library](#furniture-dimensions-library) · [Room Planner](#room-planner) · [Settings](#tray-menu-and-settings) · [Updates and fixes](#updates-and-fixes)

## Install

1. Open **DeskPup-Setup-1.2.0.exe** and follow the installer prompts. The setup is unsigned, so Windows may show an unknown-publisher message.
2. Open **DeskPup** from the Start menu or desktop. Click the pet for its tools, or right-click the DeskPup icon in the notification area near the clock.
3. Drag the pet to move it. DeskPup remembers its position.

If you have the source checkout, the setup file is in `dist/` after a [local build](#build-from-source). To remove the app, open **Windows Settings → Apps → Installed apps → DeskPup → Uninstall**.

## Calculator and conversions

| Input | How to use it |
| --- | --- |
| **Type** | Click the pet and choose **Type**, or press **Ctrl+Shift+Space**. Enter a calculation or conversion and press **Enter**. |
| **Screen snip** | Capture a measurement with **Win+Shift+S**, open **Type**, and paste with **Ctrl+V**. Check the recognized text, add a target unit if needed, and press **Enter**. Combine snips with typed text, and hover over a thumbnail to see its recognized text. |
| **Voice** | Click **Voice** or press **Ctrl+Shift+M**. Wait for the listening state and say a short request such as “thirty feet to millimetres.” Pause, press the same shortcut, or press **Enter** to finish. DeskPup fills the input and calculates the result. Edit the transcript and press **Enter** to correct it. Press **Esc** to cancel listening. |
| **Copy or reuse** | Click an answer value to copy its number. In **Type**, use **↑** and **↓** to recall earlier questions. Use **Recent answers** in the tray menu or Settings to copy a saved answer. |

The first voice request may take a few seconds to load the bundled Vosk model. OCR, voice recognition, and calculation run locally.

| Task | Example | Result |
| --- | --- | --- |
| Arithmetic | `2400 / 3` | `800` |
| Feet and inches | `5'3" to mm` | `1600.2 mm` |
| Mixed measurements | `2400 mm + 3'6" to mm` | `3466.8 mm` |
| Distance | `3 yards to metres` | `2.74 m` |
| Distance | `1 mile to km` | `1.61 km` |
| Area | `12.5 ft x 10 ft` | `125 sq ft` |
| Land area | `1 acre to square yards` | `4840 sq yd` |
| Weight | `2 pounds to kg` | `0.91 kg` |
| UK liquid volume | `1 gallon to litres` | `4.55 L` |
| US liquid volume | `1 US gallon to litres` | `3.79 L` |

- **Length** supports mm, cm, m, km, inches, feet, yards, and miles.
- **Area** supports square millimetres, square centimetres, square metres, square inches, square feet, square yards, acres, and hectares.
- **Weight** supports grams, kilograms, ounces, and pounds.
- **Volume** supports cubic feet, cubic metres, litres, millilitres, gallons, and fluid ounces.

Unqualified `gallon` and `fl oz` use UK imperial measures. Use `US gallon` or `US fl oz` for US measures. Use `oz` for weight. Enter a bare measurement such as `1'6"` to see its usual conversions. Adjust displayed rounding in Settings.

## Furniture Dimensions Library

1. Click the **sofa icon** in the pet menu, or type or say a search such as “king bed,” “dining table,” or “office desk.” Select **Open Furniture Library** from the quick results card for the full window.
2. Search by text or microphone, or browse the 55 offline entries by **Bedroom**, **Living Room**, **Dining**, **Office**, **Kitchen**, **Bathroom**, or **Storage**.
3. Select an item for its plan, available front and side elevations, measurement notes, references, and related items.
4. Switch between **mm**, **cm**, **m**, **in**, **ft**, and **ft + in**. Use **Copy dimensions** to copy the item's measurements in the selected unit.

The library contains standard sizes and approximate planning ranges. Mattress measurements describe the mattress footprint. Check the manufacturer's dimensions for a specific product.

## Room Planner

Click the **floor plan icon** in the pet menu or choose **Room Planner** from the tray. Set a **Room name**, **Measurement unit**, and **Default room height**, then choose **Apply room settings**. New rooms start at **2700 mm** high. Enter lengths such as `14 ft`, `150 cm`, or `5'6"`. Plain numbers use the selected unit, and switching display units preserves the geometry.

### Manual measurements

1. Choose **Manual measurements** and enter a wall length.
2. Press an arrow while the length field is focused, or click a direction button. With **Direction keys in wall length** enabled, **→** is 0°, **↑** is 90°, **←** is 180°, and **↓** is 270°. Each wall starts at the previous endpoint.
3. For a diagonal, choose **Custom angle** under **Preview direction**, enter the angle, and check the dashed preview. Select **Add wall** to confirm.
4. For an open outline, review the suggested distance and direction under **Close room**. Confirm the suggested final wall, or enter it yourself.

To try a rectangle, set the room height to `10 ft` and add **14 ft right**, **12 ft down**, **14 ft left**, and **12 ft up**. In feet, the planner shows a **52 ft** perimeter, **168 sq ft** floor area, and **520 sq ft** gross wall area.

Select a wall in the plan or **Walls** list to rename it, change its length or direction, override its height, enter separate start and end heights for a sloped wall, or change its inclusion in the selected gross area. Select **Save wall** to apply the edits. When an endpoint moves, the connected walls after it move with it and preserve their lengths and directions. Review the closing gap and geometry warnings after editing. Floor area appears once the outline is valid and closed.

### Drawing workspace

| Control | How to use it |
| --- | --- |
| **Draw wall** · **L** | Click to set the first start, then click or drag to set the endpoint. Later walls start at the current endpoint. Enter exact dimensions in the draft form or accept the preview. |
| **Draw rectangle** · **R** | Start from an empty room, drag between opposite corners, enter the exact width and length, and confirm. |
| **Select** · **V** | Select walls or vertices to edit. Select architectural elements to inspect them. |
| **Delete wall** | Choose the delete tool, then select a wall. If it has attached elements, DeskPup asks before detaching them. Use the element list to reattach or delete those items. |
| **Ortho** · **O** | Constrain drawn walls to horizontal or vertical directions. Turn it off for diagonals. |
| **Snap to vertices and alignments** | Use alignment guides while drawing. If a snap differs from an exact value you enter, review the choice in the draft form. |
| **Snap to grid** | Align eligible draft points to the visible grid. |
| **Hand** · **H** | Drag to pan. Use the mouse wheel or **+ / −** to zoom. Use the pan arrows for step-by-step movement. **Fit to view** restores automatic framing. |

Use **Ctrl+Z** to undo and **Ctrl+Y** or **Ctrl+Shift+Z** to redo. Use **Esc** to cancel a draft. **Delete** removes the selected wall or element when focus is outside a text field. **Reset room** clears the room after confirmation and can be undone.

### Architectural elements

Open **Architectural elements** and choose a tool. Hover near a wall, corner, or interior position to see a placement preview. Click to set the provisional position, enter exact measurements, and select **Confirm placement**.

| Tool | Placement and properties |
| --- | --- |
| **Pillar** | Choose a corner, wall-attached, or standalone pillar. Set width, depth, and height. Corner pillars fit convex 90° corners. Wall-attached pillars use a wall offset. Standalone pillars use room-relative coordinates, support rotation, and require a valid closed room. |
| **Door** | Attach to a wall. Set width, height, offset, and bottom elevation. Choose a hinge side, inward or outward opening, swing angle, and a single or double leaf. Choose **Non-swing** for a plain opening. |
| **Window** | Attach to a wall. Set width, height, offset, and sill height. Enter reveal depth when known. The top elevation is calculated from the sill and height. |
| **Beam** | Choose wall-attached or ceiling-spanning. Set length, depth, height, and bottom elevation or ceiling clearance. Ceiling-spanning beams use room-relative coordinates and rotation. |
| **Niche** | Attach to a wall. Set width, height, offset, bottom elevation, and recess depth. Known wall thickness is needed to validate the full recess depth. |
| **Projection** | Attach an inward projection to a wall. Set its width, depth, height, offset, and bottom elevation. |

Choose **Measure from** for offsets relative to either end of a wall. Select an element on the plan or in the list to rename it, edit measurements, change an eligible attachment, duplicate it at a new position, or delete it. In **Select** mode, drag an element to preview a move and save to apply it. Press **Esc** to cancel.

### Wall elevation and coverage

1. Select a wall and choose **View elevation**, double-click the wall, or open **Wall elevations** from the header. Switch walls with **Previous**, **Next**, the wall dropdown, or the miniature floor plan. The wall's starting vertex is shown at the left.
2. Select an element to see its dimensions, offset, floor or sill height, ceiling clearance, and depth where available. Edit exact values in the properties form. Drag attached elements horizontally, or vertically when they have an explicit height, then choose **Confirm move**. Invalid moves leave the previous position in place.
3. Use the mouse wheel or **+ / −** to zoom, **Pan** to move the view, and **Fit to view** to reset framing. Toggle **Dimensions**, **Grid**, and **Snap** as needed.
4. Enable **Coverage preview** to see coverage states. Use the **Surface inspector** to include or exclude the original wall and eligible element faces. Select a face to see its diagram and available dimensions. Inspect standalone pillars from the element list. The inspector identifies openings, concealed faces, and unresolved surfaces.

The floor plan and elevations share one room and undo history. Gross wall area comes from the original wall boundaries, before opening deductions or additional face areas. Coverage in 1.2.0 is a configuration preview. Room plans and undo history are held in memory for the current app session.

## Tray menu and settings

Right-click the DeskPup icon to **Show or Hide DeskPup**, open **Type a calculation** or **Room Planner**, copy from **Recent answers**, open **Settings**, toggle **Start with Windows**, or **Quit**.

| Settings section | How to use it |
| --- | --- |
| **Answers** | Choose 0–4 decimal places and how long the answer bubble stays visible. |
| **Pet** | Pick **Duster**, **Biscuit**, or a custom pet and set its size. **Open pets folder** opens the custom pet location. **Refresh list** checks for newly added pets. |
| **Microphone** | Select **Test microphone** and speak. A moving level meter confirms audio input. Check Windows microphone permissions if input is blocked. |
| **Hotkeys** | Click the **Type** or **Voice** field and press a new shortcut. Choose another combination if Windows reports a conflict. |
| **System** | Toggle **Start with Windows** to open DeskPup when you sign in. |
| **Recent answers** | Click one of the last 20 saved answers to copy it. |

### Add a custom pet

1. Choose **Settings → Open pets folder** and create a folder for your pet inside `%APPDATA%\DeskPup\pets`.
2. Add at least `idle_1.png`. Use consecutive filenames for animation frames. Optional sets start with `listening_1.png`, `thinking_1.png`, `answering_1.png`, and `confused_1.png`. Missing sets use idle frames.
3. Optionally add a `pet.json` with a name, frame rate, and scale. An example is `{ "name": "Mochi", "fps": { "idle": 3, "answering": 8 }, "scale": 1 }`.
4. Choose **Refresh list**, then select your pet. Transparent PNGs work well.

## Updates and fixes

| Update | What changed |
| --- | --- |
| **1.2.0 · Room Planner** | Added room geometry and live manual construction, exact drafting with snapping, architectural element editing, interactive elevations, and per-face wallpaper coverage. |
| **1.2.0 · Editing fixes** | Fixed the drawing reset confirmation race, removed floating-point display noise from wall-end offsets, and restored move confirmation after an elevation drag. |
| **Furniture lookup** | Added 55 local entries, category filters, typed and voice search, dimension copying, schematic views, and measurement notes. |
| **Expanded conversions** | Added yards, miles, square inches, square yards, acres, hectares, weights, and liquid volumes, including separate UK and US measures. |
| **Voice and OCR fixes** | Improved unit cleanup so “m. m.” resolves to millimetres and “m.” to metres. Corrected transcripts such as “feed” for feet. Improved recognition of architectural marks in snips and bundled the OCR runtime files for offline use. |
| **Desktop tools** | Added customizable hotkeys, saved answer history, startup settings, and custom pet animations. Duster is the default pet and Biscuit is also included. |

The 1.2.0 build passed **75 automated tests** and the Electron Room Planner smoke test. The Windows installer and packaged files were verified. See the [development history](PROGRESS.md) for phase-by-phase notes.

## Build from source

DeskPup uses Electron with plain HTML, CSS and JavaScript. The calculator uses math.js, OCR uses Tesseract.js, voice input uses Vosk, and Room Planner views use SVG.

```powershell
npm ci
npm start
```

Run tests with `npm test`. On Windows, run `npm run dist` to build the x64 NSIS setup in `dist/`. Settings, recent answers, and custom pets are stored under `%APPDATA%\DeskPup`.
