# DeskPup 1.3.0

**Windows x64 setup:** `dist/DeskPup-Setup-1.3.0.exe` (190,763,864 bytes, unsigned). This release adds project saving, net coverage, estimating, tracing, and assistant commands to the 1.2.0 Room Planner.

## What’s new

- Build rooms by exact measurements or sketching, then place architectural elements and inspect individual wall elevations.
- Review wallpaper coverage by wall and exposed architectural face. Enter an INR rate per square foot for the estimated material cost.
- Trace calibrated local reference images. Save portable `.deskroom` projects, reopen recent projects, and recover autosaved work after an interrupted session.
- Export configurable A4 reports, 2400 × 1600 floor-plan PNGs, and separate elevations.
- Use DeskPup Type or the Room Planner Assistant for supported commands. Review offline voice transcriptions before running them.
- On smaller windows, the Drawing Workspace puts the canvas first. Closely spaced wall labels reposition as needed, and PDF diagrams fit outward door swings and window symbols.

## Verification and limitations

All 114 automated tests and both Electron suites passed, including six reference projects and recovery across an abrupt application exit. The reference estimate was ₹47,900 at ₹100/sq ft for 479 sq ft of selected net coverage.

Measurements with unresolved geometry or uncertain recess depth are flagged in the Planner and reports. Recovery restores the last completed autosave into an unsaved copy. A project starts fresh undo history when reopened. Voice testing used the real offline model, reviewed mock transcriptions and simulated media devices. Live microphone recognition, Windows system DPI changes and macOS remain manual checks.

The Windows setup version and embedded archive were verified without running Setup. SHA-256 `1d36df4cabac32c6ebe236583bdcb1458a7ebb32f5ef2abf311aa58611dca311`.

## Phase 8 development preview

Adds macOS menu, Dock, shortcut and login support, separate Intel and Apple Silicon build targets and cross-platform project tests. Restores Furniture Library microphone access for trusted windows. Windows regression checks passed. Native Mac verification, signing and notarization are pending. The published Windows 1.3.0 installer predates these changes.
