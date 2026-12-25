# Kiosk lock watch

Tells a phone when a kiosk that should be fully locked is not, and shows each kiosk's lock in Admin. It only reads:
nothing on a kiosk is changed.

Turn it on per kiosk in the household's `hardware/devices.yml`. No restart is needed.

```yaml
devices:
  hall-tablet:
    expected_lock: owner   # owner: the full lock (device owner). app: the lock without it.
    content_control: { provider: dayside-android, host: ..., auth_ref: ... }
```

A Dayside Android device without `expected_lock` shows "not watched". A value other than `owner` or `app` is reported as
a problem, so a typing mistake cannot leave a kiosk unwatched.

## What it finds

Every five minutes the server asks each watched kiosk for `GET /lockdown`
([route](../android/kiosk.md)). The first rule that fits decides
([kioskLock.mjs](../../../__backend/src/2_domains/devices/kioskLock.mjs)):

| State | When |
| --- | --- |
| Can't be watched | It refused our key, its app has no such route, or its address, key or `expected_lock` is wrong |
| Not known | No answer, or one that can't be read |
| Unlocked for now | A timed unlock that is still running |
| Not fully locked | Unlocked with no end; the watcher stopped; and for `owner` also: the app released the lock (`ownerHold`), it is not device owner, it is in app mode, setting the lock failed, or its screen shows without the task lock |
| Fully locked | None of the above |

## When it tells someone

The push goes to the head of household, one card per kiosk.

- After three "not fully locked" or three "can't be watched" in a row, then once a day while it lasts.
- Once more after three "fully locked" in a row, if someone was told.
- "Not known" and "unlocked for now" neither add to a count nor reset it.
- Timed unlocks one after another for over two hours count as "not fully locked".
- A release someone asked for gets 24 hours. A release by the app itself (a crash loop) gets none.
- A kiosk that has not answered for 24 hours: one push.
- A push nobody received is tried again at the next check.

Counts and pushes are kept in `hardware/kiosk-lock.yml` (written by the server), so a restart neither repeats a push nor
forgets one. The watch runs in the production container only; anywhere else every kiosk shows "not watched".

## In Admin

`GET /api/v1/fleet/devices` and a device's `console/status` carry `lock: { state, text, fix, since, checkedAt }`, null for
a device that is no kiosk. The Devices page lists a kiosk that isn't fully locked, or can't say, under Needs a look. On the
device's console a Lock card replaces the kiosk's own "locked", which is also true of the weaker lock. When the app
released the lock, the card offers **Turn on full lock**. After a lock button on the console the kiosk is
asked again at once, so the card shows the result.

Log events: `kiosk.lock.changed`, `kiosk.lock.push_sent`, `kiosk.lock.push_failed`.
