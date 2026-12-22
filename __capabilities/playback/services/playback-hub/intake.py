"""Bluetooth audio intake: a phone streams to the hub as to a speaker.

Pure helpers (config, D-Bus paths, AVRCP parsing, command map) and the
side-effecting runtime (trust, sink, link, state, command, stream) used by
web.py and the `intake.py run` loop. Config: the `intake:` list in
devices.yml, one entry per phone:

    intake:
      - id: kc-s24          # [a-z0-9-]+, used in URLs and sink names
        name: KC's S24
        mac: DC:69:E2:E5:AB:E8
        controller: hci8    # a controller no headset slot uses
"""
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,40}$")
MAC_RE = re.compile(r"^([0-9A-F]{2}:){5}[0-9A-F]{2}$")
CTRL_RE = re.compile(r"^hci[0-9]{1,2}$")
SINK_RE = re.compile(r"^[a-z0-9.-]+$")

PLAYER_METHODS = {
    "play": "Play", "pause": "Pause", "stop": "Stop",
    "next": "Next", "previous": "Previous",
}


def read_entries(doc):
    """Valid intake entries from a devices.yml document, normalized.
    A repeated id keeps the first entry and drops the later ones."""
    out = []
    seen = set()
    for raw in (doc or {}).get("intake") or []:
        if not isinstance(raw, dict):
            continue
        iid = str(raw.get("id") or "")
        mac = str(raw.get("mac") or "").upper()
        ctrl = str(raw.get("controller") or "")
        if not (ID_RE.match(iid) and MAC_RE.match(mac) and CTRL_RE.match(ctrl)):
            continue
        if iid in seen:
            continue
        seen.add(iid)
        out.append({
            "id": iid,
            "name": str(raw.get("name") or iid),
            "mac": mac,
            "controller": ctrl,
            "sink": "dayside-intake." + iid,
            "device_path": "/org/bluez/%s/dev_%s" % (ctrl, mac.replace(":", "_")),
        })
    return out


def find_entry(entries, iid):
    return next((e for e in entries if e["id"] == iid), None)


def player_method(command):
    return PLAYER_METHODS.get(command)


def _variant(props, key):
    """The value of a `busctl --json` variant, or None. Empty strings -> None."""
    v = props.get(key) if isinstance(props, dict) else None
    if not isinstance(v, dict):
        return None
    data = v.get("data")
    return None if data == "" else data


def parse_player_json(text):
    """Parse `busctl --json=short call <player> ...Properties GetAll s
    org.bluez.MediaPlayer1`. Missing fields are None; bad JSON -> None."""
    try:
        doc = json.loads(text or "")
        props = doc["data"][0]
    except (ValueError, KeyError, IndexError, TypeError):
        return None
    if not isinstance(props, dict):
        return None
    track = _variant(props, "Track")
    if not isinstance(track, dict):
        track = {}
    position = _variant(props, "Position")
    duration = _variant(track, "Duration")
    return {
        "status": _variant(props, "Status"),
        "position_ms": position if isinstance(position, int) else None,
        "track": {
            "title": _variant(track, "Title"),
            "artist": _variant(track, "Artist"),
            "album": _variant(track, "Album"),
            "duration_ms": duration if isinstance(duration, int) else None,
        },
    }


def parse_object_path(text):
    """`o "/org/bluez/..."` (busctl get-property) -> the path, else None."""
    m = re.match(r'^o\s+"(/[^"]*)"\s*$', (text or "").strip())
    return m.group(1) if m else None


PW_ENV = {"XDG_RUNTIME_DIR": os.environ.get("XDG_RUNTIME_DIR") or "/run/user/1000"}


def _run(argv, timeout=5):
    try:
        p = subprocess.run(argv, capture_output=True, text=True, timeout=timeout,
                           env={**os.environ, **PW_ENV})
        return (p.returncode, p.stdout)
    except (OSError, subprocess.TimeoutExpired):
        return (1, "")


