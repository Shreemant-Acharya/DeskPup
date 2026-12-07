# DeskPup 🐶

Duster is a little black Cocker Spaniel who sits on your desktop. He's a calculator and unit converter for measurements: feet and inches, mm, cm and m, and areas.
Type a sum, paste a snip of a drawing, or just say it out loud. He works **completely offline** and is free.

## Install

1. Double-click **DeskPup-Setup-1.0.0.exe**.
2. Windows may show a blue box saying **"Windows protected your PC"**. This happens because the app isn't from a big company, not because anything is wrong.
   - Click **More info**, then **Run anyway**.
3. Follow the steps (Next → Install → Finish). Duster appears on your screen.
   - A **DeskPup** shortcut is added to the Start menu and the desktop.

To uninstall, go to Settings → Apps → Installed apps → DeskPup → Uninstall.

## Using Duster

| Do this | What happens |
|---|---|
| **Click Duster**, or press **Ctrl + Shift + Space** | A box opens to type in |
| Type `5'3" to mm` and press **Enter** | The answer appears in a speech bubble |
| **Ctrl + V** a snip (e.g. from Win + Shift + S) | The numbers in the picture are read into the box. Fix anything if needed, then press **Enter** |
| Press **Ctrl + Shift + M**, or click the 🎤 | Say it, e.g. *"fifteen hundred mm to feet"* |
| Click the answer | It's copied, ready to paste |
| Drag Duster | Move him anywhere. He remembers where he sits |

Things he understands:
- `12.5 ft x 10 ft`: area, giving **125 sq ft**
- `1'6" to cm`: **45.72 cm**
- `2400 mm + 3'6"`: adding mixed units
- `1500 mm to feet`: **4.92 ft**
- `1 mile to km`: **1.61 km**
- `1 acre to square yards`: **4840 sq yd**
- `2 pounds to kg`: **0.91 kg**
- `1 gallon to litres`: **4.55 L** (UK imperial by default). Use `US gallon` for **3.79 L**.

Use `oz` for weight and `fl oz` for liquid volume. Fluid ounces also default to UK imperial. Use `US fl oz` for the US measure.

Answers are in decimals. Under the main answer you also get the same value in the other units.

## Tray icon (Duster's face near the clock)

Right-click it for:
- **Type a calculation**
- **Recent answers**: the last 20, kept even after a restart. Click one to copy it.
- **Settings…**
- **Start with Windows**
- **Quit**

## Settings

- **Answers:** how many decimal places to show, and how long the bubble stays.
- **Pet:** pick a pet and change its size. Duster is the default; Biscuit, a white Labrador puppy, is also built in.
- **Microphone:** use **Test microphone** to check he can hear you.
- **Hotkeys:** change the type and voice shortcuts.
- **Start with Windows:** Duster opens by himself when the PC starts.
- **Recent answers:** your last 20 answers.

## Make your own pet

1. Settings → **Open pets folder**. This opens `%APPDATA%\DeskPup\pets`.
2. Make a new folder, e.g. `Mochi`, and put PNG pictures in it:
   - `idle_1.png`, `idle_2.png`, … (required: the standing-around animation)
   - Optional: `listening_1.png`…, `thinking_1.png`…, `answering_1.png`…, `confused_1.png`…
   - Any that are missing use the idle pictures instead.
   - Transparent PNGs look best. Square ones work well, e.g. 64 × 64.
3. Optional: add a `pet.json` to give it a name and speed:
   ```json
   { "name": "Mochi", "fps": { "idle": 3, "answering": 8 } }
   ```
4. In Settings, click **↻ Refresh list** and choose your pet.

## Good to know

- **Everything is offline.** The voice and picture reading run on your PC. Nothing is sent anywhere.
- Your settings, history and pets are kept in `%APPDATA%\DeskPup`.
- If a hotkey doesn't work, another app may be using it. Pick a different one in Settings.
