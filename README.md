# Watercolor Scan

A local browser editor for scanned watercolor artwork. Estimate paper color and grain across a batch, clean the background, adjust pigments, crop, white out stray marks and export in order.

[Try Watercolor Scan](https://tools.uarrr.org/watercolorscan/) · [Contribute](CONTRIBUTING.md)

## Run locally

Use Python 3 from this directory and open [the editor](http://127.0.0.1:8080/) in a modern browser.

    python3 -m http.server 8080 --bind 127.0.0.1 --directory web

The web directory is the editable source and can also be served directly over HTTPS. No build, account or backend is required. Workers need an HTTP origin.

## Privacy and recovery

The editor processes files on your device. It uses IndexedDB to save one batch of originals and edit settings. Anyone using the same browser profile can reopen it. The editor checks expiry on startup and clears drafts older than 24 hours. Use the × above the artwork list and confirm to discard the batch. Removing the last artwork also clears the draft. Your original files stay untouched. Export before closing if storage is unavailable or you need permanent copies. Clearing site data also clears recovery and local preferences.

## Rearrange

In Watercolor Scan, open Rearrange and draw a loop. Drag a cutout to move it, pull a corner to resize it, or use the handle above it to rotate. Use arrows to nudge by one scan pixel or Shift and arrows for ten. Hold Shift while rotating to snap near quarter turns. Escape cancels the current selection and its transforms. Click or tap outside to set the selection. To move that artwork again, draw a new loop around it. Opening Rearrange brings off-page pieces into view. Done sets the selection and returns to the editor.

Run `node rearrange-smoke.mjs` with Playwright, Chromium and WebKit against the local server above.

## Adjustments

Open the sliders icon above the scans. On a phone, open Edit and expand Adjustments. The paper controls affect cleanup. Light, color and mixer controls work on the cleaned image. The eye temporarily disables a group and the curved arrow resets it. Hold Shift while dragging for finer steps, double-click a slider to reset it, or type a value. Undo and redo are per artwork for the current editing session.

Choose a swatch in Color mixer or pick a spot on the painting. A new pick replaces the sampled range. The six standard ranges retain their settings. The live preview is downsampled and estimates paper changes while you drag. The full-resolution result replaces it before Save becomes available.

Copy and Paste transfer adjustments between scans. Apply to all keeps each scan’s paper profile, sample, framing and Whiteout marks. Use the plus beside Presets to save named adjustments or choose a default for new scans. Presets stay in local storage until deleted or browser site data is cleared. They contain settings only.

## Code map

- app.js runs the editor. batch.js coordinates previews, background work and export.
- worker.js handles pixel processing and encoding. paper.js, profiles.js, color.js and frame.js implement analysis, color and composition.
- draft.js manages browser storage. welcome.js starts the app.

See [CONTRIBUTING.md](CONTRIBUTING.md) for a synthetic browser test.

## License and credits

Original editor code copyright 2026 Marcel Wichmann. Licensed under [GNU GPL version 3 only](LICENSE), without warranty. SPDX identifier GPL-3.0-only.

The hosted site's comics, portrait, illustrations, mascot, guides and personal contact details are excluded from this distribution and the code license. This edition uses a simple page symbol and omits the hosted gallery and email request flow.

Third-party components retain their own licenses.

- client-zip 2.6.0 by David Junger, MIT. Notice in web/client-zip.js. [Upstream source](https://github.com/Touffy/client-zip).
- Adapted liquid-glass 0.3.0 CSS and SVG filter, MIT. Notice in web/style.css.
- Fraunces by the Fraunces Project Authors, [SIL Open Font License 1.1](web/fraunces-license.txt).
- polygon-clipping, MIT. [License and credits](web/polygon-clipping-license.txt).
