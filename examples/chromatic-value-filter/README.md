# Chromatic Value Filter (Sample Miruform Add-on)

A lightweight client-only add-on for testing Miruform's **Add-ons** installer and `StudioExtensions` API. It adds a multi-mode artist filter tool to both **Reference Board** and **Study (SRS)** modes, mounts into the **Tonal** dock category, persists preferences via `api.setSetting`, and cleans up all injected DOM/styles via `api.onUnload`.

## Included Filter Modes
- **Value Map** — 6-band false-color luminance map (deep indigo occlusion to ivory highlight)
- **Contour Edges** — charcoal edge-extraction lines on warm sketchbook tint
- **Old Master Sepia** — warm bistre chiaroscuro glaze with boosted midtone contrast
- **Chroma Check** — saturation booster for reading warm/cool temperature shifts

## How to Test
1. Open Miruform and click **Add-ons** in the top bar.
2. Either:
   - Click **Add Add-on (Folder)** and select `examples/chromatic-value-filter`, **or**
   - Click **Import .zip** and select `examples/chromatic-value-filter.zip`.
3. Open any deck in **Study (SRS)** or **Reference Board** mode (click any reference image to open the stage).
4. In the side toolbar under **All** or **Tonal**:
   - Click **Value Map** (or press `Shift+F`) to toggle the filter on/off.
   - Click **Filter Modes** to switch modes, toggle inversion, or toggle applying the filter across the Reference Board gallery grid (preferences persist automatically across reloads).
5. Try clicking **Disable** in the **Add-ons** modal to verify clean teardown without restarting.
