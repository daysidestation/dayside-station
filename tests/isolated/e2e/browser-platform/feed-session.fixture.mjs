// Stand-in sessions for the Feed runtime tests. Feed keeps offline queues and
// caches per signed-in account: userScope() in feedOfflineStore.js accepts only
// a three-part token whose payload carries hid, sub, aid, sid and a future exp,
// and names the owner JSON.stringify([hid, sub]). A signed-out page has no
// offline storage at all, so every test that seeds or reads it signs in first.
const HOME = 'home';
const EXPIRES = 4102444800; // 2100-01-01, in seconds

function encodedClaims(claims) {
  const json = JSON.stringify(claims);
  return typeof Buffer === 'undefined' ? btoa(json) : Buffer.from(json).toString('base64');
}

export function feedToken(sub = 'reader', hid = HOME) {
  return 'header.' + encodedClaims({ hid, sub, aid: 'a', sid: 's', exp: EXPIRES }) + '.signature';
}

export function feedOwner(sub = 'reader', hid = HOME) {
  return JSON.stringify([hid, sub]);
}

export function feedStorageKeys(sub = 'reader', hid = HOME) {
  const owner = feedOwner(sub, hid);
  return {
    pending: 'feed:pending-mutations:' + owner,
    annotationQueue: 'feed:annotation-queue:v2:' + owner,
    annotationCache: 'feed:annotation-cache:v2:' + owner,
  };
}

// Signs a page or a whole context in before its first script runs. A token
// already in storage wins, so a later account switch survives a reload.
export function signIn(target, sub = 'reader') {
  return target.addInitScript(token => {
    if (!localStorage.getItem('ds_token')) localStorage.setItem('ds_token', token);
  }, feedToken(sub));
}
