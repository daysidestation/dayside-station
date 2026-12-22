// YouTube creates and reuses its share panel after navigation. Read the
// actual copy field at click time so the selected Start at value travels.
(() => {
  const panels = 'yt-unified-share-panel-renderer, ytd-unified-share-panel-renderer, ytmusic-unified-share-panel-renderer';
  function insert() {
    for (const panel of document.querySelectorAll(panels)) {
      const row = panel.querySelector('ytd-share-target-renderer, yt-share-target-renderer, yt-third-party-share-target-renderer')?.parentElement
        || panel.querySelector('yt-third-party-share-target-section-renderer #contents, #share-targets #contents, #share-targets');
      if (!row || row.querySelector('[data-dayside-share]')) continue;
      const button = document.createElement('button');
      button.dataset.daysideShare = '';
      button.type = 'button';
      button.setAttribute('aria-label', 'Share to Dayside');
      button.style.cssText = 'background:none;border:0;cursor:pointer;display:inline-flex;flex:0 0 80px;flex-direction:column;align-items:center;gap:8px;color:var(--yt-spec-text-primary,inherit);font:13px Roboto,sans-serif;padding:0 4px';
      const badge = document.createElement('span');
      badge.style.cssText = 'display:grid;place-items:center;width:64px;height:64px;border-radius:50%;background:#dfa73a;color:#16171b;font:700 21px system-ui';
      badge.textContent = 'DS';
      button.append(badge, 'Dayside');
      button.addEventListener('click', event => {
        if (!event.isTrusted) return;
        event.stopPropagation();
        const field = panel.querySelector('input#share-url, #share-url input, input[readonly]');
        const url = field?.value || location.href;
        chrome.runtime.sendMessage({ type: 'youtube', url });
      });
      row.prepend(button);
    }
  }
  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; insert(); });
  }).observe(document.body, { childList: true, subtree: true });
  insert();
})();
