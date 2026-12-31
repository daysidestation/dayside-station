import { pagePicture } from './page-picture.js';

const asked = async (browser, { tab, frame }, address) => {
  const [answer] = await browser.scripting.executeScript({ target: { tabId: tab, frameIds: [frame ?? 0] }, func: pagePicture, args: [address] })
    .catch(error => { console.error('The page could not be asked for its picture', error); return []; });
  return answer?.result ?? null;
};

/** The part of a picture that is in the window, cut out of a photograph of the tab. */
async function photographed(browser, windowId, { box, width }) {
  const shot = await createImageBitmap(await (await fetch(await browser.tabs.captureVisibleTab(windowId, { format: 'png' }))).blob());
  const scale = shot.width / width;
  const left = Math.max(0, box.x * scale), top = Math.max(0, box.y * scale);
  const wide = Math.min(shot.width, (box.x + box.width) * scale) - left, high = Math.min(shot.height, (box.y + box.height) * scale) - top;
  if (wide < 1 || high < 1) return null;
  const canvas = new OffscreenCanvas(Math.round(wide), Math.round(high));
  canvas.getContext('2d').drawImage(shot, left, top, wide, high, 0, 0, canvas.width, canvas.height);
  const exact = await canvas.convertToBlob({ type: 'image/png' });
  return asData(exact.size < 5e6 ? exact : await canvas.convertToBlob({ type: 'image/jpeg', quality: .85 }));
}

async function asData(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768));
  return `data:${blob.type};base64,${btoa(text)}`;
}

/**
 * The picture that was right-clicked: `{ data, words, seen }`, or null. The page hands it over where it can. A picture of another site may be kept from
 * the page, so then it is asked for from here, and at last taken as it is shown (`seen`), which can be smaller than it is.
 */
export async function takePicture({ picture: address, ...from }, { browser }) {
  if (!address) return null;
  const found = await asked(browser, from, address);
  if (found?.data) return { data: found.data, words: found.words };
  const words = found?.words ?? '';
  if (/^https?:/i.test(address)) {
    const blob = await fetch(address, { credentials: 'omit' }).then(answer => (answer.ok ? answer.blob() : null)).catch(() => null);
    // The page puts it in a form that every browser shows, and in a size that can be kept.
    const whole = blob?.type.startsWith('image/') && blob.size < 20e6 ? await asked(browser, from, await asData(blob)) : null;
    if (whole?.data) return { data: whole.data, words };
  }
  // A frame says where the picture is in the frame, not in the window.
  if (!found?.box || from.frame) return null;
  const data = await photographed(browser, from.window, found).catch(() => null);
  return data && { data, words, seen: true };
}
