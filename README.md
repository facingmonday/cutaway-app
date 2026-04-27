# Cutaway

Cutaway is a local desktop app for quickly reviewing and trimming batches of videos. It is built with Electron, React, TypeScript, Vite, SQLite, and bundled FFmpeg/FFprobe binaries.

The app is designed for fast folder-based workflows: pick an input folder, choose an output folder, review each video, set trim points, save the result, skip clips you do not need, and keep moving.

## Features

- Batch video review with input and output folder selection
- Saved projects with persisted clip state
- Fast trim controls with start/end markers, range playback, reset, skip, and trim/save actions
- Frame export from the current video
- Media gallery and project history views
- Preferences for default trim offsets, output format, trim mode, and auto-advance behavior
- Local SQLite storage in the Electron user data directory
- Bundled FFmpeg/FFprobe support through `ffmpeg-static` and `ffprobe-static`

## Requirements

- macOS
- Node.js 20 or newer recommended
- npm

Electron Forge currently has a DMG maker configured, so packaged distributables are targeted at macOS.

## Setup

Install dependencies:

```sh
npm install
```

Rebuild native Electron dependencies if needed:

```sh
npm run rebuild:native
```

The dev command runs this rebuild step automatically before starting the app.

## Development

Start the app in development mode:

```sh
npm run dev
```

This command:

- Rebuilds the native `better-sqlite3` dependency for Electron
- Compiles the Electron main/preload TypeScript
- Starts the Vite renderer dev server at `http://127.0.0.1:5173`
- Watches Electron source files
- Launches Electron and restarts it when built Electron files change

## Commands

Run TypeScript type checking:

```sh
npm run typecheck
```

Build the Electron main/preload process only:

```sh
npm run build:electron
```

Build the full app for production:

```sh
npm run build
```

Create an unpacked Electron app:

```sh
npm run package
```

Create a distributable macOS DMG:

```sh
npm run make
```

Rebuild native modules manually:

```sh
npm run rebuild:native
```

## Build Outputs

Generated files are ignored by git:

- `dist/` contains the built renderer app
- `dist-electron/` contains the compiled Electron main/preload code
- `out/` contains Electron Forge package and maker output

## Deploy / Release

There is no separate deploy or publish script configured yet.

For a local release build, run:

```sh
npm run make
```

Electron Forge will build the app and write the distributable output under `out/`. If you later add signing, notarization, auto-updates, or a publishing target, this section should be updated with those release steps.

## Project Structure

```text
src/main/       Electron main process, filesystem, database, FFmpeg work
src/preload/    Electron preload bridge exposed to the renderer
src/renderer/   React renderer app and UI
src/shared/     Shared TypeScript types
```

## Notes

- Cutaway stores local app data in Electron's user data directory.
- The current SQLite database file is named `cutaway.sqlite`.
- Video processing uses local binaries and local files; no cloud upload is required.
