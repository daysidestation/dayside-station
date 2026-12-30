import { encodeContentId } from './contentIdPath.js';
import { getToken } from './auth.js';
import { ownSignIn, stationOrigin } from './stationAddress.js';
import {readRequestContextHeaders} from './requestContextHeaders.mjs';
import getLogger from './logging/Logger.js';
import { getDeviceId } from './deviceIdentity.js';
import { inPhoneApp } from './daysideKiosk.js';
import { afterRefusedChange, askedBeforeSignIn, beforePhoneChange, phoneIsSomebodyElses, phonePerson, phoneSessionIsGood, phoneSignInState, signPhoneIn, typedSignInRefused } from './phoneSignIn.js';
import { isRestartFailure, noteFailure, noteSuccess } from './backendAvailability.mjs';

/**
 * Headers every call from this module carries.
 *
 * `X-Dayside-Device` is the answer to "which machine is calling". All frontend
 * traffic arrives from the docker network, so `req.ip` is one shared address for
 * the whole house — on 2026-08-16 that put the garage fitness kiosk and the
 * piano tablet behind the same proxy address and sent the investigation after
 * the wrong screen.
 *
 * NOT carried by media traffic: `<video>`/dash segment fetches are issued by
 * the element itself and cannot be given custom headers. Those requests are
 * identified by the `?session=` query param instead (see PlayResponseService).
 *
 * `X-Dayside-Person` is whose page this is, in the phone app only: home refuses
 * a change when somebody else is signed in by then. It grants nothing.
 *
 * @param {string|null} token
 * @param {boolean} [withContentType]
 * @returns {Object}
 */
