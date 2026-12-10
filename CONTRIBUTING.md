# Contributing to ShipLog

Thanks for your interest in ShipLog! Bug reports, polish, and pull requests are welcome.

## Development setup

Requires Node.js 20+.

```sh
npm install
npm run dev       # Electron + Vite dev server with hot reload (F12 opens DevTools)
```

## Checks to run before opening a PR

```sh
npm run typecheck # TypeScript checks for main, preload, and renderer
npm test          # Vitest unit tests (file format, notes indent, simulation, sprites)
npm run test:e2e  # Builds the app and runs Playwright Electron end-to-end tests
```

## Pixel art & font tools

- **Pixel typeface**: Glyphs live in `scripts/build-font.mjs`. After changing a glyph, run `npm run font` to regenerate `src/renderer/src/assets/shiplog-pixel.otf`.
- **Sprite contact sheets**: Set `SHIPLOG_SHEET_DIR=out/sheets` and run `npx vitest run sprites` to export PNG contact sheets of all vessels, full scenes, and frame timing without opening the app.

## Packaging locally

```sh
npm run pack      # Builds an unpacked ShipLog executable in dist/
npm run dist      # Builds platform installers/executables in dist/
```
