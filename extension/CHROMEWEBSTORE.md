# Chrome Web Store Listing — Kinkogs - Link Graph for Discogs

> Last Updated: 2026-12-26

## Store Listing

**Extension Name** [REQUIRED]
`Kinkogs - Link Graph for Discogs`

**Short Description** [REQUIRED]
`Explore your Discogs collection as a dynamic link graph in Side Panel or fullscreen. Unofficial tool.`

**Detailed Description** [REQUIRED]
```
Visualize your Discogs record collection as an interactive link graph right inside Chrome's Side Panel or in a full-screen view.

Unofficial companion tool. Not affiliated with or endorsed by Discogs.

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
Your Discogs username, Personal Access Token, and synced collection stay strictly on your local device inside your browser storage. Kinkogs does not operate any developer backend server and does not transmit your token or data to any third party other than Discogs itself (api.discogs.com) when syncing.
```

**Category** [REQUIRED]
`Productivity` (or `Search Tools`)

**Single Purpose** [REQUIRED]
`Visualizes a user's Discogs record collection as an interactive link graph inside Chrome's Side Panel and a dedicated full-screen tab.`

**Primary Language** [REQUIRED]
`English` (UI automatically displays Japanese when the browser locale is `ja`, and English for all other locales)

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `extension/public/icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Capture from live Chrome Side Panel | |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Capture from live Fullscreen Graph | |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Optional | |

> Note: Capture actual screenshots from the running extension in Chrome (not mockups) at `1280×800`.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `sidePanel` | permissions | Opens the Kinkogs collection link graph companion panel in Chrome's Side Panel when the user clicks the toolbar icon, and reopens it when clicking "Back" from fullscreen view. |
| `storage` | permissions | Stores the user's Discogs username, Personal Access Token, theme mode, font size preference, and temporary return-tab ID locally in the browser. |
| `tabs` | permissions | Reads the active tab's URL and title in memory only so the Side Panel can match the currently viewed discogs.com release, master, artist, or label against the user's local collection and return to that tab from fullscreen view. Tab URLs are never stored or transmitted. |
| `https://api.discogs.com/*` | host_permissions | Fetches the user's Discogs collection metadata, release credits (producers), and master original release years directly from the official Discogs API using the user-provided Personal Access Token. |

## Privacy & Data Use

**Does the extension collect user data?** No (all data stays strictly locally in browser storage and is communicated only directly between the user's browser and `https://api.discogs.com` during sync).

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
`PRIVACY.md` is prepared at the repository root. Once the repository is set to **Public** (or hosted via GitHub Pages), paste the live public URL:
`https://github.com/torapapa007/kinkogs/blob/main/PRIVACY.md`

## Distribution

- **Visibility**: Public (or Unlisted while testing)
- **Regions**: All regions

## Developer Info

- **Publisher Name** [REQUIRED]: `torapapa007`
- **Contact Email** [REQUIRED]: *(set in Chrome Developer Dashboard)*
- **Homepage / Support URL**: `https://github.com/torapapa007/kinkogs`

## Package ZIP

Upload: `exports/kinkogs-extension-v1.0.0.zip` (built exclusively from `extension/dist/` — excludes `node_modules/`, `.git/`, source code, and `CHROMEWEBSTORE.md`).

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.0.0 | 2026-12-26 | Initial public CWS package: trademark-safe name (`Kinkogs - Link Graph for Discogs`), minimized `host_permissions` (`api.discogs.com` only), Side Panel companion, Fullscreen graph with Back button, demo data, System/Light/Dark themes, 4 font sizes up to 22px bold | Ready to Submit |

## Review Notes (Paste into CWS "Test instructions" field)

```
No Discogs account or API token is required to test this extension!
The UI automatically adapts to the browser language (English by default, Japanese for `ja` locales).
1. Click the Kinkogs icon in Chrome's toolbar to open the Side Panel.
2. Click "Settings" → click "Demo Data (160)".
3. The interactive link graph and collection insights populate immediately using bundled local demo data.
4. Click "Open Fullscreen" to test the dedicated fullscreen tab, and click the top-right "Back" button to return to the Side Panel.
5. Appearance (System / Light / Dark) and Text Size presets can be toggled inside Settings / the left filter drawer.

This is an unofficial companion tool and is not affiliated with or endorsed by Discogs.
All requests go directly from the user's browser to https://api.discogs.com only when the user explicitly initiates a sync with their own Personal Access Token.
```
