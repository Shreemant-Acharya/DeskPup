# DeskPup — Progress

## Phase 1 — Pet, typed input, calculator, bubble, tray ✅ (2026-12-04)

Done:
- Pet window: frameless, transparent, always on top (`screen-saver` level, re-asserted on blur), skips the taskbar, and lets clicks through except over the pet, buttons and bubble.
- Drag the pet anywhere; it stays on screen and its position is remembered.
- Default pet "Biscuit", an original 64×64 pixel-art white Labrador puppy, shown pixelated at 2× by default. `node tools/make-pet.js` draws it pixel by pixel in code and writes:
  - Frames: idle ×6 (breathing bob, tail wag, blink), listening ×4 (perked ears, head tilt, sound waves), thinking ×4 (eyes up, "…" dots), answering ×4 (happy eyes, tongue out, fast wag) and confused ×4 (head tilt, "?").
  - The app and tray icons, plus preview sheets in `tools/out/`.
  - Look: creamy fur in cream shading, darker cream floppy ears, dark-brown outline, red collar with a gold tag, and a soft shadow.
- Click the pet for ✏️ Type / 🎤 Voice; Esc or clicking again hides them.
- Type mode: Enter solves; ↑/↓ browse the last 20 entries (this session only).
- Parser and solver (`src/core/`, math.js):
  - Units: mm, cm, m, in, ft, feet-and-inches, architect notation.
  - Areas (`12.5 ft x 10 ft`), plain arithmetic, and number words.
  - Decimals only; trailing zeros dropped.
- Answer bubble:
  - Big main result plus the same value in other units.
  - Click a value to copy it.
  - Fades after the timeout; hovering keeps it open.
  - Errors show a confused face and a hint.
  - Sits right of the pet, or left when there's no room.
- Hotkeys: Ctrl+Shift+Space (Type) and Ctrl+Shift+M (Voice); both can be changed in Settings.
- Tray menu: Show/Hide, Type a calculation, Settings…, Start with Windows, Quit.
- Settings window: decimals (0–4), bubble timeout, pet size, hotkeys, Start with Windows.
- Tests: `npm test`, 12/12 pass (at the time); all the spec's example answers match.

## Phase 2 — Paste a snip, read it with OCR ✅ (2026-12-04)

Done:
- Paste a screen snip (Ctrl+V) into the Type box. It is read offline by tesseract.js in the main process. The worker, WASM core and `eng.traineddata` all come from `node_modules`, so nothing is downloaded.
- **Pasting never solves by itself.** The text that was read goes into the box at the cursor; until it is ready, a `[reading snip N…]` placeholder holds its place. The box stays open and focused, with the cursor at the end.
- A small thumbnail of each snip sits above the box. Hover it to see "Read as: …", or press × to remove it. Removing a snip that is still being read cancels it; text that was already read stays in the box.
- Text and snips can be mixed in any order, e.g. paste `1'6"` then type ` to cm`, or type `to mm ` then paste. Several snips in a row are fine.
- **Only Enter solves.** If a snip is still being read, Enter waits for it (the thinking face shows meanwhile).
- Queries can name the unit first: `to mm 1'6"` works the same as `1'6" to mm`.
- A bare measurement with no target unit (e.g. `1'6"`) shows the usual result in all units: ft · in · mm · cm (and m).
- If the clipboard holds both text and a picture (Excel does this), the text is pasted.
- If a snip can't be read, its thumbnail gets an orange border and the bubble says "type it in instead".
- How the reading works:
  - `renderer/prep.js` scales the text to about 40 px tall and turns it into black on white, so dark-mode snips work too.
  - The legacy Tesseract engine is used because it keeps the ' and " marks.
  - A lowercase-only character whitelist is applied.
  - `src/core/ocrText.js` then cleans up the text, e.g. `1i6"` becomes `1'6"` and `12.5ftx10ft` becomes `12.5 ft x 10 ft`.
- `build.asarUnpack` keeps tesseract's files outside the archive so the installed app can use them.
- Tests: `npm test`, 16/16 pass. A hidden-window end-to-end check covered paste then type, type then paste, two snips in a row, Enter on a bare measurement, and × while a snip is still being read.

## Phase 3 — Offline voice input ✅ (2026-12-04)

Done:
- Voice runs on vosk-browser (WASM in a worker) with the bundled `assets/models/vosk-model-small-en-in-0.4`. The model is served to the page by the app's own `deskpup://` protocol. There are no native bindings, no Web Speech API and no network.
- **Starting and stopping:**
  - Start with the 🎤 menu button or **Ctrl+Shift+M**. Either one stops it again, and so does **Enter** ("that's all").
  - It stops by itself after about 1.5 s of quiet, after 7 s if nothing was heard, or after 15 s in all.
  - **Esc** cancels and puts the box back as it was.