def player_path(entry, run=_run):
    """The phone's current AVRCP player object (it can change; not always player0)."""
    rc, out = run(["busctl", "get-property", "org.bluez", entry["device_path"],
                   "org.bluez.MediaControl1", "Player"])
    return parse_object_path(out) if rc == 0 else None


def read_state(entry, run=_run):
    path = player_path(entry, run=run)
    if not path:
        return None
    rc, out = run(["busctl", "--json=short", "call", "org.bluez", path,
                   "org.freedesktop.DBus.Properties", "GetAll", "s", "org.bluez.MediaPlayer1"])
    return parse_player_json(out) if rc == 0 else None


def is_connected(entry, run=_run):
    rc, out = run(["busctl", "get-property", "org.bluez", entry["device_path"],
                   "org.bluez.Device1", "Connected"])
    return rc == 0 and out.strip() == "b true"


def send_command(entry, command, run=_run):
    method = player_method(command)
    if not method:
        return False
    path = player_path(entry, run=run)
    if not path:
        return False
    rc, _ = run(["busctl", "call", "org.bluez", path, "org.bluez.MediaPlayer1", method])
    return rc == 0


def ensure_trusted(entry, run=_run):
    """An untrusted phone's A2DP channel is rejected when no agent is up."""
    rc, out = run(["busctl", "get-property", "org.bluez", entry["device_path"],
                   "org.bluez.Device1", "Trusted"])
    if rc == 0 and out.strip() == "b false":
        run(["busctl", "set-property", "org.bluez", entry["device_path"],
             "org.bluez.Device1", "Trusted", "b", "true"])


def ensure_sink(entry, run=_run, spawn=subprocess.Popen):
    """A loopback sink per phone, never the default; its output goes nowhere.
    If PipeWire cannot be listed, do nothing rather than spawn duplicates.
    Returns the spawned process, or None when nothing was spawned."""
    rc, out = run(["pw-link", "-i"])
    if rc != 0 or (entry["sink"] + ":playback_FL") in out:
        return None
    return spawn(["pw-loopback", "-m", "[FL FR]",
           "--capture-props=media.class=Audio/Sink node.name=%s node.description=Dayside-Intake-%s audio.position=[FL,FR]"
           % (entry["sink"], entry["id"]),
           "--playback-props=node.name=%s-out node.autoconnect=false node.passive=true" % entry["sink"]],
          env={**os.environ, **PW_ENV}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def link_once(entry, run=_run):
    """Link the phone's stream node into its sink. The node exists only while
    the phone streams and stays suspended (the phone gives up) until linked.
    Returns the node when a link was made, else None."""
    node_prefix = "bluez_input." + entry["mac"].replace(":", "_") + "."
    rc, outs = run(["pw-link", "-o"])
    if rc != 0:
        return None
    ports = set(l.strip() for l in outs.splitlines())
    node = next((p[:-len(":output_FL")] for p in sorted(ports)
                 if p.startswith(node_prefix) and p.endswith(":output_FL")
                 and p[:-len(":output_FL")] + ":output_FR" in ports), None)
    if not node:
        return None
    rc, links = run(["pw-link", "-l"])
    if rc != 0:
        return None  # unknown listing: linking blind could double-link
    missing = _missing_channels(links, node, entry["sink"])
    for ch in missing:
        run(["pw-link", "%s:output_%s" % (node, ch), "%s:playback_%s" % (entry["sink"], ch)])
    return node if missing else None


def _port_linked(listing, out_port, in_port):
    """True when `pw-link -l` shows out_port |-> in_port."""
    lines = (listing or "").splitlines()
    for i, line in enumerate(lines):
        if line.strip() != out_port or line[:1].isspace():
            continue
        j = i + 1
        while j < len(lines) and lines[j][:1].isspace():
            target = lines[j].strip()
            if target.startswith("|->") and target[3:].strip() == in_port:
                return True
            j += 1
    return False


def _missing_channels(listing, node, sink):
    return [ch for ch in ("FL", "FR")
            if not _port_linked(listing, "%s:output_%s" % (node, ch), "%s:playback_%s" % (sink, ch))]


def stream_argv(entry, bitrate_k=128):
    """Live MP3 of the phone's sink on stdout. Low latency: no read-ahead.

    The sink name is interpolated into `sh -c` and into the single-quoted -P
    block unquoted. That is safe only because ID_RE ([a-z0-9-]) restricts the
    id it is built from; the check keeps that guarantee explicit (and, unlike
    an assert, survives `python -O`)."""
    sink = entry["sink"]
    if not SINK_RE.match(sink or ""):
        raise ValueError("unsafe intake sink name")
    return ["sh", "-c",
            "pw-record --target %s -P '{ stream.capture.sink=true node.name=%s-tap }' "
            "--format s16 --rate 48000 --channels 2 - "
            "| ffmpeg -hide_banner -loglevel error -fflags nobuffer -f s16le -ar 48000 -ac 2 -i - "
            "-c:a libmp3lame -b:a %dk -flush_packets 1 -f mp3 pipe:1" % (sink, sink, bitrate_k)]


def _stop(proc):
    try:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=2)
    except Exception:
        pass


