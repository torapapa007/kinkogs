# Chrome Web Store Listing — Kinkogs — Discogs Link Graph

> Last Updated: 2026-12-26

## Store Listing

**Extension Name** [REQUIRED]
`Kinkogs — Discogs Link Graph`

**Short Description** [REQUIRED]
`Explore your Discogs collection as a dynamic link graph in Chrome's Side Panel or fullscreen.`

**Detailed Description** [REQUIRED]
```
Visualize your Discogs record collection as an interactive link graph right inside Chrome's Side Panel or in a full-screen view.

Key features:
Side Panel Companion — Open Kinkogs alongside Discogs pages to see how the release, artist, or label you are browsing connects to your own collection, including owned count, peak era, and shared producers.
Full-Screen Exploration — Jump to a spacious full-screen graph view with one click, and return to the Side Panel anytime with the prominent Back button.
Original Release Years — Groups reissues under their original release era so you can see the decades that truly define your taste.
Producer & Artist Connections — Merges artists and producers into unified profiles to reveal hidden production links behind your favorite records.
Comfort Controls — Switch between System, Light, and Dark display modes, and choose from 4 font sizes up to extra-large bold.
Try Instantly — Includes built-in demo data so you can explore the graph before entering a Discogs token.

How to use:
1. Click the Kinkogs icon in Chrome's toolbar to open the Side Panel.
2. Click Settings and either load demo data or enter your Discogs username and Personal Access Token to sync your collection.
3. Browse any release, artist, or label page on discogs.com to see matching connections in your collection.
4. Click "全画面で表示する" (Open Fullscreen) for the full constellation graph, and click "Back" to return to the Side Panel.

Privacy:
Your Discogs username, Personal Access Token, and synced collection stay strictly on your local device inside your browser storage. Kinkogs does not send your collection or token to any third-party server other than Discogs itself when syncing.
```

**Category** [REQUIRED]
`Productivity` (or `Search Tools`)

**Single Purpose** [REQUIRED]
`Visualizes a user's Discogs record collection as an interactive link graph inside Chrome's Side Panel and a dedicated full-screen tab.`

**Primary Language** [REQUIRED]
`Japanese` (or `English`)

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `extension/public/icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Capture from live Chrome Side Panel | |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Capture from live Fullscreen Graph | |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Optional | |

> Note: Concept mockups are not recommended for final CWS submission — take actual screenshots of the running extension on Chrome at `1280×800`.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `sidePanel` | permissions | Opens the Kinkogs collection link graph companion panel in Chrome's Side Panel when the user clicks the toolbar icon, and reopens it when clicking "Back" from fullscreen view. |
| `storage` | permissions | Stores the user's Discogs username, Personal Access Token, theme mode, font size preference, and temporary return-tab ID locally in the browser. |
| `tabs` | permissions | Reads the active tab's URL and title so the Side Panel can match the currently viewed discogs.com release, master, artist, or label against the user's local collection and return to that tab from fullscreen view. |
| `https://api.discogs.com/*` | host_permissions | Fetches the user's Discogs collection metadata, release credits (producers), and master original release years directly using the user-provided Personal Access Token. |
| `https://www.discogs.com/*` | host_permissions | Matches currently viewed Discogs release, master, artist, and label pages in the Side Panel. |

## Privacy & Data Use

**Does the extension collect user data?** No (data is stored strictly locally on the user's device and communicated only directly between the user's browser and `api.discogs.com`).

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
Host a simple static privacy policy page (e.g., via GitHub Pages or a public Markdown link in `torapapa007/kinkogs` once public) stating that all data stays locally in the user's browser and connects only to `api.discogs.com`.

## Distribution

- **Visibility**: Public (or Unlisted while testing)
- **Regions**: All regions

## Developer Info

- **Publisher Name** [REQUIRED]: `torapapa007`
- **Contact Email** [REQUIRED]: *(set in Chrome Developer Dashboard)*
- **Homepage / Support URL**: `https://github.com/torapapa007/kinkogs`

## Package ZIP

Upload **ONLY** the built contents inside `extension/dist/` (already packaged as `exports/kinkogs-extension-v0.1.0.zip` — excludes `node_modules/`, `.git/`, source code, and `CHROMEWEBSTORE.md`).

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 0.1.0 | 2026-12-26 | Initial MV3 release: Side Panel companion, Fullscreen graph with Back button, demo data, System/Light/Dark themes, 4 font sizes up to 22px bold | Draft |
