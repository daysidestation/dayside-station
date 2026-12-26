const WIDTH = 440, HEIGHT = 680;

/**
 * A bookmark that shares the page it is pressed on. It opens a window of one fixed size, in the
 * middle of the screen the browser is on: `availLeft` and `availTop` say where that screen starts.
 */
export const bookmarklet = station => 'javascript:' + `(()=>{const s=screen,w=${WIDTH},h=${HEIGHT};` +
  `open('${new URL(station).origin}/share#url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title.slice(0,300)),'_blank',` +
  `'popup,noopener,noreferrer,width='+w+',height='+h+',left='+Math.round((s.availLeft||0)+(s.availWidth-w)/2)+',top='+Math.round((s.availTop||0)+(s.availHeight-h)/2))})()`;

/** The settings section it is dragged from. Shown once there is a station for it to open. */
export async function bookmarkletSettings(root, browser) {
  root.innerHTML = `<h2>Bookmarks bar</h2>
    <p>Drag this to your bookmarks bar. Press it on any page to share that page in a small window.</p>
    <div class="line"><a class="button" draggable="true">Share to Dayside</a></div>`;
  const link = root.querySelector('a');
  // Its place is the bookmarks bar. Pressed here it would only share this page.
  link.addEventListener('click', event => event.preventDefault());
  const show = station => {
    root.hidden = !station;
    if (station) link.href = bookmarklet(station);
  };
  browser.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.station) show(changes.station.newValue); });
  show((await browser.storage.local.get('station')).station);
}