- **While listening**, the box has a pulsing red outline and the pet shows its listening face. Words appear live as they are recognised.
- **Same flow as snips:**
  - The recognised text goes into the box at the cursor, with spoken numbers shown as digits: "fifteen hundred m. m. to feet" becomes `1500 mm to feet`.
  - It is then solved automatically and the text is left selected.
  - If it misheard, edit the text and press Enter to solve again. If a snip is still being read, it waits for Enter instead of solving.
- The recogniser is limited to a grammar of calculator words (numbers, operations, units). This is in `src/core/voiceText.js`.
- `cleanVoice` fixes the model's quirks:
  - Letter-by-letter abbreviations: "m. m." becomes mm and "c. m." becomes cm.
  - "feed" becomes feet.
  - "two" after a unit becomes "to", except in a measurement like "five feet two inches to mm".
- **Errors** show the confused face and a hint:
  - Mic blocked: "allow it in Windows Settings › Privacy › Microphone".
  - No mic found.
  - "Didn't catch that — try '1500 mm to feet'".
- The first use loads the model (about 4–5 s, "Loading voice model…"). After that it starts instantly.
- `build.asarUnpack` includes `assets/models/**`.
- **Tests:**
  - `npm test`: 22/22 pass.
  - A hidden-window end-to-end check fed recorded speech through a stubbed microphone:
    - "5 feet 3 inches to millimeters" gave 1600.2 mm.
    - "1500 mm to feet" gave 4.92 ft.
    - "12.5 feet by 10 feet" gave 125 sq ft.
    - Esc mid-speech restored the box, clicking again stopped it, and a blocked mic showed the hint.

## Phase 4 — Polish, custom pets, settings, history, installer ✅ (2026-12-04)

Done:
- **Pet animations polished.** Idle is now 6 frames. Each mood has its own speed.
- **Custom PNG pets** live in `%APPDATA%\DeskPup\pets\<name>\`:
  - `idle_1.png…` is required.
  - `listening_`, `thinking_`, `answering_` and `confused_` frames are optional; any that are missing fall back to idle.
  - An optional `pet.json` sets `name`, `fps` (a number or one per mood) and `scale` (0.5–2).
  - Settings has a pet dropdown, ↻ Refresh list and Open pets folder.
- **Settings window:**
  - Decimals and bubble timeout.
  - Pet and size.
  - Test microphone.
  - Hotkeys.
  - Start with Windows.
  - Recent answers.
- **History:**
  - The last 20 answers are saved to `%APPDATA%\DeskPup\history.json`.
  - They are shown under the tray's **Recent answers**; click one to copy it.
- **Position** is remembered and clamped to a visible screen.
- **Start with Windows** uses the HKCU Run key (`app.deskpup.desktop`), which points at the installed exe.
- **Icon:** the puppy's face is used for the installer, the app exe, the tray and the Start menu / desktop shortcuts.
- **Installer:**
  - NSIS per-user, x64, unsigned.
  - Output: `dist\DeskPup-Setup-1.0.0.exe`.
  - Installs to `%LOCALAPPDATA%\Programs\DeskPup`.
- **Offline bundling:** asarUnpack covers:
  - tesseract.js, tesseract.js-core and every one of their dependencies (only half were unpacked at first, so the worker crashed in the installed app).
  - `eng.traineddata`.
  - The Vosk model and vosk-browser.
- **OCR hardening:**
  - 30 s timeout.
  - Clean worker shutdown.
  - `e o h` added to the whitelist.
  - "f86t" and similar misreads become `feet`.
- **README.md:** a one-page guide for her, covering install (with the SmartScreen "More info → Run anyway" steps), usage, the tray, settings and custom pets.
- **Tests:** `npm test` passes 22/22.
- **Checks on the installed app**, with network blocked and every request logged; 0 network requests were made:
  - Typed:
    - `5'3" to mm` gave 1600.2 mm.
    - "fifteen hundred mm to feet" gave 4.92 ft.
  - Snips:
    - `1500 mm to feet` gave 4.92 ft.
    - `1'6" to cm` gave 45.72 cm.
    - `12.5 ft x 10 ft` gave 125 sq ft.
  - Voice: "1500 mm to feet" gave 4.92 ft.
  - A custom PNG pet folder swapped the pet.
  - Pet, Start with Windows and window position all persisted across a restart.
- **Not literally done:**
  - Wi-Fi was not switched off; a dead proxy plus network logging stood in for it.
  - The PC was not rebooted; the Run registry entry was checked instead.
  - Both still need a real check.

## Phase 5 — Duster, the new default pet ✅ (2026-12-05)

Task: see `DUSTER.md` (moved from `dist/` so it is kept in git).

- [x] **Step 1: shared helpers.**
  - `tools/pixel.js` holds what both pet generators share: shape masks, layering, rotation, the PNG/ICO encoder, and the frame/icon/preview writers.
  - `tools/make-pet.js` now draws only Biscuit. It writes to `assets/pets/biscuit/`; `--icons` also writes the app icons from Biscuit's face. Its frames and icons came out byte-identical to before.
  - The app has two built-in pets: `default` = Duster (`assets/pets/duster/`) and `@biscuit` = Biscuit. Biscuit is used if Duster's frames are missing. Settings that say `pet: "default"` will switch to Duster.
