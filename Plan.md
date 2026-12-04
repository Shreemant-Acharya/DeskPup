# Project: DeskPup — a pixel-pet calculator and unit converter for Windows

Build a Windows desktop app for an interior designer. A cute pixel robot dog sits on top of all windows. She clicks it and types, pastes a screen snip, or speaks a calculation or unit conversion, and the answer appears in a see-through bubble next to the pet. It must be **100% free, offline, with no accounts or API keys**. The final deliverable is an unsigned Windows `Setup.exe` (NSIS) that I can send to her.

Work in the phases at the bottom. **After each phase, stop, run the app, and let me try it before continuing.**

## Tech stack
- Electron + electron-builder (NSIS installer, Windows x64, unsigned)
- math.js for the arithmetic and its unit system
- tesseract.js for reading text in pasted images. Bundle the worker, core and `eng.traineddata` locally (set workerPath, corePath, langPath) so it works offline.
- vosk-browser (WASM) for offline speech, with the **vosk-model-small-en-in-0.4** (Indian English) model bundled inside the app. Don't use native Vosk bindings (they're painful to compile on Windows), and don't use the Web Speech API (it doesn't work in Electron).
- words-to-numbers, or a small converter of our own, for spoken numbers
- Plain HTML/CSS/JS in the renderer; no framework needed
- Save settings and history as JSON in Electron's userData folder

## The pet window
- Frameless, transparent, no shadow, not resizable, `skipTaskbar: true`
- `setAlwaysOnTop(true, 'screen-saver')` so it stays above full-screen apps. Re-assert this on blur.
- Clicks pass through the transparent area: `setIgnoreMouseEvents(true, { forward: true })`, switched off while the mouse is over the pet, buttons or bubble
- Draggable by the pet. Remember its position. Keep it on screen when monitors or display scaling change.
- Tray icon menu: Show/Hide, Settings, Start with Windows (on/off), Quit

## Interaction (matches the reference designs)
1. Idle: only the pet shows, playing its idle animation (blink/bob).
2. Clicking the pet shows two round buttons under it: ✏️ Type and 🎤 Voice. Clicking the pet again, or pressing Esc, hides them.
3. Type: a small input box opens under the pet.
   - Enter solves the typed expression.
   - Ctrl+V of a screen snip (an image on the clipboard, e.g. from Win+Shift+S) runs OCR. Use a character whitelist of digits, `. + - x * / ÷ ( ) ' "`, the letters needed for ft/in/mm/cm/m/to/into/sq, and spaces. Put the text it read into the box so she can fix it, then solve it automatically.
4. Voice: toggle recording (click again or a hotkey stops it; also stop automatically after ~1.5 s of silence). Pass Vosk a **grammar/vocabulary list** of the expected words (number words, point, plus, minus, times, into, by, divided, feet, foot, inch, inches, millimetre(s), mm, centimetre(s), cm, metre(s), square, to, convert, ...) for accuracy. Show the recognised text, then solve it.
5. Answer bubble: semi-transparent dark-grey rounded box to the right of the pet. If there's no room on the right, put it on the left. The main result is large; other units go on a smaller line underneath. Clicking a value copies it and shows a brief "Copied". It fades after 8 s (setting); hovering keeps it open.
6. Errors: the pet shows its confused face and the bubble says something like "Didn't catch that — try '1500 mm to ft'".
7. Global hotkeys (change them in Settings): Ctrl+Shift+Space opens Type; Ctrl+Shift+M starts/stops Voice.
8. History: keep the last 20 results. Show them with the ↑ key in the input box or in a small list from the tray.

## Parsing rules (the most important part; write unit tests for it)
Before calling math.js, clean up the input:
- Multiply: `x`, `X`, `×` and spoken "times"/"into"/"by" between numbers → `*`; `÷` and "divided by" → `/`; "plus" → `+`; "minus" → `-`
- Feet and inches: `5'6"`, `5' 6"`, `5ft 6in`, `5 feet 6 inches` → `(5 ft + 6 in)`; `5'` → `5 ft`; `6"` → `6 in`
- Unit names: feet/foot/ft; inch/inches/in; millimetre/millimeter/mm/mil; centimetre/cm; metre/meter/m; square feet/sq ft/sqft/ft2/ft² → ft^2; sq m/m2/m² → m^2
- Conversions: "A to B", "A into B" (when B is a unit), "A in B" (when B is a unit), "convert A to B"
- Spoken numbers: "five point five" → 5.5; "twelve hundred" → 1200; "one thousand five hundred" → 1500
- Be careful with "in": it can mean inches or "into", so treat it as a conversion only when a unit follows it
- Add and subtract mixed lengths: `5'6" + 300mm`
- Multiplying two lengths gives an area: `12.5 ft x 10 ft` → sq ft

## Output format: decimals only
- Round to 2 decimal places by default (setting: 0–4) and drop trailing zeros. **Never use feet-and-inches fractions.**
- A length result shows the requested unit (or ft if none) in large type, then the other units: ft · in · mm · cm (· m)
- Areas: sq ft · sq m
- Plain numbers: just the number
- Examples (put these in the tests):
  - `1500 mm to ft` → 4.92 ft · 59.06 in · 150 cm · 1500 mm
  - `5'6" + 3'2"` → 8.67 ft · 104 in · 2641.6 mm · 264.16 cm
  - `12.5 ft x 10 ft` → 125 sq ft · 11.61 sq m
  - `2400 / 3` → 800
  - `12+31` → 43
  - `1 ft in inch` → 12 in
  - spoken "five feet three inches to millimetres" → 1600.2 mm

## The pet: draw an original pixel robot dog and make it swappable
- Draw an **original** cute robot dog yourself: 32×32 or 48×48 pixel art, scaled up with `image-rendering: pixelated`. Blue/teal metal body, a screen face with simple expressive eyes, floppy antenna ears, a wagging tail. Generate the PNG frames with a script, e.g. from pixel arrays, so they can be edited later.
- Moods, each 2–6 frames: idle (blink, tail wag), listening (ears up, sound waves), thinking (eyes looking around, dots), answering (happy, tail wag), confused (? above its head)
- Pet loader: a default pet ships inside the app. Users can add pets in `%APPDATA%/DeskPup/pets/<name>/`, made of frames named `idle_1.png`, `idle_2.png`, `listening_1.png`, and so on, plus an optional `pet.json` setting fps and scale. A missing mood falls back to idle, so a single `idle_1.png` is enough to make a pet. Settings has a dropdown to pick a pet and a button that opens the pets folder. Switching takes effect immediately.

## Settings window (small, simple)
Decimal places · bubble timeout · pet choice and size · hotkeys · start with Windows · test the mic

## Phases
1. Pet window, Type input, parser and math.js, answer bubble, tray, hotkeys, plus parser unit tests (all must pass)
2. Pasting a screen snip and reading it with OCR
3. Voice with vosk-browser and the bundled en-in model
4. Pixel-art animations, the pet loader, settings, history, start with Windows, then build the NSIS `Setup.exe` into `dist/`. Write a one-page README for her: how to install (Windows will say "unknown publisher": click More info → Run anyway), the hotkeys, and how to add a custom pet.

## Done when
- The installed app starts with Windows, stays on top over full-screen apps, and clicks pass through around the pet
- Every example above gives the right answer by typing, and the two typed examples also work from a pasted snip
- Saying "fifteen hundred mm to feet" answers 4.92 ft with no internet connection
- Dropping a new PNG pet folder in and picking it in Settings swaps the look