# YouTube Title Only

A lightweight Manifest V3 Chrome extension that hides YouTube video thumbnails so you choose videos by their titles — not clickbait images.

## Why?

YouTube thumbnails are engineered to trigger impulse clicks. Removing them turns YouTube from a visual slot machine into a calm, readable list of titles — while keeping video playback, search, subscriptions, playlists, and comments completely intact.

## Features

- **Hide thumbnails (on by default):** Removes video thumbnails across the Home feed, Search, Subscriptions, Channel pages, Playlists, the watch-page sidebar, Shorts shelves, notification previews, and `m.youtube.com`. Also disables hover autoplay previews and strips preview images from end screens, post-video grids, and the seek bar.
- **Title-only mode (on by default):** Also hides channel avatars, channel names, view counts, upload dates, description snippets, and badges on video cards so literally only the title remains. Turn this toggle off anytime if you still want channel names and views without thumbnails.
- **Zero thumbnail flash:** Styles load at `document_start`, before YouTube paints the page, so thumbnails never flicker in and out.
- **Watch page stays intact:** The video player, playback controls, and the watch page's own title, channel info, description, and comments are never touched.
- **Instant live toggles:** Changes in the toolbar popup apply immediately to all open YouTube tabs (no reload required) and sync via `chrome.storage.sync`.

## Installation (Chrome / Chromium)

1. Download this repository:
   - **Git:** `git clone https://github.com/KaavinB/youtube-title-only.git`
   - **ZIP:** Click **Code → Download ZIP** and unzip it.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `youtube-title-only` folder.
5. Open or refresh YouTube. Optionally pin the extension in your toolbar to access the toggles quickly.

## Popup Controls

| Toggle | Default | Behavior |
| --- | --- | --- |
| **Hide thumbnails** | On | Master switch to hide thumbnails and collapse card layouts cleanly. |
| **Title only** | On | Hides avatars, channel names, views, descriptions, and badges on video cards. |

## Privacy & Permissions

- **Permissions requested:** `storage` only (to save and sync your toggle preferences).
- **Network / tracking:** None. Everything runs locally in your browser on `https://www.youtube.com/*` and `https://m.youtube.com/*`.

## Project Structure

| File | Purpose |
| --- | --- |
| `manifest.json` | Chrome Extension Manifest V3 configuration. |
| `styles.css` | Zero-FOUC CSS rules for hiding thumbnails/metadata and styling title cards. |
| `state.js` | Shared settings normalization and `chrome.storage.sync` helpers. |
| `content.js` | Syncs saved settings onto `<html>` data attributes in real time. |
| `popup.html`, `popup.css`, `popup.js` | Light/dark-aware toolbar popup UI. |
| `icons/` | 16, 48, and 128 px extension icons. |
| `tests/extension.test.mjs` | Zero-dependency automated test suite. |

## Running Tests

Requires Node.js 18+ (no `npm install` needed):

```sh
node --test tests/extension.test.mjs
```

> **Note:** YouTube updates its DOM markup periodically. If a thumbnail ever reappears on a specific page, add its selector to `styles.css` scoped under `:root:not([data-yt-hide-thumbnails="off"])`.

## Companion Extension

- **[X Newspaper Feed](https://github.com/KaavinB/x-newspaper-feed)** — Hides X's "For You" tab and replaces infinite scroll with a fixed daily post limit.

## License

[MIT](LICENSE)
