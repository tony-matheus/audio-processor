# Audio Squoosh Starter (Vite + React)

A minimal, client‑only audio tool inspired by Squoosh:
- Probe with **MediaInfo (WASM)**
- Preview + waveform (WebAudio)
- Transcode with **FFmpeg.wasm** (MP3 / Opus / FLAC)

## Quick start
```bash
npm i
npm run dev
```

Then open the printed local URL and drop an audio file.

> First load of FFmpeg.wasm may take a bit (cached afterwards). Some builds may not include all encoders; the UI will still work but encoding could fail — check the Log panel.

## Build
```bash
npm run build
npm run preview
```

## Notes
- All processing is local in your browser.
- If you don’t use Tailwind, remove `src/index.css`, `postcss.config.js`, and `tailwind.config.js` and strip classNames.
