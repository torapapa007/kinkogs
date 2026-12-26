# Kinkogs
Link Graph from Your Discogs Collection

[日本語のREADMEはこちら](README.ja.md)

**Kinkogs** is a local-first web app (PC / Android / iOS PWA) that visualizes your Discogs record collection as a dynamic, **Obsidian-style link graph** — revealing which eras, artists, producers, labels, and styles shape your taste.

## Features
- **Persistent Sync Engine (Up to 5,000+ Releases)**: Queues Discogs API jobs in `node:sqlite`, so syncing continues and resumes cleanly even if you close your browser or phone. Displays progress, estimated time remaining (ETA), recent cover art, rate-limit status, and an optional mid-sync preview button for collections over 500 releases.
- **Original Release Year Resolution**: Fetches `GET /masters/{master_id}` (deduplicated per master) so reissues are grouped under their original release year instead of their pressing year, with `release.year` fallback when no master exists.
- **Person Deduplication & Role Controls**: Merges identical Discogs person IDs into a single node (highlighting dual Artist & Producer roles with distinct edge colors). Default view focuses on primary artists and core production roles (`Producer`, `Co-producer`, `Executive Producer`, `Arranged By`, `Mixed By`); engineers and session credits can be toggled on at any time.
- **WebGL + LOD Rendering**: Powered by `Sigma.js`, `graphology`, and a Web Worker `ForceAtlas2` layout for smooth exploration of large collections. Zoomed-out view emphasizes hub nodes and derived co-occurrence links; zooming in or toggling full view expands individual releases.
- **3-Pick Recommendation Engine (No External LLM Required)**: Suggests three unowned releases using Discogs API search and your graph weights:
  1. **Classic Fit** — top artist / era × style staple
  2. **Producer Link** — another artist's release verified via `GET /releases/{id}` `extraartists`
  3. **Label & Era Discovery** — high want-to-have gem from your favorite label and style
  Every recommendation transparently displays its basis scope (`global`, `node`, or `filter`), data unit (`master` or `release`), selection reason, Wantlist badge, and animated dashed links to anchor nodes on the graph.
- **Comfort & Customization**:
  - **System / Light / Dark** display modes (with theme-aware graph label outlines and hover pills)
  - **4 Font Size Presets**: `Normal` (`13px`) / `Large` (`16px`) / `X-Large` (`19px`) / `XX-Large Bold` (`22px`, weight `800`) — persisted in `localStorage`
  - **Kinkogs Brand Experience**: Launch splash screen (click/tap to skip) and persistent bottom-right logo badge
  - **Square Cover Art**: Full 1:1 album artwork display in the detail panel

## Getting Started (Windows / macOS / Linux)

**Requirement**: **Node.js 24+**

```powershell
# 1. Install dependencies
npm install

# 2. Build shared, server, and web workspaces
npm run build

# 3. Start (serves backend API + PWA at http://localhost:3001)
npm start
```

Open `http://localhost:3001` in your browser.  
Want to try it without a Discogs token? Click **"Try with demo data (180 releases)"** or **"5,000-release scale test data"** on the setup screen.

> **Security Note**: Your Discogs Personal Access Token and local SQLite database (`server/data/discogs-graph.db`) stay strictly on your local machine and are excluded via `.gitignore`.

## Development Mode

```powershell
# Backend server (port 3001)
npm run dev

# Frontend Vite dev server (port 5173, in another terminal)
npm run dev:web
```

## Android App (Standalone APK — No PC Server Required)

Download and install the latest standalone Android APK directly from GitHub Releases:

- **Latest Release**: [Kinkogs Android v1.0.2](https://github.com/torapapa007/kinkogs/releases/tag/v1.0.2) (`Kinkogs-v1.0.2.apk`)
- Connects directly to `https://api.discogs.com` via `CapacitorHttp` and stores data locally in `IndexedDB`.
- Includes built-in Demo Data (160 releases), progressive background credit syncing, automatic English/Japanese UI, System/Light/Dark modes, and 4 text sizes up to `22px` extra-bold.

## Chrome Extension (Manifest V3)

See [extension/README.md](extension/README.md) for the standalone Side Panel + Fullscreen Chrome extension (`extension/`).

## Using on Mobile via PWA (Android / iOS)
The server listens on `0.0.0.0:3001`.
1. Connect your phone to the same Wi-Fi network (or use **Tailscale** for secure remote access).
2. Open `http://<YOUR_PC_IP>:3001` in your mobile browser.
3. Choose **Add to Home Screen** to install Kinkogs as a full-screen PWA.

## Testing & Scale Benchmark

```powershell
# Run unit tests (node:test)
npm test

# Seed 5,000 synthetic releases for local scale testing
npm run seed -- --count=5000
```

## Development Process & AI-Assisted Workflow

This project was built using an **AI-assisted development workflow** (utilizing generative AI such as Gemini / ChatGPT as a pair-programming partner) to accelerate prototyping and ensure compliance with **modern web/PWA and Discogs API best practices**.

* **Architecture & Design (Author)**: Defined project requirements, designed the UI/UX, and carefully scoped Discogs API token handling and rate-limit management (keeping credentials strictly server-side) to ensure user security.
* **Implementation & Refactoring (AI-Assisted + Author Review)**: Leveraged AI to generate initial boilerplate code, followed by manual refactoring for readability, edge-case error handling, and security validation.
* **Testing & Verification (Author)**: Conducted end-to-end manual testing across various web environments, debugged runtime behaviors, and verified overall stability.

## License

This project is licensed under the [MIT License](LICENSE).