- [x] **Step 2: Duster's idle frames.**
  - `tools/make-duster.js` draws him in code, sitting in a 3/4 view and facing right, and writes to `assets/pets/duster/`.
  - Look: glossy black fur in 4 tones with blue-grey curl shine, a bumpy curly outline, a long wavy ear down to the chest, a grizzled grey muzzle and chin, brown half-lidded eyes with a white glint, a big black nose, a red collar with a silver clip, grey-tipped paws, a light-grey outline and a soft shadow.
  - Idle has 6 frames: a breathing bob (the heavy ear lags a frame behind), a lazy tail-stub wag and a slow blink.
- [x] **Step 3: the other moods** (4 frames each).
  - Listening: ears lifted a little, head tilted toward the sound, blue sound waves and a small bob.
  - Thinking: eyes looking up-left, up and up-right, with "…" dots that build up one at a time.
  - Answering: happy closed eyes, an open grin with a pink tongue, a fast tail wag and a bounce.
  - Confused: one eye wide and one squinting, a small "o" mouth, the head tilted the other way and a yellow "?".
- [x] **Step 4: icons from Duster's face.** `node tools/make-duster.js --icons` writes `assets/icon.png`, `tray.png` and `icon.ico` (used by the app, the tray and the installer). They show his head with open eyes, a grey muzzle, his tongue out and the red collar. `make-pet.js` writes Biscuit's icons only when given `--icons`.
- [x] **Step 5: rebuild Setup.exe.**
  - `dist\DeskPup-Setup-1.0.0.exe` was rebuilt (about 182 MB) and installed over the old version with `/S`.
  - The installed app runs, and its `app.asar` holds both Duster and Biscuit (22 frames + pet.json each).
  - README now introduces Duster and mentions Biscuit as the second built-in pet.
  - Tests: `npm test` passes 22/22.
  - Gotcha: stopping `npm start` from a background shell can leave `electron.exe` running. Because the app is single-instance, the installed DeskPup then exits silently until those processes are killed.

## Phase 6 - Furniture Dimensions Library (Implemented - user confirmed 2026-12-09)

- [x] Added 55 offline catalogue entries across Bedroom, Living Room, Dining, Office, Kitchen, Bathroom and Storage. The catalogue records millimetre dimensions, aliases, regional sizes or planning estimates, reference links and measurement notes.
- [x] Integrated ranked furniture search into typed and Vosk voice input. Valid calculations continue through the existing solver. Furniture searches show a scrollable card and can carry the query into the dedicated library.
- [x] Built the library window with category filters, shared voice controls, detail views, local SVG plans and elevations, related furniture and dimension copying. Unit selection is shared with quick results and defaults to millimetres.
- [x] Ran 30 automated tests for the catalogue, search, formatting and previous features. Verified the quick card, query handoff, unit switching and copying in the desktop development build. Synthetic “Dining table” audio ran through the local recognizer in both windows.
- [ ] Check recognition with the user's microphone and confirm any model-specific dimensions needed for projects. Estimates represent planning dimensions and some cite a reference collection rather than an individual product.

## Phase 7.1 — Room geometry and calculation engine

- Added `src/core/roomGeometry.js` as a standalone CommonJS module. Schema v1 stores the room ID and name, default height, display unit, ordered vertices, wall records, architectural elements and coverage defaults. Each wall links stable vertex IDs and records its derived length and angle, height overrides, element IDs and coverage flag. The element's `wallId` is authoritative, and JSON round-trips rebuild the derived wall fields from the vertex chain and element records.
- Coordinates are millimetres, with X pointing right and Y pointing up. Length inputs accept millimetre numbers, measurement strings such as `"14 ft"` and `"5'6\""`, `{ value, unit }`, or `{ feet, inches }`. Explicit endpoints use millimetres. Positive directions turn counterclockwise from right. The display-unit preference never changes stored geometry. Floor and wall areas use square millimetres internally, with display formatting in sq mm, sq m and sq ft.
- Wall edits return new snapshots. Length and direction edits hold the wall's start fixed and translate the subsequent vertices, preserving the remaining wall vectors and IDs. Removal collapses the removed span, reconnects the suffix and detaches elements from the deleted wall for later reassignment. The terminal vertex has a separate ID, even when its position coincides with the origin, so edits can reopen a room without forcing closure.
- Validation returns structured issues with codes and affected IDs or fields. It uses an absolute distance tolerance of `0.000001 mm` for coincidence, closure and segment tests. Polygon degeneracy uses that tolerance multiplied by half the perimeter as an area threshold. An otherwise valid open outline is an editable draft with a closure warning and a measured gap. A possible closing vector is a suggestion only. Floor area is available for valid closed polygons.
- Added perimeter, bounds, individual wall areas, gross and selected wall totals, and floor area. Walls inherit the room height or use a custom height. Each slope endpoint can override that height independently. The engine supports one straight-segment boundary per room and preserves architectural element records for later calculations. Gross areas use full wall faces.
- Verification: `npm test` passed 46 tests, including 16 new geometry tests and the existing calculator, furniture library, OCR cleanup and voice tests. The 12 × 10 ft room returned 44 ft perimeter, 120 sq ft floor and 440 sq ft gross walls. The L-shaped room returned 54 ft perimeter, 157.5 sq ft floor and 540 sq ft gross walls. The 4 m sloping wall returned 12 sq m.

