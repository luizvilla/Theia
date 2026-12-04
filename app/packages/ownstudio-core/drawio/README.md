# draw.io's viewer, for the wiring diagrams (V12, Q271)

- `viewer-static.min.js`: draw.io's viewer, version 32.7.10, from [jgraph/drawio](https://github.com/jgraph/drawio)
  (Apache-2.0, `LICENSE`).
- `stencils-twist.min.js`: draw.io's `stencils.min.js` (same version and licence), cut down to the two sets the
  TWIST drawings use (citrix, flowchart), so the viewer never asks the network for them.
- `export.cjs`: OwnStudio's. Renders a filled `.drawio` in a hidden Electron window, and writes SVG or PDF; any
  request that is not a file or data URL is refused and fails the export.
