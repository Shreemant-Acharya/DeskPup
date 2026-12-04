# DeskPup — Progress

## Phase 1 — Pet, typed input, calculator, bubble, tray ✅ (2026-12-04)

Done:
- Pet window: frameless, transparent, always on top (`screen-saver` level, re-asserted on blur), skips the taskbar, and lets clicks through except over the pet, buttons and bubble.
- Drag the pet anywhere; it stays on screen and its position is remembered.
- Original pixel robot-dog sprites: `tools/make-pet.js` generates the PNG frames for idle, listening, thinking, answering and confused, plus the app and tray icons.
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
- Tests: `npm test`, 12/12 pass; all the spec's example answers match.

## Next

- **Phase 2:** paste a screen snip (Ctrl+V) in Type mode and read it with tesseract.js OCR. The worker, core and `eng.traineddata` are bundled locally, with a character whitelist; the text goes into the box and is then solved.
- **Phase 3:** offline voice with vosk-browser (WASM) and `vosk-model-small-en-in-0.4`. It is a toggle, stops after ~1.5 s of silence, and uses a grammar list. The listening mood is used.
- **Phase 4:**
  - Custom pets from `%APPDATA%/DeskPup/pets/<name>/`, with a pet dropdown and an open-folder button in Settings.
  - History saved between sessions and shown in the tray.
  - Mic test.
  - NSIS `Setup.exe` in `dist/`.
  - One-page README.