## Persistent development recovery

- Added root project instructions for continuous checkpointing, safe recovery, startup verification, and the `Start` workflow.
- Added `CHECKPOINT.md` and its atomic PowerShell writer. The checkpoint records the latest operation and exact recovery step, and the handoff points to the current workflow.
- Verified checkpoint creation, replacement and preservation under a simulated file lock. The full suite passed 46/46, and the DeskPup development window opened with `npm start`.

## Phase 7.2 — Manual Room Builder and Real-Time Preview

- User confirmed that Phase 7.2 was implemented and tested successfully before authorizing Phase 7.3.

- Added the Room Planner icon to the pet tools menu and a Room Planner entry to the tray menu. The resizable window is reused when already open. The pet menu also supports keyboard activation.
- Added directional wall entry, mixed units, custom angles, dashed draft previews, wall selection and editing, confirmed closure, undo and redo, and reset confirmation. Confirmed operations delegate to the Phase 7.1 geometry engine through a window-scoped IPC session.
- Added a proportional SVG plan with labels, validation highlights, a grid, start and endpoint markers, fit-to-view, manual zoom and pan, light and dark themes, and a stacked layout at narrow widths. Confirmed wall quantities and closure status update as walls are added or edited.
- A room and its undo history live in memory for the current DeskPup process. They survive closing and reopening the planner window within that process. Room saving and design tools beyond manual layout are outside this phase.
- Verification: `npm test` passed 54/54, including all 46 previous tests. `.\node_modules\.bin\electron.cmd tests/roomPlanner.electron.js` passed in an isolated profile. It checked both reference room totals, the menu and singleton window, calculator and furniture, draft SVG and focus, editing and history, unit conversion, theme palettes and resizing. The normal `npm start` build opened the planner and accepted a native Right Arrow wall entry. The window was left open with the test wall undone.

## Phase 7.3 — Interactive Mini Drawing Workspace (user confirmed 2026-12-10)

- Added Manual Measurements and Drawing Workspace modes over the same room and undo history. Drawing tools cover selecting walls and vertices, drawing connected walls, creating a rectangle in an empty room, deleting walls, panning, zooming and fitting the plan.
- Pointer gestures use the existing SVG view. A dashed proposal gives approximate measurements and an exact entry form for length, rectangle dimensions or diagonal angle. Ortho defaults to on. Vertex, alignment and optional grid snapping use the viewport, and an exact value that conflicts with a snap can be confirmed separately. Closing the boundary requires confirmation and engine validation.
- The geometry engine accepts confirmed drawing operations over the same scoped IPC session used by manual entry. Rectangle creation is a single undo step. The renderer keeps provisional geometry separate from confirmed walls and reserves an SVG layer for later architectural elements.
- Verification passed 61/61 Node tests and two consecutive Electron smoke runs. Automated tests matched rectangle and L-shaped measurements across manual, drawing and mixed inputs. The Windows development build accepted a native drag and exactly 12 ft 6 in (3810 mm), then undo removed the test wall. Drawing Workspace was left open on the empty room.
- Rooms and undo history remain session-local. Windows was verified. The drawing implementation uses Electron, browser and JavaScript APIs without a platform-specific dependency, and macOS execution is still untested.


## Phase 7.4 — Architectural Elements (user confirmed 2026-12-10)

- Added corner, wall-attached and standalone pillars, doors, windows, wall-attached and ceiling-spanning beams, niches and wall projections. The architectural tools provide snapped hover proposals, exact placement, canvas and list selection, drag previews, duplication, deletion and shared undo and redo.
- Elements use millimetres, stable attachments, room-relative coordinates, and coverage choices by face. Editing walls updates attached positions and reports conflicts. Deleting a wall with affected attachments requires confirmation to detach them for reassignment or deletion.
- The SVG uses separate symbol, overhead, annotation, handle and preview layers. Door symbols interrupt the visible wall stroke. Confirmed perimeter, floor and gross wall area still use the original boundary.
- Verification passed 69/69 Node tests and the isolated Electron smoke test. The smoke test placed the seven reference elements in a 14 ft × 12 ft room at 10 ft height, checked SVG dimensions and the original totals of 52 ft perimeter, 168 sq ft floor area and 520 sq ft gross wall area, and exercised history, drag, validation, themes and compact layout.
- Corner pillars require convex right angles. Recess depth is unverified without wall thickness. Open outlines give provisional inward directions and footprint checks. Free elements use the default ceiling height, and doorway collision tests cover the opening itself. Room data and history remain session-local.


