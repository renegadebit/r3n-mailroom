# R3N office suite icons

The editable master is `r3n-mailroom-icon.svg`. Mailroom uses two sorting trays; Ledger uses a bound book with three rows. Both use the same 512-unit canvas, charcoal `#101012` tile (16-unit inset, 480-unit square, 104-unit corner radius), and red `#ed2333` symbol. Keep the exterior transparent and the artwork flat, with bold silhouettes and no lettering.

Regenerate `icon.png` (512px) and `icon.ico` (16, 20, 24, 32, 40, 48, 64, 128, 256px) with `npx electron scripts/make-icons.cjs` from the project root. Unset `ELECTRON_RUN_AS_NODE` first if your shell sets it. Existing window, tray and installer references use these files.

The approved AI-generated exploration is `icon-concepts/r3n-suite-concept.png`; production assets are drawn from SVG for repeatable rendering. `npx electron scripts/preview-icon-concepts.cjs` renders the production pair with actual 16, 24 and 32px samples, expecting the sibling `r3n-ledger` checkout.
