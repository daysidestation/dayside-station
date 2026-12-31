# Runbook: garage keypad and keyboard guard

A SayoDevice 6x4M pad sits on the shelf by the fitness TV, for when the touchscreen cannot fix the screen. The same service handles it, any configured USB remote, and a guard that stops other keyboards from leaving the kiosk.

It is part of the garage's [Linux package](../../__platforms/linux/README.md), in `__capabilities/hid-input/linux/keypad`. Nothing is copied by hand. `{garage_host}` is the box's SSH alias, from local notes.

## Keys

Start at the left. Move right only if the last key did not help.

| Key | Sticker | Does |
| --- | --- | --- |
| 1 | Green | Reloads the page from Station |
| 2 | Blue | Shows the desktop. Press again to come back |
| 3 | Yellow | Shows the desktop and opens its menu. Key 2 comes back |
| 4 | Red | Closes the app until another key brings it back |
| 5 | White | Restarts the app |
| 6 | none | Takes a screenshot and files it with the session logs |

If the app does not answer keys 1, 2 or 4, the service restarts it. Key 6 works even when the app is stuck. Screenshots are kept in `/var/tmp/kiosk-screenshots` for 14 days, and go to `media/logs/fitness/screenshots/<date>/`. The other 18 keys pass through as normal keys, under the same guard as a keyboard.

When Station requires it, the screenshot upload uses the box's own key in `/etc/dayside/garage-keypad.key`, readable only by root. See [background services](../reference/iam/background-services.md).

## Guard

Keys 2, 3 and 4 are the only way to leave the app at the screen. The terminal takes the screen back from anything else that comes in front of it, and the desktop's own finger gestures are off. See [leaving the app](../../__platforms/linux/terminal/README.md#leaving-the-app).

Typing on any other USB keyboard works. Alt, Super, F1–F24, Ctrl+Esc, Print Screen and launcher keys are dropped before the desktop sees them. While key 2 is showing the desktop, the guard is off. Bluetooth keyboards and remotes belong to the sensor bridge and are left alone.

If the service stops, all keyboards go back to normal.

## Change a key

Edit `/etc/dayside/keypad.yml`, then `systemctl restart dayside-keypad`.

```yaml
debounce_ms: 50          # one press can arrive twice; act once
guard: true              # false lets every keyboard reach the desktop
devices:
  - serial: "0123456789"           # exact serial, or
    bindings:
      KEY_1: { app: reload }       # reload, desktop or close
      KEY_3: ctrl+esc              # a shortcut
      KEY_5: { exec: systemctl restart dayside-kiosk.service }   # a command, run as root
  - name: Example USB Remote       # the start of the device's name
    bindings:
      KEY_SELECT: enter
```

The pad's serial is in Station's `fitness.yml` under `keypad.serial`. To list every device, its serial and what the service does with it:

```sh
ssh {garage_host} 'python3 /opt/dayside/current/keypad/keypad.py --list'
```

## Check

```sh
ssh {garage_host} 'journalctl -u dayside-keypad -n 20'
```

Each press is logged. If nothing is logged, check that the pad is plugged in and listed. `systemctl stop dayside-keypad` turns off all bindings and the guard.
