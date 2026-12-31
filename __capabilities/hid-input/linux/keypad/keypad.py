#!/usr/bin/env python3
"""Key handling for a kiosk: named pads get bindings, other keyboards get a guard.

Bindings turn keys on chosen USB pads and remotes into app commands, shortcuts
or shell commands. The guard passes ordinary typing through but drops the keys
that reach the desktop around the app, so a plugged-in keyboard cannot leave it.

Works on the kernel's input devices, below the desktop, so it needs no display
and no signed-in session. If this service stops, the kernel hands every device
back and keyboards work normally. Bluetooth is left to the sensor bridge.
"""
import argparse
import json
import selectors
import socket
import subprocess
import threading
import time

import yaml
from evdev import InputDevice, UInput, ecodes as e, list_devices

from input_rules import Filter, choose, leaves_app, read_config

CONFIG = "/etc/dayside/keypad.yml"
SOCKET = "/run/dayside-kiosk/control.sock"


def log(msg):
    print(msg, flush=True)


class App:
    """The kiosk window's local commands."""

    def __init__(self, path=SOCKET):
        # With the desktop showing, a keyboard is there to be used on it.
        self.path, self.on_desktop = path, False

    def ask(self, request):
        with socket.socket(socket.AF_UNIX) as sock:
            sock.settimeout(4)
            sock.connect(self.path)
            sock.sendall((request + " HTTP/1.0\r\n\r\n").encode())
            reply = b""
            while chunk := sock.recv(65536):
                reply += chunk
        head, _, body = reply.partition(b"\r\n\r\n")
        if b" 200 " not in head.split(b"\r\n")[0]:
            raise OSError("refused")
        self.on_desktop = not json.loads(body)["shown"]

    def send(self, name):
        try:
            self.ask("POST /" + name)
        except (OSError, ValueError, KeyError) as err:
            log("app did not answer %s (%s); restarting it" % (name, err))
            self.on_desktop = False
            subprocess.run(["systemctl", "restart", "dayside-kiosk.service"], check=False)

    def refresh(self):
        try:
            self.ask("GET /status")
        except (OSError, ValueError, KeyError):
            self.on_desktop = False


class Held:
    """One device taken by us, with a stand-in that passes its events on."""

    def __init__(self, dev, bindings):
        self.dev, self.filter = dev, Filter(bindings)
        self.out = UInput.from_device(dev, name="dayside-input")
        dev.grab()

    def close(self):
        for close in (self.dev.close, self.out.close):
            try:
                close()
            except OSError:
                pass


def press(ui, mods, key):
    for code in [*mods, key]:
        ui.write(e.EV_KEY, code, 1)
    ui.syn()
    time.sleep(0.02)
    for code in [key, *reversed(mods)]:
        ui.write(e.EV_KEY, code, 0)
    ui.syn()


def on_desktop(what, keyboard, app):
    """A shortcut for the desktop: put the app away first, or it covers what the shortcut opens."""
    app.refresh()
    if not app.on_desktop:
        app.send("desktop")
        time.sleep(0.3)
    press(keyboard, *what)


def act(binding, keyboard, app):
    kind, what = binding
    if kind == "chord" and leaves_app(*what):
        threading.Thread(target=on_desktop, args=(what, keyboard, app), daemon=True).start()
    elif kind == "chord":
        press(keyboard, *what)
    elif kind == "app":
        threading.Thread(target=app.send, args=(what,), daemon=True).start()
    else:
        # In its own session: stopping this service must not stop the command.
        subprocess.Popen(what, shell=True, start_new_session=True)


def take_new(held, sel, pads, guard):
    for path in set(list_devices()) - set(held):
        try:
            dev = InputDevice(path)
            bindings = choose(dev, pads, guard)
            # Never take a device mid-press: its key would stick down.
            if bindings is None or dev.active_keys():
                dev.close()
                continue
            held[path] = Held(dev, bindings)
            sel.register(dev, selectors.EVENT_READ, path)
            log("%s %s (%s)" % ("bindings on" if bindings else "guarding", path, dev.name))
        except OSError:
            continue


def run(cfg):
    pads, guard = read_config(cfg)
    debounce = cfg.get("debounce_ms", 50) / 1000.0
    keyboard = UInput({e.EV_KEY: list(range(1, 249))}, name="dayside-keys")
    app, held, fired, looked = App(), {}, {}, 0
    sel = selectors.DefaultSelector()
    log("%d pads configured, guard %s" % (len(pads), "on" if guard else "off"))
    while True:
        if time.monotonic() - looked > 2:
            looked = time.monotonic()
            take_new(held, sel, pads, guard)
            if app.on_desktop:
                threading.Thread(target=app.refresh, daemon=True).start()
        for key, _ in sel.select(timeout=2):
            item = held[key.data]
            try:
                for event in item.dev.read():
                    if item.filter.passes(event, guard and not app.on_desktop):
                        item.out.write_event(event)
                    elif event.value == 1 and event.code in item.filter.bindings:
                        # A pad can announce one press on two nodes. Act once.
                        now = time.monotonic()
                        if now - fired.get(event.code, 0) >= debounce:
                            fired[event.code] = now
                            binding = item.filter.bindings[event.code]
                            log("%s -> %s %s" % (e.KEY.get(event.code, event.code), *binding))
                            act(binding, keyboard, app)
            except OSError:
                log("%s went away" % key.data)
                sel.unregister(item.dev)
                held.pop(key.data).close()


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--config", default=CONFIG)
    ap.add_argument("--list", action="store_true", help="print every input device and what this service does with it")
    args = ap.parse_args()
    with open(args.config) as handle:
        cfg = yaml.safe_load(handle)
    if not args.list:
        return run(cfg)
    pads, guard = read_config(cfg)
    for path in list_devices():
        dev = InputDevice(path)
        what = choose(dev, pads, guard)
        log("%-20s %-45s serial=%-30s %s" % (path, dev.name, dev.uniq or "-",
            "left alone" if what is None else "bindings" if what else "guard"))


if __name__ == "__main__":
    main()
