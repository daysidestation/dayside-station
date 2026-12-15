/**
 * What the arcade asks of the DaysideStation Android kiosk app, one method per
 * need, each answered by one call on the app's control API:
 *
 *   readForeground  -> GET  /lockdown         (what is in front)
 *   returnToKiosk   -> POST /kiosk/foreground (bring the kiosk back in front)
 *   speak           -> POST /speak            (announce over a game)
 *   showWebOverlay  -> POST /kiosk/overlay    (the countdown film)
 *   clearOverlay    -> POST /kiosk/overlay    ({url:''})
 *
 * Results are the rest client's `{ ok, data }`, or its failure unchanged.
 * Callers: RetroArchArcadeGameObservationSource (readForeground),
 * KioskArcadeGameTerminator (returnToKiosk), KioskArcadeGameSpeaker (speak),
 * DaysideAndroidArcadeGameOverlay (the overlay pair).
 *
 * Contract: ops:docs/superpowers/specs/2026-11-16-dayside-android-control-api.md
 * ("Arcade overlay and supervision").
 */
export class DaysideAndroidArcadeKioskClient {
  #rest;

  /** @param {{restClient: {get: Function, post: Function}}} deps */
  constructor({ restClient } = {}) {
    if (!restClient?.get || !restClient?.post) {
      throw new Error('DaysideAndroidArcadeKioskClient requires restClient');
    }
    this.#rest = restClient;
  }

  /**
   * What is in front, from `GET /lockdown`: `{ ok: true, data }` where
   * `data.foreground` is the foreground package, or null when the app does not
   * report one. A failed request is returned as the rest client gave it.
   */
  async readForeground() {
    const result = await this.#rest.get('/lockdown');
    if (!result?.ok) return result;
    const foreground = typeof result.data?.foreground === 'string' ? result.data.foreground : null;
    return { ok: true, data: { ...result.data, foreground } };
  }

  /** Bring the kiosk back in front of whatever app is showing. */
  returnToKiosk() {
    return this.#rest.post('/kiosk/foreground');
  }

  /** Say `text` through the device's text-to-speech; `locale` is optional. */
  speak(text, { locale } = {}) {
    return this.#rest.post('/speak', { text, ...(locale ? { locale } : {}) });
  }

  /** Draw `url` as the non-interactive web overlay; `gravity` is `top` or `bottom`. */
  showWebOverlay(url, gravity) {
    return this.#rest.post('/kiosk/overlay', { url, ...(gravity ? { gravity } : {}) });
  }

  /**
   * Clear the web overlay. Safe when none is showing. The text message is a
   * separate layer and is left alone: `{url:''}` clears only the web layer.
   */
  clearOverlay() {
    return this.#rest.post('/kiosk/overlay', { url: '' });
  }
}

export default DaysideAndroidArcadeKioskClient;
