# DeskPup platform compatibility

## Pre-change audit

The source and release checkpoint were reviewed on Windows. The Windows 1.3.0 package is verified. The following classifications describe the code before Phase 8 changes. A shared implementation still requires the native checks in the last column.

| Feature | Classification | Native Mac verification |
| --- | --- | --- |
| Calculator, imperial and metric conversion, furniture data, assistant parser | Shared JavaScript | Test normal entry points, keyboard input, copied values and typical commands. |
| OCR and speech recognition | Shared WASM and bundled data. Microphone and clipboard entry need platform adaptation. | Test Command+V with a native screenshot, permission prompt and denial, recordings and cancellation. |
| Furniture, Settings and Room Planner windows | Shared renderers with native window, activation and menu adaptations | Check traffic lights, restore, full screen, focus and trackpad. |
| Animated desktop pet, pointer pass-through and display fit | Requires native pet window adaptation | Test alpha, idle animation, dragging, Retina, displays, wake, Spaces and full-screen apps. |
| Tray, menu, Dock, startup and shortcuts | Requires platform-specific implementation | Test menu contrast, Dock activation, login items, native editing commands and shortcut conflicts. |
| Settings, history and custom pets | Shared Electron userData and Node path utilities | Reopen with changed settings and a custom pet. Check portable asset paths. |
| Geometry, drawing, snapping, elevations and architectural elements | Shared calculation engine and SVG views | Repeat rectangular, irregular and diagonal rooms and test actual trackpad gestures. |
| Net area and wallpaper price | Shared engines | Check reference values, provisional areas and edits. |
| Reference image calibration and rendering | Shared decoding, transforms and geometry | Test native clipboard, drag/drop, image picker and large raster handling. |
| Project save, Save As, recents and recovery | Shared versioned format and atomic files. Native paths and dialogs require confirmation. | Perform both directions of a Windows–Mac round trip with Unicode paths and an embedded reference. |
| PDF and PNG export | Shared Chromium raster/print. Native output and fonts require verification. | Check A4, Unicode/₹ output, native dialogs, file writes and proportions. |
| Text-to-speech, output voice selection and volume | Unsupported in the verified Windows architecture | Treat as a separate capability from the existing offline recognizer. |
| Native desktop notifications | Unsupported in the verified Windows architecture | Existing answer bubbles and tray history are in-app UI. |
| Windows installer and application identity | Windows-specific | Preserve NSIS, ICO and Windows login behavior. |
| Apple Silicon and Intel installers, icon and Apple security | Requires platform-specific packaging | Check separate Mach-O binaries, DMG attach, packaged launch, Developer ID and notarization. |

The desktop runtime dependencies are math.js, Tesseract.js, English OCR data and Vosk. No DeskPup runtime dependency adds a separately compiled native Node module. Native Electron, Chromium and their helpers still need matching ARM64 or x64 binaries. Electron 44 and later require macOS 13 Ventura or later. DeskPup uses Electron 45. This is the runtime floor. DeskPup's compatibility on Ventura still needs native verification. [Electron 44 release notes](https://www.electronjs.org/blog/electron-44-0)

The Windows audit found one microphone regression that affects both platforms. The Furniture Library contains a microphone control, but the permission handler omitted its owned top frame. The source uses Electron login items already, so no Windows Registry adapter is needed. Desktop positioning uses Electron's screen APIs. App storage and project records use Electron userData, platform-native paths and embedded assets.

## Phase 8 development builds

Use Node.js 24 with npm in a clean checkout. Run `npm ci`, `npm test`, then `npm start`. Windows x64 uses `npm run dist -- --publish never` for NSIS. On a Mac, run the command matching the processor.

Once the workflow is on the default branch, open Actions → DeskPup native desktop checks → Run workflow. Leave mac_only unchecked for the default full regression run. Enable it only to skip Windows and project exchange. Download deskpup-mac-arm64-development or deskpup-mac-x64-development from the run summary. Each contains a DMG and SHA-256 checksum. Pull requests and manual runs with mac_only disabled include Windows and project exchange.

