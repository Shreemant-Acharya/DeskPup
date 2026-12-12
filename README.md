# DeskPup

<img src="assets/icon.png" alt="Duster, the DeskPup desktop pet" width="76" height="76">

DeskPup is a free, offline Windows desktop pet for anyone working with metrics and measurements. Use it to calculate and convert dimensions, read a screen snip, look up furniture sizes, and turn room measurements into plans, elevations, and wallpaper material estimates.

**Current Windows build · 1.3.0 · x64**

[Install](#install) · [Calculator](#calculator-and-conversions) · [Furniture library](#furniture-dimensions-library) · [Room Planner](#room-planner) · [Settings](#tray-and-settings) · [Release history](#release-history) · [Build from source](#build-from-source)

## Install

1. Run **DeskPup-Setup-1.3.0.exe** and follow the setup prompts. The installer is unsigned, so Windows may display an unknown-publisher prompt.
2. Open **DeskPup** from the Start menu or the desktop shortcut. Click the pet for **Type**, **Voice**, the **Furniture Dimensions Library**, and **Room Planner**. Right-click the DeskPup tray icon for Settings, recent answers, and window controls.
3. Drag the pet to move it. DeskPup remembers its position.

Check [GitHub Releases](https://github.com/Shreemant-Acharya/DeskPup/releases) for published downloads. To uninstall, open **Windows Settings → Apps → Installed apps → DeskPup → Uninstall**. A local build puts the installer in `dist/`. See the [1.3.0 release notes](RELEASE_NOTES.md) for the installer checksum and verification details.

## Calculator and conversions

| How to work | What to do |
| --- | --- |
| **Type** | Choose **Type** or press **Ctrl+Shift+Space**. Enter a calculation or conversion and press **Enter**. |
| **Voice** | Choose **Voice** or press **Ctrl+Shift+M**. Say “thirty feet to millimetres,” then pause or press the shortcut again. DeskPup fills in the recognized text and calculates the result. Edit the transcript and press **Enter** to correct it. Press **Esc** to cancel listening. |
| **Screen snip** | Capture a measurement with **Win+Shift+S**. Paste it into **Type** with **Ctrl+V**, review the recognized text, add a target unit if needed, and press **Enter**. You can mix typed text and snips. |
| **Copy and reuse** | Click an answer to copy it. Use **↑** and **↓** in **Type** to recall questions, or open **Recent answers** to copy a saved result. |

| Supported measurements | Examples |
| --- | --- |
| **Arithmetic and mixed lengths** | `2400 / 3`, `5'3" to mm`, `2400 mm + 3'6" to mm` |
| **Length** | mm, cm, m, km, inches, feet, yards, miles. Try `3 yards to metres`. |
| **Area** | Square mm, cm, m, in, ft, and yd, plus acres and hectares. Try `12.5 ft × 10 ft` or `1 acre to square yards`. |
| **Weight** | Grams, kilograms, ounces, and pounds. Try `2 pounds to kg`. |
| **Volume** | Cubic feet, cubic metres, litres, millilitres, gallons, and fluid ounces. Try `1 US gallon to litres`. |

`Gallon` and `fl oz` default to UK imperial units. Use `US gallon` or `US fl oz` for US liquid units and `oz` for weight. Enter a bare dimension such as `1'6"` for common conversions. The bundled voice model may take a moment to load on first use. Calculator, OCR, and speech recognition run on the device.

## Furniture Dimensions Library

Click the **sofa icon**, or type or say a search such as “king bed,” “dining table,” or “office desk.” Choose **Open Furniture Library** from the quick results card to open the full library.

- Search or browse 55 offline entries across Bedroom, Living Room, Dining, Office, Kitchen, Bathroom, and Storage.
- Open an item to see its plan, available front and side elevations, measurement notes, references, and related items.
- Switch between mm, cm, m, in, ft, and ft + in. Choose **Copy dimensions** to copy the selected size in the chosen unit.

The library gives standard sizes and planning ranges. Use the manufacturer’s dimensions when specifying a particular product.

## Room Planner

Open **Room Planner** from the floor-plan icon or the tray. Layout, elevations, area calculations, and exports use the same saved room geometry. The default room height is **2700 mm**. Plain measurements use the selected unit. Enter explicit values such as `14 ft`, `150 cm`, or `5'6"` to mix units within a room. Changing the display unit preserves physical dimensions.

### Create or edit a layout

**Manual measurements**

1. Set the room name, unit, and height, then choose **Apply room settings**.
2. Enter a length and click a direction arrow. With **Direction keys in wall length** enabled, you can press **→**, **↑**, **←**, or **↓** in the field for 0°, 90°, 180°, or 270°. Each wall starts at the previous endpoint.
3. Choose **Custom angle** to preview a diagonal wall. Review the dashed preview and select **Add wall** to confirm it.
4. For an open outline, review the suggested closing distance and angle, then confirm **Close room** or enter the final wall yourself.

**Drawing Workspace**

| Tool | How to use it |
| --- | --- |
| **Select** · **V** | Select walls, vertices, or architectural elements. |
| **Draw wall** · **L** | Set the start and endpoint with clicks or a drag. Enter exact dimensions before committing a draft. |
| **Draw rectangle** · **R** | On an empty plan, drag between corners and enter the exact width and length. |
| **Delete wall** | Choose the delete tool, then select a wall. |
| **Ortho** · **O** | Constrain walls to horizontal and vertical directions. Turn it off for diagonals. |
| **Snap** | Snap to vertices, alignments, or the grid. If a snap and an exact entry differ, choose which value to use. |
| **Hand** · **H** | Drag to pan. Use the mouse wheel or **+ / −** to zoom, and **Fit to view** to restore automatic framing. |

Select a wall in the plan or **Walls** list to edit its name, length, direction, or coverage. Enter a height override or separate start and end heights for a sloped wall, then select **Save wall**. Connected walls after an edited endpoint translate while retaining their lengths and directions. The planner shows any resulting gap or geometry issues. The floor area becomes available when the outline is valid and closed.

Use **Ctrl+Z** to undo and **Ctrl+Y** or **Ctrl+Shift+Z** to redo. Use **Esc** to cancel a draft. **Delete** removes the selected item when focus is outside a text field. DeskPup asks how to handle attached elements before removing their wall. **Reset room** asks for confirmation and can be undone.

### Architectural elements and elevations

Open **Architectural elements**, choose a tool, and click the desired wall, corner, or interior location. Review the preview, enter the dimensions and placement, and confirm.

| Element | Available settings |
| --- | --- |
| **Pillars** | Corner, wall-attached, or standalone. Set width, depth, and height. Corner pillars use convex 90° corners. Standalone pillars use room-relative coordinates and rotation. |
| **Doors** | Set width, height, position, hinge, swing direction and angle, and single or double leaves. A plain opening is available. |
| **Windows** | Set width, height, position, sill height, and reveal depth when known. |
| **Beams** | Choose wall-attached or ceiling-spanning. Set size and bottom elevation or ceiling clearance. |
| **Niches and projections** | Attach to a wall and set width, depth, height, offset, and bottom elevation. Recesses with uncertain depth are flagged in coverage results. |

Use **Measure from** to measure an offset from either wall end. Select a placed element to edit or duplicate it, change its attachment, or delete it. In **Select** mode, drag an element to preview a move before saving.

To see an elevation, double-click a wall or choose **View elevation**. Switch walls with the wall selector, navigation buttons, or miniature plan. Turn on **Dimensions**, **Grid**, **Snap**, or **Coverage preview** as needed. Use the **Surface inspector** to see individual faces and adjust wallpaper inclusion. Attached elements can be repositioned in the elevation and confirmed before their new position is saved.

### Wallpaper coverage and cost

Expand **Calculation summary**, **Wall-by-wall breakdown**, or **Element and face breakdown**. These views show original wall area, openings, concealed regions, exposed architectural faces, excluded areas, and the final selected net area. Shared deductions count once. Use the surface controls to include or exclude eligible walls and faces.

Enter **Price per sq ft (₹)** to calculate the estimated wallpaper material cost using the full net selected area in square feet. Open outlines, unresolved geometry, and uncertain recess dimensions are flagged. A final estimate is available when coverage is complete.

**Example:** A 14 ft × 12 ft room at 10 ft high has a **52 ft perimeter**, **168 sq ft floor area**, and **520 sq ft gross wall area**. A 3 ft × 7 ft door and a 5 ft × 4 ft window leave **479 sq ft** of selected wallpaper coverage. At ₹100 per sq ft, the material estimate is **₹47,900**.

### Reference images

1. In **Drawing Workspace**, expand **Reference image**. Choose a PNG, JPEG, WebP, or supported BMP, or drop or paste the image.
2. Choose **Calibrate Scale**. Mark two points a known distance apart and enter the distance. Use **Verify Measurement** on a separate known distance to check the scale.
3. Adjust visibility, opacity, rotation, or position. Lock the layer before tracing with the ordinary wall and element tools.

### Save, recover, and export

- **Project → Save Project** writes a portable `.deskroom` file. It includes the room, architectural elements, coverage settings, wallpaper rate, notes, and any embedded calibrated reference image.
- **Open Project** and **Recent Projects** restore the project and recalculate its results. Reopened projects start with a fresh undo history. **Save As** creates a separate copy.
- An unexpected exit can leave an autosave. **Recover** opens the last completed snapshot as an unsaved copy and preserves the manual save.
- **Export Project** creates a configurable A4 PDF in portrait or landscape, a **2400 × 1600** floor-plan PNG, or separate wall elevation PNGs. Choose report sections such as elevations, the element and surface breakdown, the estimate, reference image, and project notes. Floor plans fit the room independently of your current zoom.

Use **Ctrl+N**, **Ctrl+O**, **Ctrl+S**, and **Ctrl+Shift+S** for New, Open, Save, and Save As.

### Text and voice commands

Open **Room Planner Assistant** or enter a command in the pet’s **Type** box.

| Command | What it does |
| --- | --- |
| `Create a rectangular room that is 14 feet wide, 12 feet long and 10 feet high` | Creates the example room in an empty project. |
| `Add a centered door on Wall A, 3 feet wide and 7 feet high` | Places a centered door with exact dimensions. |
| `Add a centered window on Wall C, 5 feet wide and 4 feet high, with a sill height of 3 feet` | Places a window and sets the sill height. |
| `Set wallpaper price to ₹100 per square foot` | Sets the material rate. |
| `Calculate the wallpaper cost` | Shows the current coverage and material estimate. |
| `Show Wall A's elevation` | Opens the elevation for Wall A. |
| `Save this project` or `Export the estimate as PDF` | Opens the usual project or export workflow. |

DeskPup asks for missing measurements or ambiguous targets. Chain wall drawing and closure commands with “then” to undo the sequence as one change. Use **Microphone** for offline input. Review or correct Room Planner transcriptions before running them. Text commands remain available when microphone access is unavailable.

## Tray and settings

Right-click the tray icon to show or hide the pet, open its tools, view recent answers, change settings, start with Windows, or quit. In **Settings**, choose the answer precision and display time, change hotkeys, test the microphone, and select Duster, Biscuit, or a custom pet.

To add a pet, choose **Open pets folder** and add a subfolder containing `idle_1.png`. You can add numbered animation frames such as `idle_2.png` and optional `listening_1.png`, `thinking_1.png`, `answering_1.png`, and `confused_1.png` sets. An optional `pet.json` sets the display name, animation speeds, and scale. Choose **Refresh list** to pick the new pet.

## Release history

| Update | Highlights |
| --- | --- |
| **1.3.0 · Complete Room Planner workflow** | Final net coverage by wall and face, INR wallpaper material estimates, calibrated image tracing, portable projects and crash recovery, PDF and PNG export, and shared text and offline voice commands. |
| **1.3.0 · Polish and fixes** | Canvas-first drawing on narrow windows, clearer keyboard focus and project-menu dismissal, improved labels, complete door swings in exported plans, better PDF page breaks, more efficient snapshot reads, and microphone access limited to DeskPup’s audio-enabled windows. |
| **1.2.0 · Room Planner foundation** | Manual and pointer drawing, exact snapping, irregular rooms, architectural elements, interactive wall elevations, and coverage controls. Fixed drawing reset confirmation, wall-end precision, and elevation move confirmation. |
| **Earlier improvements** | Added the offline furniture library, expanded imperial and metric conversions, improved voice and OCR recognition of units and measurement marks, and added Duster, saved answers, custom pets, and configurable hotkeys. |

All **114 automated tests** and both Electron verification suites passed for 1.3.0. Checks included six reference projects, abrupt-exit recovery, export output, and the packaged Windows installer. See the [release notes](RELEASE_NOTES.md) and [development history](PROGRESS.md).

## Build from source

DeskPup uses Electron with plain HTML, CSS, and JavaScript. Calculations use math.js, OCR uses Tesseract.js, offline voice uses Vosk, and the Room Planner uses SVG.

```powershell
npm ci
npm start
npm test
```

On Windows, use `npm run dist -- --publish never` to build the x64 NSIS installer in `dist/`. Run the desktop and recovery suites with `.\node_modules\.bin\electron.cmd tests/roomPlanner.electron.js` and `.\node_modules\.bin\electron.cmd tests/roomRecovery.electron.js`. Settings, answer history, custom pets, and recovery snapshots are stored locally in the app’s data folder.

## macOS development preview

Phase 8 targets Apple Silicon and Intel Macs running macOS 13 or later. Native verification and distribution builds are pending. Windows x64 1.3.0 remains the current installer. See [platform compatibility and build instructions](PLATFORM_COMPATIBILITY.md#phase-8-development-builds).