export function buildHeaders(token, withContentType = true) {
    const person = phonePerson();
    return {
        ...readRequestContextHeaders(),
        ...(withContentType ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
        'X-Dayside-Device': getDeviceId(),
        ...(person ? { 'X-Dayside-Person': encodeURIComponent(person) } : {}),
    };
}

// In dev mode, Vite proxy handles forwarding to backend (see vite.config.js)
// In production, frontend and backend are served from same origin
const getBaseUrl = stationOrigin;

function requestToken() {
    const own = ownSignIn();
    if (own) return own.token;
    try { return getToken(); }
    catch { return null; } // Same-origin requests can still authenticate with cookies.
}

/** What a caller adds, as [name, value] pairs: from a plain object, a list of pairs or Headers. */
function added(headers) {
    if (!headers || typeof headers !== 'object') return [];
    const pairs = typeof headers[Symbol.iterator] === 'function' ? [...headers] : Object.entries(headers);
    return pairs.filter(([, value]) => value != null);
}

/**
 * Whether the caller brings its own proof, such as a take's controller token. Then the request is not the page's
 * person's: it does not name them, and a refusal says nothing about their sign-in.
 */
const bringsOwnProof = headers => added(headers).some(([name]) => name.toLowerCase() === 'authorization');

function setHeader(headers, name, value) {
    for (const known of Object.keys(headers)) if (known.toLowerCase() === name.toLowerCase()) delete headers[known];
    if (value != null) headers[name] = value;
}

function prepareApiRequest(path, { method = 'GET', data, body, contentType, signal, ifMatch, withContentType = true, keepalive = false, headers: extraHeaders = null } = {}) {
    const route = path.replace(/^\/|\/$/g, '');
    const url = `${getBaseUrl()}/${route}`;
    const requestBody = body === undefined ? data : body;
    const multipart = typeof FormData !== 'undefined' && requestBody instanceof FormData;
    const serializedBody = body !== undefined
        ? body
        : data === undefined
            ? undefined
            : multipart ? data : JSON.stringify(data);
    const headers = buildHeaders(requestToken(), withContentType && !multipart);
    if (ifMatch != null) headers['If-Match'] = ifMatch;
    if (contentType) headers['Content-Type'] = contentType;
    // A caller that speaks for a named device (a game host's fleet screen) may
    // replace the default X-Dayside-Device, and one with a proof of its own the
    // Authorization; nothing else is meant to go here.
    for (const [name, value] of added(extraHeaders)) setHeader(headers, name, value);
    if (bringsOwnProof(extraHeaders)) setHeader(headers, 'X-Dayside-Person', null);
    const options = {
        method,
        headers,
        signal,
        ...(keepalive ? { keepalive: true } : {}),
        ...(serializedBody === undefined ? {} : { body: serializedBody }),
    };
    return { url, options };
}

const aboutSignIn = path => path.replace(/^\/+/, '').startsWith('api/v1/auth/');

/** On a page of the phone app a 401 has the phone signed in again. Null anywhere else, and for the sign-in's own requests. */
const phoneSignedIn = (status, path, askedAt) => {
    if (status !== 401 || !inPhoneApp() || aboutSignIn(path)) return null;
    // Sent before the phone was signed in again, answered after.
    return askedBeforeSignIn(askedAt) ? Promise.resolve(true) : signPhoneIn();
};

/**
 * Why this may not go out, as a status; null when it may. In the phone app nothing does once somebody else is signed
 * in (401), until the page starts over, and no change while home does not say who is signed in (503).
 */
async function heldBack(path, method = 'GET') {
    if (!inPhoneApp()) return null;
    const known = method === 'GET' || aboutSignIn(path) || await beforePhoneChange();
    if (phoneSignInState().over) return 401;
    return known ? null : 503;
}

/** Whether home refused this because somebody else is signed in now. The page then starts over. */
export async function fromAnotherPerson(response) {
    if (response?.status !== 409 || !inPhoneApp()) return false;
    const body = await response.clone().json().catch(() => null);
    if (body?.code !== 'other_person') return false;
    phoneIsSomebodyElses();
    return true;
}

const isContext = path => path.replace(/^\/+/, '').split('?')[0] === 'api/v1/auth/context';

/** What became of the typed sign-in this was sent with, when home did not accept it (`typedSignInRefused`). */
async function typedSignIn(response, path, token) {
    if (!token || !inPhoneApp()) return null;
    const asked = response?.ok && isContext(path);
    if (!asked && (response?.status !== 401 || aboutSignIn(path))) return null;
    const body = await response.clone().json().catch(() => null);
    if (asked) return body && !body.user ? typedSignInRefused(token, { theirs: body }) : null;
    return typedSignInRefused(token, { said: body?.code === 'signed_out' });
}

/** A change is refused: what the page says of it waits for one look at who is signed in. */
const reasonKnown = (status, path, method = 'GET') => (status === 401 && method !== 'GET' && inPhoneApp() && !aboutSignIn(path)
    ? afterRefusedChange() : null);

const somebodyElse = () => Object.assign(new Error('HTTP 401: somebody else is signed in'), { status: 401 });

/**
 * Same-origin request with JSON, FormData or an explicit raw body for consumers that interpret status and body together.
 * `reads`: a POST that changes nothing, which its caller may send again after a sign-in.
 */
export async function daysideApiResponse(path, init, fetcher = fetch) {
    const effect = init?.reads ? 'GET' : init?.method;
    const held = inPhoneApp() ? await heldBack(path, effect) : null;
    if (held) return new Response('', { status: held });
    const ownProof = bringsOwnProof(init?.headers);
    const token = requestToken();
    const { url, options } = prepareApiRequest(path, init);
    const askedAt = Date.now();
    const response = await fetcher(url, options);
    if (ownProof) return response;
    if (await fromAnotherPerson(response)) return new Response('', { status: 401 });
    const typed = await typedSignIn(response, path, token);
    if (typed === 'over' && !isContext(path)) return new Response('', { status: 401 });
    // The token is gone, so this is asked once more by the cookie alone.
    if (typed === 'same' && (effect ?? 'GET') === 'GET') return daysideApiResponse(path, init, fetcher);
    void phoneSignedIn(response?.status, path, askedAt);
    await reasonKnown(response?.status, path, effect);
    return response;
}

/** The answer of `promise`, or an AbortError as soon as the caller gives up. */
function orAborted(promise, signal) {
    if (!signal) return promise;
    return new Promise((resolve, reject) => {
        const stop = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
        if (signal.aborted) { stop(); return; }
        signal.addEventListener('abort', stop, { once: true });
        promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
    });
}

export const DaysideAPI = async (path, data = {}, method = 'GET', requestOptions = {}) => {

    // Only auto-convert to POST if method is GET and data is provided
    if (method === 'GET' && Object.keys(data).length >= 1) {
        method = 'POST';
    }
    
    const held = inPhoneApp() ? await orAborted(heldBack(path, method), requestOptions.signal) : null;
    if (held === 401) throw somebodyElse();
    if (held) throw Object.assign(new Error('Network error: home did not say who is signed in'), { transient: true, restart: true });
    const requestPage = window.location.pathname;
    const askedAt = Date.now();
    const ownProof = bringsOwnProof(requestOptions.headers);
    const token = requestToken();
    const requestPath = path.replace(/^\/+|\/+$/g, '');
    // Groups the episode's top paths, and is what the log says: a query can name what somebody was looking at.
    const episodePath = requestPath.split(/[?#]/)[0];
    const { url, options } = prepareApiRequest(path, {
        method,
        data: method === 'GET' ? undefined : data,
        signal: requestOptions.signal,
        keepalive: requestOptions.keepalive,
        headers: requestOptions.headers,
    });
    let response;
    try {
        response = await fetch(url, options);
    } catch (err) {
        if (err?.name === 'AbortError') throw err;
        noteFailure({ path: episodePath, network: true });
        const error = new Error(`Network error: ${err?.message || 'request failed'}`);
        error.transient = true;
        error.restart = true;
        throw error;
    }

    if (!response.ok) {
        if (!ownProof && await fromAnotherPerson(response)) throw somebodyElse();
        const typed = ownProof ? null : await orAborted(typedSignIn(response, path, token), requestOptions.signal);
        if (typed === 'over') throw somebodyElse();
        if (typed === 'same' && method === 'GET') return DaysideAPI(path, data, method, requestOptions);
        const errorText = await response.text().catch(error => {
            if (error?.name === 'AbortError') throw error;
            return '';
        });
        // A page somebody left, or a sign-in that changed meanwhile, says nothing about the one here now.
        const signedIn = !ownProof && requestPage === window.location.pathname && token === requestToken()
            ? phoneSignedIn(response.status, path, askedAt) : null;
        // A read waits for it and is asked once more. A change is not sent twice.
        if (signedIn && method === 'GET' && !requestOptions.askedAgain && await orAborted(signedIn, requestOptions.signal)) {
            return DaysideAPI(path, data, method, { ...requestOptions, askedAgain: true });
        }
        const signedInSince = askedBeforeSignIn(askedAt);
        if (!ownProof) await orAborted(Promise.resolve(reasonKnown(response.status, path, method)), requestOptions.signal);
        // Refused with a good session: this person may not. Said as that, and not as a missing sign-in.
        const status = response.status === 401 && !ownProof && inPhoneApp() && !aboutSignIn(path) && phoneSessionIsGood()
            && !signedInSince ? 403 : response.status;
        // A restarting server (the proxy's HTML page, or nothing) is logged
        // once per episode. A 502/503/504 the app answered itself is a failed
        // upstream: logged per call, and like any other refusal it says nothing
        // about the episode either way.
        const detail = errorBodyDetail(errorText); // '' for an empty or HTML body
        const transient = isRestartFailure(response.status);
        const restart = transient && !detail;
        if (restart) noteFailure({ path: episodePath, status: response.status });
        else getLogger()[transient ? 'warn' : 'error']('api.response.error', { path: episodePath, status: response.status, statusText: response.statusText });
        // `status` is attached (not just embedded in the message string) so a
        // caller can distinguish e.g. a permanent 409 (retrying will never
        // help) from a transient 5xx/network failure without parsing prose.
        // The body stays in the message (callers parse its JSON after " - "),
        // except a proxy's HTML page, which is noise on screen.
        const error = new Error(`HTTP ${status}: ${response.statusText}${detail ? ` - ${detail}` : ''}`);
        error.status = status;
        error.transient = transient;
        error.restart = restart;
        // The parsed body as well, so a caller reading a refusal's fields
        // (`code`, `shortfall`) need not re-parse the message. Only when the
        // body is JSON and at most 4 KB; the message above is unchanged either way.
        const body = jsonErrorBody(errorText);
        if (body !== undefined) error.body = body;
        if (body?.code === 'feature_off') announceFeatureOff(body.feature);
        throw error;
    }

    noteSuccess();
    if (response.status === 204) return null;
    try {
        return await response.json();
    } catch (err) {
        if (err?.name === 'AbortError') throw err;
        getLogger().warn('api.response.unreadable', { path: episodePath, status: response.status });
        const error = new Error(`Unreadable response (HTTP ${response.status})`);
        error.status = response.status;
        error.restart = false;
        throw error;
    }
};

// One notice per app per minute: a page with many requests asks for one reread.
const announcedOff = new Map();
function announceFeatureOff(feature) {
    if (Date.now() - (announcedOff.get(feature) ?? -Infinity) < 60_000) return;
    announcedOff.set(feature, Date.now());
    window.dispatchEvent(new Event('dayside:feature-off'));
}

const MAX_ERROR_DETAIL = 300;
// The console interceptor copies every own property of an Error into the
// log line, so `error.body` is attached only when the body is small.
const MAX_ERROR_BODY = 4096;
const jsonErrorBody = (text) => {
    const raw = String(text || '').trim();
    if (!raw || raw.length > MAX_ERROR_BODY || (raw[0] !== '{' && raw[0] !== '[')) return undefined;
    try { return JSON.parse(raw); } catch { return undefined; }
};
const errorBodyDetail = (text) => {
    const body = String(text || '').trim();
    if (!body || body.startsWith('<')) return '';
    return body.length > MAX_ERROR_DETAIL ? `${body.slice(0, MAX_ERROR_DETAIL)}…` : body;
};

/**
 * Fetch a resource as raw text (not JSON). Use for documents the backend serves
 * verbatim — e.g. MusicXML scores streamed from /api/v1/proxy/media/stream/*.
 * @param {string} path - API path (leading/trailing slashes stripped)
 * @returns {Promise<string>} the response body as text
 */
export const DaysideAPIText = async (path, { signal } = {}) => {
    const response = await daysideApiResponse(path, { withContentType: false, signal });
    if (!response.ok) {
        const error = new Error(`HTTP ${response.status}: ${response.statusText}`);
        error.status = response.status;
        throw error;
    }
    return response.text();
};

export const DaysideStatusCheck = async (path, data = {}, method = 'GET') => {
    const { url, options } = prepareApiRequest(path, {
        method,
        data: method === 'GET' ? undefined : data,
    });
    let response = await fetch(url, options);
    // A fetch response already carries the final status after a redirect. Keep
    // the legacy GET recheck inside this origin. Writes must execute only once.
    const checked = new Set([url]);
    while (method === 'GET' && response.redirected && !checked.has(response.url)
        && new URL(response.url).origin === getBaseUrl()) {
        checked.add(response.url);
        response = await fetch(response.url, options);
    }
    return response.status;
};

export const DaysideMediaPath = (path) => {
    path = path.toString().replace(/^\/|\/$/g,'');
    // Rewrite legacy /media/img/* paths to new API endpoint
    if (path.startsWith('media/img/')) {
        path = path.replace('media/img/', 'api/v1/static/img/');
    }
    // Rewrite /static/img/* to use new API endpoint
    if (path.startsWith('static/img/')) {
        path = `api/v1/${path}`;
    }
    // Rewrite legacy /media/plex/img/* paths to display action route
    if (path.startsWith('media/plex/img/')) {
        path = path.replace('media/plex/img/', 'api/v1/display/plex/');
    }
    // Rewrite legacy /media/plex/url/* paths to play action route
    if (path.startsWith('media/plex/url/')) {
        path = path.replace('media/plex/url/', 'api/v1/play/plex/');
    }
    // Rewrite legacy /media/audio/* paths to new proxy media endpoint
    if (path.startsWith('media/audio/')) {
        path = path.replace('media/audio/', 'api/v1/proxy/media/audio/');
    }
    // Rewrite any remaining /media/* paths to new proxy media endpoint
    if (path.startsWith('media/') && !path.startsWith('media/plex/')) {
        path = path.replace('media/', 'api/v1/proxy/media/');
    }
    return `${getBaseUrl()}/${path}`;
}

// An image address from an API response, ready for <img src>. Lists store their
// pictures as /media/img/..., which no route serves; every other address is
// already one the browser can load.
export const normalizeImageUrl = (url) => (
    typeof url === 'string' && url.startsWith('/media/') ? DaysideMediaPath(url) : url
);

export const DaysideImagePath = (key) => {
    return `${getBaseUrl()}/api/v1/static/img/${key}`;
}

/**
 * Build a display URL for any content source.
 * Accepts a compound contentId (e.g., "plex:12345") or falls back to constructing
 * from source + localId for backward compatibility.
 * @param {string} contentId - Compound content ID, or bare numeric Plex ID
 * @returns {string} Full display URL
 */
export const ContentDisplayUrl = (contentId) => {
    if (!contentId) return '';
    // If it already contains a colon, it's a compound ID — use directly
    const id = String(contentId).includes(':') ? contentId : `plex/${contentId}`;
    return `${getBaseUrl()}/api/v1/display/${encodeContentId(id)}`;
}

export const DaysideHostPath = () => {
    return getBaseUrl();
}
