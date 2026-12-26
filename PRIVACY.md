# Privacy Policy — Kinkogs - Link Graph for Discogs

_Last updated: 2026-12-26_

**Kinkogs - Link Graph for Discogs** ("Kinkogs") is an unofficial, open-source browser extension for visualizing your own Discogs record collection as a link graph. Kinkogs is **not affiliated with, endorsed by, or sponsored by Discogs**.

## 1. Data Stored Locally on Your Device
Kinkogs stores the following information **strictly locally** inside your browser (`chrome.storage.local`, `chrome.storage.session`, and `IndexedDB`):

- Your Discogs username and Personal Access Token (only if you choose to connect your Discogs account)
- Your synced Discogs collection metadata (titles, release years, master original years, artists, producers/credits, labels, genres/styles, and cover image URLs)
- Your display preferences (theme mode and font size preset)
- Temporary return tab/window IDs in `chrome.storage.session` so the **Back** button in fullscreen view can return you to Chrome's Side Panel

## 2. Data Transmission
- Kinkogs operates **without any developer-operated backend server**.
- When you start a collection sync, your browser sends requests **directly** to the official Discogs API (`https://api.discogs.com`) using the Personal Access Token you provided.
- No collection data, authentication credentials, browsing history, or analytics are transmitted to the extension developer or to any third-party analytics/advertising service.

## 3. Active Tab Access (`tabs` permission)
Kinkogs reads the URL and title of the currently active tab solely in memory to check whether you are viewing a `discogs.com` release, master, artist, or label page and highlight matching items from your local collection inside the Side Panel. Tab URLs are **never stored, logged, or transmitted off your device**.

## 4. Data Sharing & Sale
Kinkogs does **not** sell, rent, or share any user data with third parties.

## 5. Data Deletion
You can remove all locally stored data at any time by clearing extension storage or uninstalling the Kinkogs extension from Chrome (`chrome://extensions/`).

## 6. Contact
If you have any questions about this Privacy Policy, please open an issue at:
https://github.com/torapapa007/kinkogs
