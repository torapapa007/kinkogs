// Kinkogs MV3 Service Worker
// 状態はグローバル変数に保持せず、chrome.storage / IndexedDB のみを使用します。
import { runProgressiveSync } from './discogs';
import { setStopRequested } from './storage';

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error('Failed to set sidePanel behavior:', err));

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'OPEN_FULLSCREEN') {
    (async () => {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.storage.session.set({
        returnTabId: activeTab?.id ?? null,
        returnWindowId: activeTab?.windowId ?? null,
        focusNodeId: typeof message.focusNodeId === 'string' ? message.focusNodeId : null,
      });
      await chrome.tabs.create({
        url: chrome.runtime.getURL('full.html'),
        active: true,
      });
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message?.type === 'CLOSE_SELF_TAB') {
    (async () => {
      const tabId = sender.tab?.id;
      if (typeof tabId === 'number') {
        await chrome.tabs.remove(tabId);
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message?.type === 'START_BG_SYNC') {
    const resumeOnly = Boolean(message.resumeOnly);
    void runProgressiveSync(resumeOnly);
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === 'PAUSE_BG_SYNC') {
    (async () => {
      await setStopRequested(true);
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});