## Phase 7.5 — Interactive Wall Elevations (user confirmed 2026-12-10)

- Added a Wall elevation view reached from Creation mode, the wall editor workflow, or by double-clicking a wall. A miniature floor plan, wall picker and Previous/Next buttons navigate by wall ID. The SVG shows proportionate wall height and slope, actual opening positions, architectural details, and dimensions. View controls include cursor zoom, pan, grid and snapping.
- Elevation editing uses the shared element form and undo history. A wall-attached element can be dragged horizontally, and elements with explicit heights also support vertical drag. A drag is provisional until confirmed. Exact edits and attachment validation use the same millimetre model as the floor plan.
- Added a surface inspector with stable face identifiers, dimensions, exposure state and per-face wallpaper coverage. The original wall remains independently selectable. Openings and concealed or unresolved faces are identified. Standalone pillars can be inspected using their own face diagrams.
- Verification passed 75/75 Node tests and the full isolated Electron smoke test, including an eight-element 14 ft × 12 ft reference room at 10 ft height. Original totals remained 52 ft perimeter, 168 sq ft floor area and 520 sq ft gross wall area. Tests covered synchronization, provisional drag, invalid edits, wall height changes, coverage, both themes and compact resizing.
- Coverage is configuration only. Recess depth still needs known wall thickness. Spanning beams appear where their footprints meet the selected wall. A cut through a beam has no separate coverage face, and the room does not model structural support or a three-dimensional ceiling.

- The normal Windows npm start build accepted a native 14 ft test wall. Wall A's 4267.2 mm × 2700 mm elevation and coverage preview were verified and left open for manual testing.


## Windows setup 1.2.0 (2026-12-10)

- Packaged the current DeskPup build through the user-confirmed Phase 7.5. The Windows x64 NSIS setup is `dist/DeskPup-Setup-1.2.0.exe`.
- All 75 regression tests passed on 1.2.0. The installer version, executable headers, offline voice model, and 25 packaged source files were verified. The setup is unsigned and was verified without running the installer.
- The normal build hit a Windows file lock during the post-compression append of the NSIS helper. The successful rebuild used the completed x64 app directory with the same helper staged before compression. Build output and block map are in `dist/windows-1.2.0`.


## Phase 7.6 — Net Surface Area Calculation Engine

- Added a renderer-independent square-millimetre calculation, derived from confirmed room and element snapshots. It preserves perimeter, floor area, and gross wall area. Per-wall rectangle unions deduct openings, recess openings, and actual solid contact without duplicating overlapping regions.
- The calculation records stable physical faces, vertical and horizontal exposure, partial rectangular solid contacts, exclusions, and selected coverage independently of the floor-plan and elevation views. Horizontal faces require an explicit opt-in. The same records drive the calculation breakdown and patterned elevation overlays.
- Added the Wallpaper coverage panel with room, wall, element, and face breakdowns, selectable area units, and links to wall elevations. Open rooms and uncertain recess depths show provisional amounts. Invalid attachments, conflicts, or unresolved selected faces show partial amounts and preserve a labeled last complete calculation when one is available.
- All 85 Node tests and the full isolated Electron smoke test passed. Reference cases A–G gave 520, 479, 499, 499, 539, 544, and 552 sq ft. The last two amounts are provisional when actual wall thickness is unknown.
- Supported geometry covers rectangular solids, modeled openings and recesses, and sloped original wall profiles. Nonuniform wall heights do not define a three-dimensional ceiling, so ambiguous ceiling contacts are reported. Wallpaper rolls and costs remain outside this phase.

- Native verification used an independent npm start profile to preserve the earlier session. A 14 ft by 12 ft room at 2700 mm showed 42,793,920 sq mm of complete coverage. The Planner remains open with the calculation summary expanded.


## Phase 7.7 — Wallpaper Cost Calculator

- Added the compact Wallpaper Cost Calculator to Room Planner. It reads confirmed net coverage from Phase 7.6, converts the full area to square feet, and multiplies by a user-entered INR rate per square foot. The panel shows the factors and the estimated wallpaper material cost.
- Zero and decimal prices are supported. Invalid prices and open, provisional, or unresolved coverage leave the estimate blank. Committed geometry and coverage edits plus undo and redo update the estimate immediately. Display units affect neither the square-foot calculation nor the cost.
- This revised phase covers a single wallpaper material rate. Roll estimation, pattern matching, cutting optimization, installation, and other purchasing adjustments are outside its scope.
- Verification passed 91/91 Node tests and the isolated Electron smoke test. Reference costs were ₹52,000, ₹35,925, ₹46,920, and ₹9,700.25.

- The Windows development build was opened with npm start in a separate profile. The Wallpaper Cost Calculator was verified in the native Planner and left open for manual testing.


## Phase 7.8 — Image Import and Floor Plan Tracing

