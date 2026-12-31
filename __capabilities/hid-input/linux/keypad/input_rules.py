"""What each key does. No devices are opened here, so this can be tested alone."""
from evdev import ecodes as e

APP = ("reload", "desktop", "close")
MODIFIERS = {
    "ctrl": e.KEY_LEFTCTRL, "control": e.KEY_LEFTCTRL,
    "shift": e.KEY_LEFTSHIFT,
    "alt": e.KEY_LEFTALT,
    "super": e.KEY_LEFTMETA, "meta": e.KEY_LEFTMETA, "win": e.KEY_LEFTMETA,
}
CTRL = {e.KEY_LEFTCTRL, e.KEY_RIGHTCTRL}
# Keys the desktop acts on around the app. Without Alt and Super, nearly every
# desktop shortcut is gone; Ctrl+Esc is handled separately.
ESCAPES = {
    e.KEY_LEFTALT, e.KEY_RIGHTALT, e.KEY_LEFTMETA, e.KEY_RIGHTMETA, e.KEY_COMPOSE, e.KEY_SYSRQ,
    e.KEY_WWW, e.KEY_HOMEPAGE, e.KEY_MAIL, e.KEY_CALC, e.KEY_COMPUTER, e.KEY_FILE, e.KEY_SEARCH, e.KEY_SWITCHVIDEOMODE,
    *(getattr(e, "KEY_F%d" % n) for n in range(1, 25)),
}
USB, PS2 = 0x03, 0x11


def resolve_key(name):
    """Accept KEY_R, r, f5, esc, a bare modifier name, or a key number."""
    if isinstance(name, int):
        return name
    bare = name.strip().lower()
    if bare in MODIFIERS:
        return MODIFIERS[bare]
    for candidate in (bare.upper(), "KEY_" + bare.upper()):
        if candidate in e.ecodes:
            return e.ecodes[candidate]
    raise ValueError("unknown key: %s" % name)


def parse_chord(spec):
    """ctrl+shift+r -> ([KEY_LEFTCTRL, KEY_LEFTSHIFT], KEY_R)."""
    parts = [p.strip() for p in str(spec).split("+") if p.strip()]
    if not parts or any(p.lower() not in MODIFIERS for p in parts[:-1]):
        raise ValueError("bad shortcut: %r" % spec)
    return [MODIFIERS[p.lower()] for p in parts[:-1]], resolve_key(parts[-1])


def parse_binding(spec):
    """A shortcut string, or a mapping with `app` or `exec`."""
    if not isinstance(spec, dict):
        return "chord", parse_chord(spec)
    if set(spec) == {"exec"}:
        return "exec", str(spec["exec"])
    if set(spec) == {"app"} and spec["app"] in APP:
        return "app", spec["app"]
    raise ValueError("bad binding: %r" % spec)


def read_config(cfg):
    """([(match, bindings)], guard)."""
    pads = []
    for pad in cfg.get("devices") or []:
        match = {k: pad[k] for k in ("serial", "name") if pad.get(k)}
        if not match:
            raise ValueError("a device needs `serial` or `name`")
        pads.append((match, {resolve_key(k): parse_binding(v) for k, v in (pad.get("bindings") or {}).items()}))
    return pads, bool(cfg.get("guard", True))


def choose(dev, pads, guard):
    """This device's bindings, {} to guard it, or None to leave it alone."""
    if dev.name.startswith("dayside-") or dev.phys == "py-evdev-uinput":
        return None
    keys = set(dev.capabilities().get(e.EV_KEY, []))
    for match, bindings in pads:
        if dev.name.startswith(match.get("name", "")) and match.get("serial", dev.uniq) == dev.uniq:
            # A pad has more nodes than it has keyboards. Take those with our keys.
            return bindings if keys & set(bindings) else None
    typing = {e.KEY_A, e.KEY_LEFTCTRL} <= keys
    return {} if guard and typing and dev.info.bustype in (USB, PS2) else None


def leaves_app(mods, key):
    """Whether a shortcut is one the guard drops: it is meant for the desktop."""
    return key in ESCAPES or bool(ESCAPES & set(mods)) or (key == e.KEY_ESC and bool(CTRL & set(mods)))


class Filter:
    """Decides which of one device's events go on. A release follows its press."""

    def __init__(self, bindings):
        self.bindings, self.passed, self.held = bindings, set(), set()

    def passes(self, event, guarded):
        if event.type != e.EV_KEY:
            return True
        code = event.code
        if event.value == 0:
            self.held.discard(code)
            passed = code in self.passed
            self.passed.discard(code)
            return passed
        if event.value == 2:
            return code in self.passed
        self.held.add(code)
        if code in self.bindings:
            return False
        if guarded and (code in ESCAPES or (code == e.KEY_ESC and self.held & CTRL)):
            return False
        self.passed.add(code)
        return True
