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

## Next

- Real checks:
  - Reboot to confirm the auto-start.
  - Test once with Wi-Fi off.
- Possible extras:
  - Code-signing, to avoid SmartScreen.
  - An auto-update story.