- Added an offline reference image layer to Drawing Workspace with file-picker, drop, and clipboard import for PNG, JPEG, WebP and supported BMP files.
- Added two-point calibration, a second-measurement check, visibility, opacity, locking, positioning, rotation, line alignment, fit, replacement and removal. Calibration locks the reference by default. Recalibrating an existing layout asks for confirmation and preserves confirmed geometry.
- Trace with the existing drawing and element tools. Exact wall measurements override the preview. An uncalibrated visible image requires exact wall dimensions. Architectural dimensions unavailable from a top-down view are entered in the element editor.
- Reference changes use shared undo and redo. Visibility and opacity are per-image preferences. References and their history remain in memory for the current app session.
- All 97 Node tests and the full isolated Electron smoke passed. The 1400 × 1200 pixel reference yielded 52 ft perimeter, 168 sq ft floor area, and 520 sq ft gross wall area. A 3 ft × 7 ft door and 5 ft × 4 ft window reduced coverage to 479 sq ft and gave ₹47,900 at ₹100 per sq ft.
- The import limit is 16 MB, 8192 pixels per side, and 20 megapixels. Still images are supported. Two-point calibration applies uniform scale, so use a second known measurement to check photographed drawings or distorted scans.

- The normal Windows npm start build opened Room Planner. Drawing Workspace is left open with the Reference image controls expanded for manual testing.

- The user confirmed successful Phase 7.8 manual testing in the Phase 7.9 brief.

## Phase 7.9 — Project Saving and Export

- Added versioned, portable `.deskroom` files containing the existing room model, stable IDs, architectural attachments, coverage settings, measurement units, wallpaper rate, project notes and embedded calibrated reference images. Reopening recalculates areas and wallpaper cost from the saved measurements.
- Added a Project menu for New, Open, Save, Save As, Rename and Notes, Recent Projects and Export, plus shortcuts and unsaved-change prompts. Save As gives an existing project copy a new project ID. Recovery uses a debounced local copy and offers Recover or Discard when Room Planner next opens after an unexpected shutdown.
- Added A4 landscape and portrait PDF reports with page numbers and optional plan, elevations, element and surface breakdowns, wallpaper cost, reference image and notes. Draft coverage and cost carry explicit verification status.
- Added 2400 × 1600 PNG floor plans and separate wall elevations. Plans refit the confirmed geometry independently of the workspace camera. Elevation export supports the current wall, selected walls and all walls.
- The prior 97 tests and six new project tests passed (103 total). The isolated Electron smoke test saved, closed and reopened the 14 ft × 12 ft reference room and verified its 52 ft perimeter, 168 sq ft floor, 520 sq ft gross wall area, 479 sq ft net coverage and ₹47,900 material estimate. It reopened a second project with calibrated reference bytes after the source raster was deleted. We verified the dimensions and content of the PNG files and rendered and reviewed the A4 landscape and portrait PDF files.
- Created `src/core/roomProject.js`, `src/roomProjectManager.js`, `src/roomProjectExport.js`, `renderer/roomProject.js`, `renderer/roomProjectExport.js` and `tests/roomProject.test.js`.
- Updated `main.js`, `preload.js`, `src/core/roomPlanner.js`, `renderer/roomPlanner.html`, `renderer/roomPlanner.css`, `renderer/roomPlanner.js`, `renderer/roomPlanView.js`, `renderer/roomElevation.js`, `renderer/roomReference.js`, `renderer/roomWallpaperCost.js`, `tests/roomPlanner.electron.js`, `PROGRESS.md`, `CHECKPOINT.md` and `HANDOFF.md`.
- The Windows development build was launched with npm start in a separate profile to preserve the earlier open session. Room Planner was verified in the native window and left running with the Project menu open.
- Undo starts fresh after reopening. Recovery opens as an unsaved copy. PDF drawings use proportional page fitting. macOS behavior remains unverified. Awaiting Phase 7.9 manual verification before Phase 7.10.

## Phase 7.10 — Room Planner Text and Voice Integration