def run_loop(load_doc, ticks=None, sleep=time.sleep, run=_run, spawn=subprocess.Popen,
             clock=time.monotonic, link_every=0.25, maintain_every=60.0, log=print):
    """Keep every phone trusted, its sink up, and its stream linked.

    Maintenance (reload config, trust, sink, reap exited pw-loopback
    processes) runs on the first tick and every `maintain_every` seconds.
    Linking runs every tick: the stream node appears only while the phone
    streams and must be linked fast or the phone gives up. A failing tick is
    logged and the loop goes on. `ticks` bounds the loop (tests)."""
    entries = []
    procs = {}  # entry id -> pw-loopback process this loop spawned
    last_maintain = None
    config_failed = False
    n = 0
    while ticks is None or n < ticks:
        n += 1
        try:
            now = clock()
            if last_maintain is None or now - last_maintain >= maintain_every:
                last_maintain = now
                try:
                    entries = read_entries(load_doc())
                    config_failed = False
                except Exception as err:
                    if not config_failed:
                        log("intake.config.failed %s" % err)
                    config_failed = True
                ids = {e["id"] for e in entries}
                for iid, proc in list(procs.items()):
                    if proc.poll() is not None:
                        del procs[iid]  # exited (and reaped); ensure_sink respawns
                    elif iid not in ids:
                        _stop(procs.pop(iid))  # entry removed from config
                for e in entries:
                    ensure_trusted(e, run=run)
                    proc = ensure_sink(e, run=run, spawn=spawn)
                    if proc is not None:
                        old = procs.get(e["id"])
                        if old is not None:
                            _stop(old)  # its sink is gone; do not keep a duplicate
                        procs[e["id"]] = proc
                        log("intake.sink.started %s" % e["id"])
            for e in entries:
                node = link_once(e, run=run)
                if node:
                    log("intake.linked %s %s" % (e["id"], node))
        except Exception as err:
            log("intake.tick.failed %s" % err)
        if ticks is None or n < ticks:
            sleep(link_every)


# Same file web.py reads (BASE / devices.yml).
DEVICES_YAML = Path(os.environ.get("PLAYBACK_HUB_DIR") or Path.home() / "playback-hub") / "devices.yml"


def _load_doc(path):
    import yaml  # hub dependency; imported here so the pure helpers need none
    if not Path(path).exists():
        return {}
    with open(path) as f:
        return yaml.safe_load(f) or {}


if __name__ == "__main__":
    if sys.argv[1:] != ["run"]:
        print("usage: intake.py run", file=sys.stderr)
        sys.exit(2)
    run_loop(lambda: _load_doc(DEVICES_YAML), log=lambda msg: print(msg, flush=True))
