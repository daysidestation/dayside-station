#!/usr/bin/env python3
"""Break-glass keypad remapper for a kiosk.

Turns keys on one specific USB macropad into system-level chords, so the kiosk
can be reloaded, escaped or killed when the touchscreen cannot express it --
the touchscreen only ever talks *to* the focused app, never around it.

Scoped by USB serial, so every other keyboard on the box is left alone. Chords
are synthesised through uinput rather than xdotool, so the service needs no
DISPLAY, no XAUTHORITY and no logged-in session.
"""

import argparse
import selectors
import subprocess
import sys
import time

import yaml
from evdev import InputDevice, UInput, ecodes as e, list_devices

CONFIG = "/etc/dayside/keypad.yml"

MODIFIERS = {
    "ctrl": e.KEY_LEFTCTRL, "control": e.KEY_LEFTCTRL,
    "shift": e.KEY_LEFTSHIFT,
    "alt": e.KEY_LEFTALT,
    "super": e.KEY_LEFTMETA, "meta": e.KEY_LEFTMETA, "win": e.KEY_LEFTMETA,
}


def log(msg):
    print(msg, flush=True)


def resolve_key(name):
    """Accept KEY_R, r, f5, esc, or a bare modifier name."""
    bare = name.strip().lower()
    if bare in MODIFIERS:
        return MODIFIERS[bare]
    upper = name.strip().upper()
    for candidate in (upper, "KEY_" + upper):
        if candidate in e.ecodes:
            return e.ecodes[candidate]
    raise ValueError("unknown key: %s" % name)


def parse_chord(spec):
    """ctrl+shift+r -> ([KEY_LEFTCTRL, KEY_LEFTSHIFT], KEY_R)."""
    parts = [p.strip() for p in str(spec).split("+") if p.strip()]
    if not parts:
        raise ValueError("empty chord: %r" % spec)
    mods = []
    for part in parts[:-1]:
        if part.lower() not in MODIFIERS:
            raise ValueError("%r is not a modifier in chord %r" % (part, spec))
        mods.append(MODIFIERS[part.lower()])
    return mods, resolve_key(parts[-1])


def parse_binding(spec):
    """A binding is either a chord string, or a mapping carrying `exec`.

    Chords are synthesised in-process through uinput. `exec` shells out, which
    is how key 5 restarts the kiosk -- that needs to run as the desktop user on
    their X display, which a synthetic keystroke cannot express.
    """
    if isinstance(spec, dict):
        if "exec" not in spec:
            raise ValueError("binding mapping needs an `exec` key: %r" % spec)
        return ("exec", str(spec["exec"]))
    return ("chord", parse_chord(spec))


def run_command(cmd):
    """Fire and forget, in its own session.

    Detached deliberately: restarting or stopping this daemon must never take
    the kiosk down with it.
    """
    subprocess.Popen(cmd, shell=True, start_new_session=True)


def pad_nodes(serial):
    """Keyboard nodes belonging to the pad.

    The pad publishes four nodes under one serial: two keyboards (6KRO boot and
    NKRO), a mouse it declares but never uses, and a vendor config node. Only
    the keyboards carry key presses, so filter on a real key being present
    rather than on EV_KEY, which the mouse also reports for its buttons.
    """
    found = []
    for path in list_devices():
        try:
            dev = InputDevice(path)
        except OSError:
            continue
        if dev.uniq == serial and e.KEY_A in dev.capabilities().get(e.EV_KEY, []):
            found.append(dev)
        else:
            dev.close()
    return found


def emit(ui, mods, key):
    for mod in mods:
        ui.write(e.EV_KEY, mod, 1)
    ui.write(e.EV_KEY, key, 1)
    ui.syn()
    time.sleep(0.02)
    ui.write(e.EV_KEY, key, 0)
    for mod in reversed(mods):
        ui.write(e.EV_KEY, mod, 0)
    ui.syn()


def payload_desc(cfg, code):
    return (cfg.get("bindings") or {}).get(e.KEY[code], "?")


def run(cfg):
    serial = cfg["device"]["serial"]
    bindings = {resolve_key(k): parse_binding(v) for k, v in (cfg.get("bindings") or {}).items()}
    passthrough = cfg.get("passthrough_unmapped", True)
    debounce = cfg.get("debounce_ms", 50) / 1000.0
    log("watching for serial %s (%d bindings)" % (serial, len(bindings)))

    while True:
        devices = pad_nodes(serial)
        if not devices:
            time.sleep(2)
            continue

        keys = set(bindings)
        for kind, payload in bindings.values():
            if kind == "chord":
                mods, key = payload
                keys.update(mods)
                keys.add(key)
        for dev in devices:
            keys.update(dev.capabilities().get(e.EV_KEY, []))

        ui = None
        last_fired = {}
        try:
            for dev in devices:
                dev.grab()
                log("grabbed %s (%s)" % (dev.path, dev.name))
            ui = UInput({e.EV_KEY: sorted(keys)}, name="dayside-keypad")

            sel = selectors.DefaultSelector()
            for dev in devices:
                sel.register(dev, selectors.EVENT_READ)

            while True:
                for key_sel, _ in sel.select():
                    for event in key_sel.fileobj.read():
                        if event.type != e.EV_KEY or event.value != 1:
                            if event.type == e.EV_KEY and passthrough and event.code not in bindings:
                                ui.write(e.EV_KEY, event.code, event.value)
                                ui.syn()
                            continue

                        # The pad can announce one press on both keyboard
                        # nodes; only act on the first one seen.
                        now = time.monotonic()
                        if now - last_fired.get(event.code, 0) < debounce:
                            continue
                        last_fired[event.code] = now

                        if event.code in bindings:
                            kind, payload = bindings[event.code]
                            if kind == "chord":
                                emit(ui, *payload)
                                log("%s -> %s" % (e.KEY[event.code], payload_desc(cfg, event.code)))
                            else:
                                log("%s -> exec: %s" % (e.KEY[event.code], payload))
                                run_command(payload)
                        elif passthrough:
                            ui.write(e.EV_KEY, event.code, 1)
                            ui.syn()

        except OSError as err:
            log("pad went away (%s) -- waiting for it to come back" % err)
        finally:
            if ui:
                ui.close()
            for dev in devices:
                try:
                    dev.ungrab()
                except OSError:
                    pass
                dev.close()
            time.sleep(1)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--config", default=CONFIG)
    ap.add_argument("--list", action="store_true", help="print every input device and its serial")
    ap.add_argument("--dump", action="store_true", help="print key codes from the pad without grabbing it")
    args = ap.parse_args()

    if args.list:
        for path in list_devices():
            try:
                dev = InputDevice(path)
            except OSError:
                continue
            log("%-20s %-40s serial=%s" % (dev.path, dev.name, dev.uniq or "-"))
            dev.close()
        return

    cfg = yaml.safe_load(open(args.config))

    if args.dump:
        devices = pad_nodes(cfg["device"]["serial"])
        if not devices:
            log("no pad with serial %s" % cfg["device"]["serial"])
            sys.exit(1)
        log("press keys on the pad (ctrl-c to stop) -- not grabbing, keys still reach the desktop")
        sel = selectors.DefaultSelector()
        for dev in devices:
            sel.register(dev, selectors.EVENT_READ)
        while True:
            for key_sel, _ in sel.select():
                for event in key_sel.fileobj.read():
                    if event.type == e.EV_KEY and event.value == 1:
                        log("%-12s code=%-4d from %s" % (e.KEY[event.code], event.code, key_sel.fileobj.path))
        return

    run(cfg)


if __name__ == "__main__":
    main()