- The Phase 7.9 checkpoint and 103 passing tests were reconciled at startup. The Phase 7.10 brief authorized this phase. A separate Phase 7.9 manual-test result was not supplied.
- DeskPup Type and the compact Room Planner Assistant share a deterministic command parser. Commands support rectangular rooms, sequential walls, wall edits, architectural element placement and changes, wallpaper surface selections, measurements, wallpaper rate and cost, navigation, history, and local project and export actions.
- Confirmed wall sequences commit as a single undo step. Missing dimensions, positions or ambiguous targets produce clarification. Existing room and attachment validation runs before assistant geometry changes are committed. A typed wallpaper-rate command participates in undo and redo. Project and export commands use the existing confirmation workflows and native dialogs.
- Reused the bundled offline Vosk engine for microphone input. Commands recognized in the pet, and all Planner transcriptions, remain editable until the user confirms them. The Planner shows the listening state, handles permission errors, and supports stopping and cancellation.
- All 109 Node tests and the full isolated Electron smoke test passed. The reference room was built through typed and reviewed mock speech commands. Results were 52 ft perimeter, 168 sq ft floor, 520 sq ft gross wall area, 21 sq ft and 20 sq ft door and window deductions, 479 sq ft net coverage, and ₹47,900 at ₹100/sq ft. Navigation, save and reopen, undo and redo, and native export options were verified. The actual Vosk model started offline with microphone permission mocked to deny.
- Supported multi-command sequences contain wall additions and room closure, separated by “then” or a semicolon. Named placement undo applies to the latest matching history entry. Exact positions can be requested during clarification. Free placement uses signed coordinates from the room start. Spoken project and wall names depend on the Vosk vocabulary, so use the editable transcript for corrections. Speech output has no existing engine in this checkout. Live microphone transcription and macOS behavior still need manual verification.
- Created `src/core/roomCommandParser.js`, `src/core/roomCommands.js`, `renderer/roomAssistant.js` and `tests/roomCommands.test.js`.
- Updated `main.js`, `preload.js`, `src/core/roomPlanner.js`, `src/roomProjectManager.js`, `renderer/pet.js`, `renderer/voice.js`, `renderer/roomPlanner.html`, `renderer/roomPlanner.css`, `renderer/roomPlanner.js`, `renderer/roomProject.js`, `tests/roomPlanner.electron.js`, `PROGRESS.md`, `CHECKPOINT.md` and `HANDOFF.md`.

- The Windows development build was launched with npm start in a separate profile. The live Room Planner Assistant correctly reported provisional wallpaper coverage for an empty outline and was left open for manual testing.

## Phase 7.11 — Final polish, verification and release preparation

The user confirmed successful Phase 7.10 manual testing in the Phase 7.11 brief. The completed Phase 7.10 checkpoint is newer than the staged checkpoint copies found at startup.

### Pre-change audit

- **Geometry, drawing, elements, elevations and calculations.** The existing regression suites exercised shared geometry, pointer drawing, attachment editing, surface coverage and cost. The busiest unchanged snapshot path recalculated confirmed data on every read. The 72-wall/12-door benchmark measured 2.4793 ms per unchanged snapshot and 3.1129 ms including snapshot JSON serialization, with surface calculation alone at 0.1145 ms. Opening a view with an unchanged reference also caused a redundant floor plan repaint.
- **Workspace and accessibility.** At narrow widths the drawing view followed the entire construction panel in scrolling and keyboard order. Short or nearly adjacent walls could print overlapping captions directly on the plan. The project action menu had no Escape or outside-click dismissal.
- **Reference, projects and export.** Existing tests cover portable calibrated images, bad loads and write failures. Image worker cleanup was scoped to the worker window. Recovery was exercised through a new manager instance but not a full app restart. A report could split a short wall table across pages while leaving usable space for a more coherent section below. Repeated wall and element lookups in report rendering were visibly unnecessary.
- **Assistant, lifecycle and security.** The app restricted Planner commands to its pet and Planner top frames. Microphone permission policy accepted any local file URL. A Planner renderer that failed before its ready message could leave a pet command waiting. The real speech model already passed startup with denied microphone permission in the Phase 7.10 smoke test.
- **Release.** The inspected package is version 1.2.0. The existing x64 setup predates the last Room Planner phases. Source packaging lists main, preload, renderer, source and runtime assets. The root manifest also lists web dependencies with no desktop references. Keep the user's dependency declarations and inspect the packaging allowlist before a new build. A minor 1.3.0 release is appropriate for the completed offline project, estimating and assistant workflows.

### Implemented and verified

- Reused a single current room description for unchanged snapshots and cached the project geometry portion of dirty-state checks. In the same 72-wall/12-door Node benchmark, median snapshot time went from 2.4793 ms to 0.0002 ms and snapshot plus JSON serialization from 3.1129 ms to 0.5512 ms. These are workload timings and do not include Electron IPC or painting time.
- Put the drawing canvas first at narrow widths in reading and focus order. Added a keyboard workspace link, active workflow navigation, Escape dismissal for the Project menu, clearer field and number spacing, larger toolbar targets, and a non-color invalid-wall dash. All pointer-based views now use the SVG screen transform. Crowded captions look for alternative positions and retain the focused or selected caption.
- Fitted floor-plan rendering to actual door swing and window outlines, fixed the clipped outward door found in architectural PDF review, and kept short report tables together with an expanded coverage breakdown.
- Scoped microphone permission to the pet, Room Planner and Settings top frames, denied video, and added planner readiness failure signals. Desktop regression verifies the allowed app views with fake media and checks an unrelated local page. The actual bundled Vosk model and mocked transcriptions passed.
- Verified a simulated failure during atomic project replacement and an abrupt application exit followed by a fresh process. Cancel and Discard on quit preserved the original manual save.
- 114/114 Node tests passed. The full Electron suite verified Projects A–F, including open and save, unit conversion, undo, view switching, PDF/PNG export, sample geometry and cost, themes, settings, and 100%, 125%, 150%, and 175% Chromium zoom. The separate Electron restart-recovery suite passed. Both A4 orientations, the rupee symbol, page numbering, the detailed architectural report and the 2400 × 1600 PNGs were checked.
- The manifest retains version 1.2.0. Web and typing tooling was moved to development dependencies at the same versions. The four direct runtime packages, Electron resource references, icons and NSIS configuration were verified without building an installer. Proposed release version is 1.3.0. Packaging with `npm run dist` awaits approval. The expected installer is `dist/DeskPup-Setup-1.3.0.exe`.
- Created `RELEASE_NOTES.md` and `tests/roomRecovery.electron.js`. Updated `main.js`, `preload.js`, `package.json`, `package-lock.json`, `src/core/roomPlanner.js`, `src/roomProjectManager.js`, `src/roomProjectExport.js`, `renderer/roomPlanner.html`, `renderer/roomPlanner.css`, `renderer/roomPlanner.js`, `renderer/roomPlanView.js`, `renderer/roomDrawing.js`, `renderer/roomElements.js`, `renderer/roomElevation.js`, `renderer/roomReference.js`, `renderer/roomProject.js`, `renderer/roomProjectExport.js`, `tests/roomDrawing.test.js`, `tests/roomPlanner.test.js`, `tests/roomProject.test.js`, `tests/roomPlanner.electron.js`, `README.md`, `PROGRESS.md`, `CHECKPOINT.md` and `HANDOFF.md`.

