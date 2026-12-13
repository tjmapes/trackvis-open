# TrackVis

A music visualizer that runs on your own computer. Drop in a track and some artwork, design an audio-reactive scene, and export an MP4 for Instagram, TikTok or YouTube Shorts. There's no generative AI and no account, and nothing goes to anyone else's server: your music and artwork stay on your machine.

- Square (1:1) and vertical (9:16) formats
- Audio-reactive waveforms in several styles
- Photo, video, text, shapes, hand-drawn elements, emoji and streaming-service icons as layers
- A starter library of templates
- Undo/redo, layer ordering, snapping, masks, text effects and intro animations
- MP4 export (H.264 + AAC) through FFmpeg

## Install

You need **Node.js 20+** and **FFmpeg** on your `PATH`.

```bash
# macOS
brew install node ffmpeg
# Debian / Ubuntu
sudo apt install nodejs npm ffmpeg
```

Then:

```bash
git clone https://github.com/tjmapes/trackvis-open.git
cd trackvis-open
npm install
npm run dev
```

Open **http://localhost:5173**. That's it. No configuration is needed.

### Or with Docker

No Node or FFmpeg install is required:

```bash
docker build -t trackvis .
docker run --rm -p 3000:3000 trackvis
```

Then open **http://localhost:3000**.

## Using it

1. **Add a track.** An MP3 or WAV. Use *Add a track* at the bottom of the screen.
2. **Add artwork.** Album art works well. Open *Media* in the left rail to upload a photo or video, or start from *Templates*.
3. **Make it yours.** *Text* for headlines, *Waveform* for the visualizer, *Layers* to rearrange the scene. Click anything on the canvas to select it.
4. **Preview, then download.** *Preview* plays your clip; *Download* exports an MP4.

Your scene is saved in the browser automatically. Use *Save as template* in the menu to keep a design you want to reuse.

## Settings

Everything works out of the box. To change limits such as upload size, clip length or export quality, copy `.env.example` to `.env` and edit it.

## Development

```bash
npm run dev        # Express (port 3000) + Vite (port 5173) with live reload
npm test           # fast unit tests, no browser needed
npm run test:e2e   # Playwright browser tests
npm run build      # production bundle in dist/; `npm start` then serves it on port 3000
```

How the code is organized, and the rules the tests enforce, are in [CLAUDE.md](./CLAUDE.md). It's written for AI coding assistants, but it's the best map for people too. Read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request.

## License

TrackVis is free software under the **GNU Affero General Public License v3.0** ([LICENSE](./LICENSE)). You can use, study, change and share it. If you distribute it, or run a modified version for other people over a network, you must share your source under the same license.

Bundled third-party code and artwork keep their own licenses. See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
