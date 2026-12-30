// MV3 service worker: clicking the toolbar action opens the standalone
// app.html tab so crawling/exporting runs in a normal tab and is never
// interrupted by service-worker suspension or popup teardown.
//
// No network requests are made here; all requests happen in app.html and are
// restricted to https://*.douban.com/* by the guarded fetch and host permissions.

export const APP_PAGE = "app.html";

export async function openAppTab() {
  const url = chrome.runtime.getURL(APP_PAGE);
  try {
    const existing = await chrome.tabs.query({ url });
    if (existing.length > 0) {
      const tab = existing[0];
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId !== undefined) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
      return tab;
    }
  } catch {
    // Fall through to creating a fresh tab if querying/focusing is unavailable.
  }
  return chrome.tabs.create({ url, active: true });
}

if (typeof chrome !== "undefined" && chrome.action?.onClicked) {
  chrome.action.onClicked.addListener(() => {
    void openAppTab();
  });
}