CI uses ad hoc signing without Apple credentials and skips notarization. A temporary entitlement allows Electron to load ad hoc libraries in these development images. Gatekeeper may block downloaded test builds. Keep the checked-in entitlements for distribution.

| Target | Command | Expected local image |
| --- | --- | --- |
| Apple Silicon | `npm run dist:mac:arm64` | `dist/DeskPup-1.3.0-mac-arm64.dmg` |
| Intel | `npm run dist:mac:x64` | `dist/DeskPup-1.3.0-mac-x64.dmg` |

Separate images keep the architecture checks independent. Both target macOS 13+. For installation testing, mount the matching image, drag DeskPup to Applications, eject and launch from Applications. Enable Open at Login in the packaged app. Allow Microphone for offline voice input and Screen Recording for screen snips in System Settings → Privacy & Security. Reopen the app after changing permissions.

The Mac shortcuts are Command+Shift+Space for typing and Command+Shift+M for speech. Use the menu bar to show the pet and open tools. Dock activation brings a tool or the pet forward. Windows retains Control shortcuts and its own startup preference. Project geometry, embedded reference images and units share the existing .deskroom format. Save a copy before round-trip testing.

### Verification on 12 December 2026

Windows x64 passed 117/117 tests. Electron automation covered Planner fixtures, themes and scaling, simulated audio, Furniture Library microphone policy, exports, crash recovery and a Unicode project round trip on Windows. The reference project returned 479 sq ft net and ₹47,900. The corrected archive passed `node tools/verifyPackagedAssets.js dist/phase8-windows/win-unpacked/resources/app.asar`. Source and unpacked smoke tests returned 1524 mm for 5 feet, opened Planner and exited with code 0. A separate npm start produced a responsive window.

GitHub Actions run #1 passed both Mac development builds at 2bdd230. The expanded verification workflow awaits its first hosted run. The desktop workflow runs Windows and Mac tests, transfers a Windows project to each Mac, reopens both edited copies on Windows and checks DMG integrity, architecture, metadata, resources, signatures and startup. CI uses ad hoc test signing.

On each architecture verify clean installation, Gatekeeper, login after restart, menu and Dock, quit with unsaved changes, global shortcuts, Spaces and full-screen overlays, click-through and dragging, Retina and external displays, sleep and wake, offline OCR, real microphone approval and denial, file dialogs, PDF and image output and project exchange. Measure idle and active CPU, memory and battery use. Physical and manual GUI acceptance remains pending.

For distribution use an authorized Developer ID Application identity, hardened runtime and Apple notarization credentials in a secure build environment. Keep credentials outside the repository. Verify the signed app with codesign, staple and validate the notarization ticket, then assess the downloaded release with Gatekeeper on a clean Mac. Distribution signing and notarization are pending. [Apple notarization guide](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)

### Native automated verification

Check Windows, both Mac jobs and windows-exchange for a full run. DMG upload precedes project exchange.

- Each Mac checks host CPU, translation flag, Node architecture and mounted binary. The npm and native Electron suites cover geometry, drawing, elements, elevations, net surfaces, wallpaper costs, tracing, history, themes, text commands, mocked speech, saving, recovery and PDF/PNG exports.
- The mounted app uses a disposable profile. A loopback debugging session checks conversion, pet keyboard activation, menu navigation and a responsive Planner snapshot. Both windows must produce screenshots. Forced shutdown fails the job.
- Download native-verification-arm64 and native-verification-x64 for system details, test output, exports, packaged screenshots and logs. On failure, diagnostics include available files and new DeskPup or Electron crash reports when macOS generates them. The Windows unit report is windows-regression.
- Extract each development artifact and run `shasum -a 256 -c *.sha256` in its directory. The existing ad hoc signing setup requires no paid Apple account or Gatekeeper changes.
