# DeskPup — Progress

## Phase 1 — Pet, typed input, calculator, bubble, tray ✅ (2026-12-04)

Done:
- Pet window: frameless, transparent, always on top (`screen-saver` level, re-asserted on blur), skips the taskbar, and lets clicks through except over the pet, buttons and bubble.
- Drag the pet anywhere; it stays on screen and its position is remembered.
- Default pet "Biscuit", an original 64×64 pixel-art white Labrador puppy, shown pixelated at 2× by default. `node tools/make-pet.js` draws it pixel by pixel in code and writes:
  - Frames: idle ×8 (breathing bob, tail wag, blink), listening ×4 (perked ears, head tilt, sound waves), thinking ×4 (eyes up, "…" dots), answering ×4 (happy eyes, tongue out, fast wag) and confused ×4 (head tilt, "?").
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

## Next

- **Phase 3:** offline voice with vosk-browser (WASM) and `vosk-model-small-en-in-0.4`. It is a toggle, stops after ~1.5 s of silence, and uses a grammar list. The listening mood is used.
- **Phase 4:**
  - Custom pets from `%APPDATA%/DeskPup/pets/<name>/`, with a pet dropdown and an open-folder button in Settings.
  - History saved between sessions and shown in the tray.
  - Mic test.
  - NSIS `Setup.exe` in `dist/`.
  - One-page README.