- The final Windows development build was launched with npm start in a separate profile. The native Assistant created the 14 ft × 12 ft example, and the live Drawing Workspace displayed the closed outline, 52 ft perimeter and 168 sq ft floor. The sample is open for manual acceptance. Windows system DPI, physical microphone recognition and macOS remain unverified.

### Windows setup 1.3.0 (2026-12-12)

- The user approved packaging. Updated the package and lockfile version fields to 1.3.0. All 114 npm tests passed with the release version.
- Built the unsigned Windows x64 NSIS installer under `dist/windows-1.3.0` and copied the verified setup and block map to `dist/DeskPup-Setup-1.3.0.exe` and `dist/DeskPup-Setup-1.3.0.exe.blockmap`.
- The offline build used the installed Electron runtime and local Windows tooling. The known Windows archive lock occurred while appending the elevation helper. As with 1.2.0, staging that helper before compressing the prepackaged app completed the build.
- Verified Windows version fields, executable headers, block map coverage, 33 app resource hashes, and the 251-file embedded archive. The app archive and elevation helper extracted from Setup matched the unpacked build. Installer size is 190,763,864 bytes. SHA-256 is `1d36df4cabac32c6ebe236583bdcb1458a7ebb32f5ef2abf311aa58611dca311`.

## Next

- Real checks:
  - Reboot to confirm the auto-start.
  - Test once with Wi-Fi off.
- Possible extras:
  - Code-signing, to avoid SmartScreen.
  - An auto-update story.

## Phase 8 — 2026-12-12 — PENDING native Mac verification

Windows verification passed. The interrupted exit probe had no recorded result. Rebuilt the unpacked candidate under dist/phase8-windows, verified the archive and reran npm test (117 passed). Both source and packaged probes exited cleanly with status 0. npm start yielded a responsive DeskPup window. Earlier Electron Planner, recovery and Windows exchange checks passed. The existing 1.3.0 setup hash matched. Native Mac CI, manual acceptance, DMGs and distribution signing remain pending. See PLATFORM_COMPATIBILITY.md.

Created in Phase 8 — PLATFORM_COMPATIBILITY.md, src/desktopPlatform.js, tests/desktopPlatform.test.js, tests/roomExchange.electron.js, tools/smokeDesktop.js, tools/verifyPackagedAssets.js, assets/icon.icns, build/entitlements.mac.plist and .github/workflows/desktop.yml.

Updated in Phase 8 — main.js, preload.js, package.json, renderer/settings.html, renderer/settings.js, renderer/pet.js, renderer/voice.js, renderer/roomPlanner.js, tests/roomPlanner.electron.js, README.md, RELEASE_NOTES.md, HANDOFF.md, CHECKPOINT.md and PROGRESS.md.

### Phase 8 GitHub Actions preparation

Manual runs default to both Mac architectures. Pull requests retain Windows project exchange. Ad hoc test images use temporary development entitlements. Verified 117/117 tests, YAML, Bash syntax, architecture scripts, offline npm ci dry run, Git exclusions and staging dry run. Native runner results remain pending.

### Native automated verification — expanded workflow awaiting hosted run

Run #1 at 2bdd230 passed both previous Mac development jobs with Windows skipped. The revised workflow defaults to full regression and captures native reports, screenshots, exports, checksums and crash diagnostics. Windows passed 117/117 tests, packaged pet and Planner screenshots, graceful exit, Electron fixtures A–F, mock speech, exports and recovery. The development window responded. Native results for the revised checks and physical hardware acceptance remain pending. See PLATFORM_COMPATIBILITY.md.
