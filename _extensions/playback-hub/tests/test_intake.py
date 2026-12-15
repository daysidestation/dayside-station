#!/usr/bin/env python3
"""intake.py: config, D-Bus paths, AVRCP parsing, commands, and the runtime
behind a fake runner.

Run: python3 tests/test_intake.py
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import intake  # noqa: E402

FAILS = []
def check(cond, msg):
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        FAILS.append(msg)

# --- config ---
doc = {"intake": [
    {"id": "kc-s24", "name": "KC's S24", "mac": "dc:69:e2:e5:ab:e8", "controller": "hci8"},
    {"id": "bad id!", "mac": "x"},
]}
entries = intake.read_entries(doc)
check(len(entries) == 1, "invalid entries are dropped")
e = entries[0]
check(e["mac"] == "DC:69:E2:E5:AB:E8", "mac upper-cased")
check(e["sink"] == "dayside-intake.kc-s24", "sink name derived from id")
check(e["device_path"] == "/org/bluez/hci8/dev_DC_69_E2_E5_AB_E8", "device path")
check(intake.read_entries({}) == [], "no intake section -> empty")
check(intake.find_entry(entries, "kc-s24") is e, "find by id")
check(intake.find_entry(entries, "nope") is None, "unknown id -> None")

dups = intake.read_entries({"intake": [
    {"id": "kc-s24", "mac": "DC:69:E2:E5:AB:E8", "controller": "hci8"},
    {"id": "kc-s24", "mac": "11:22:33:44:55:66", "controller": "hci9"},
]})
check(len(dups) == 1 and dups[0]["mac"] == "DC:69:E2:E5:AB:E8", "duplicate id: first kept, later dropped")

# --- AVRCP parsing (busctl --json=short GetAll output, captured on the hub) ---
out = ('{"type":"a{sv}","data":[{"Name":{"type":"s","data":"Media Player"},'
       '"Type":{"type":"s","data":"Audio"},"Subtype":{"type":"s","data":"Audio Book"},'
       '"Position":{"type":"u","data":1253232},"Status":{"type":"s","data":"playing"},'
       '"Track":{"type":"a{sv}","data":{"Title":{"type":"s","data":"Endurance"},'
       '"TrackNumber":{"type":"u","data":1},"NumberOfTracks":{"type":"u","data":1},'
       '"Duration":{"type":"u","data":37267805},"Album":{"type":"s","data":"Endurance"},'
       '"Artist":{"type":"s","data":"Alfred Lansing"},"Genre":{"type":"s","data":""}}},'
       '"Device":{"type":"o","data":"/org/bluez/hci8/dev_DC_69_E2_E5_AB_E8"}}]}\n')
st = intake.parse_player_json(out)
check(st["status"] == "playing", "status")
check(st["position_ms"] == 1253232, "position")
check(st["track"] == {"title": "Endurance", "artist": "Alfred Lansing",
                       "album": "Endurance", "duration_ms": 37267805}, "track")

def getall(props):
    return json.dumps({"type": "a{sv}", "data": [props]})

quoted = intake.parse_player_json(
    '{"type":"a{sv}","data":[{"Status":{"type":"s","data":"paused"},'
    '"Track":{"type":"a{sv}","data":{"Title":{"type":"s","data":"Beyonc\\u00e9 \\"Live\\""}}}}]}')
check(quoted["track"]["title"] == 'Beyoncé "Live"', "quote and non-ASCII title decoded")

only_title = intake.parse_player_json(getall({
    "Status": {"type": "s", "data": "playing"}, "Position": {"type": "u", "data": 5},
    "Track": {"type": "a{sv}", "data": {"Title": {"type": "s", "data": "Solo"}}}}))
check(only_title["track"] == {"title": "Solo", "artist": None, "album": None, "duration_ms": None},
      "track with only Title: other fields None")
no_pos = intake.parse_player_json(getall({"Status": {"type": "s", "data": "stopped"}}))
check(no_pos["position_ms"] is None and no_pos["status"] == "stopped", "Position absent -> position_ms None")
check(intake.parse_player_json(getall({}))["status"] is None, "Status absent -> None")
check(intake.parse_player_json(getall({"Track": {"type": "a{sv}", "data": {
    "Title": {"type": "s", "data": ""}}}}))["track"]["title"] is None, "empty string -> None")
check(intake.parse_player_json('{"type":"a{sv}","data":[{') is None, "malformed JSON -> None")
check(intake.parse_player_json("") is None, "empty output -> None")
check(intake.parse_player_json('{"type":"a{sv}","data":[]}') is None, "no data -> None")

# --- commands ---
check(intake.player_method("play") == "Play", "play")
check(intake.player_method("previous") == "Previous", "previous")
check(intake.player_method("rm -rf") is None, "unknown command refused")

# --- runtime with a fake runner ---
calls = []
def fake(responses):
    def run(argv, timeout=5):
        calls.append(list(argv))
        for key, val in responses.items():
            if key in " ".join(argv):
                return val
        return (0, "")
    return run

PLAYER = e["device_path"] + "/player3"
HAS_PLAYER = {"MediaControl1 Player": (0, 'o "%s"\n' % PLAYER)}

# player_path
calls.clear()
check(intake.player_path(e, run=fake(HAS_PLAYER)) == PLAYER, "player_path parses o \"...\"")
check(calls[0] == ["busctl", "get-property", "org.bluez", e["device_path"],
                   "org.bluez.MediaControl1", "Player"], "player_path reads MediaControl1.Player")
check(intake.player_path(e, run=fake({"MediaControl1 Player": (1, "")})) is None, "player_path rc!=0 -> None")
check(intake.player_path(e, run=fake({"MediaControl1 Player": (0, "")})) is None, "player_path empty -> None")

# read_state
calls.clear()
run = fake({**HAS_PLAYER, "GetAll": (0, out)})
check(intake.read_state(e, run=run)["track"]["title"] == "Endurance", "read_state parses GetAll JSON")
check(calls[1] == ["busctl", "--json=short", "call", "org.bluez", PLAYER,
                   "org.freedesktop.DBus.Properties", "GetAll", "s", "org.bluez.MediaPlayer1"],
      "read_state calls GetAll on the current player")

calls.clear()
check(intake.read_state(e, run=fake({"MediaControl1 Player": (1, "")})) is None, "no player -> None")
check(len(calls) == 1, "no player -> no GetAll call")
check(intake.read_state(e, run=fake({**HAS_PLAYER, "GetAll": (1, "")})) is None, "GetAll fails -> None")

# send_command
calls.clear()
check(intake.send_command(e, "pause", run=fake(HAS_PLAYER)) is True, "send ok")
check(calls[-1] == ["busctl", "call", "org.bluez", PLAYER, "org.bluez.MediaPlayer1", "Pause"],
      "busctl call Pause on the current player")
calls.clear()
check(intake.send_command(e, "bogus", run=fake(HAS_PLAYER)) is False and calls == [],
      "bogus refused without a call")
calls.clear()
check(intake.send_command(e, "play", run=fake({"MediaControl1 Player": (1, "")})) is False,
      "no player -> send False")
check(not any(c[1] == "call" for c in calls), "no player -> no method call")

# ensure_trusted
calls.clear()
intake.ensure_trusted(e, run=fake({"Trusted": (0, "b false\n")}))
check(any(c[1] == "set-property" and c[-1] == "true" for c in calls), "sets Trusted when false")
calls.clear()
intake.ensure_trusted(e, run=fake({"Trusted": (0, "b true\n")}))
check(not any(c[1] == "set-property" for c in calls), "no write when already trusted")

# link_once
NODE = "bluez_input.DC_69_E2_E5_AB_E8.2"
FL = ["pw-link", NODE + ":output_FL", "dayside-intake.kc-s24:playback_FL"]
FR = ["pw-link", NODE + ":output_FR", "dayside-intake.kc-s24:playback_FR"]
outputs = ("alsa_input.usb-mic:capture_FL\n"
           "bluez_input.DC_69_E2_E5_AB_E8.1:output_MONO\n"      # HFP node, same MAC: ignored
           + NODE + ":output_FL\n" + NODE + ":output_FR\n"
           "dayside-intake.kc-s24-out:output_FL\n")
other = ("bluez_input.11_22_33_44_55_66.4:output_FL\n"
         "  |-> dayside-intake.other:playback_FL\n"
         "dayside-intake.other:playback_FL\n"
         "  |<- bluez_input.11_22_33_44_55_66.4:output_FL\n")

calls.clear()
linked = intake.link_once(e, run=fake({"pw-link -o": (0, outputs), "pw-link -l": (0, other)}))
check(linked == NODE, "link_once finds the phone's stereo node")
check(FL in calls and FR in calls, "links FL and FR")
check(not any("output_MONO" in " ".join(c) for c in calls), "HFP mono node ignored")

calls.clear()
check(intake.link_once(e, run=fake({"pw-link -o": (0, "bluez_input.DC_69_E2_E5_AB_E8.1:output_MONO\n"),
                                    "pw-link -l": (0, "")})) is None, "only an HFP node -> None")
check(not any(len(c) == 3 and c[0] == "pw-link" for c in calls), "only an HFP node -> no links")

calls.clear()
check(intake.link_once(e, run=fake({"pw-link -o": (0, NODE + ":output_FL\n"), "pw-link -l": (0, "")})) is None,
      "FL without FR -> None")

# only our sink's input side shows the link (FL), plus the phone linked elsewhere
fl_only = (NODE + ":output_FL\n"
           "  |-> dayside-intake.kc-s24:playback_FL\n"
           "dayside-intake.kc-s24:playback_FL\n"
           "  |<- " + NODE + ":output_FL\n" + other)
calls.clear()
check(intake.link_once(e, run=fake({"pw-link -o": (0, outputs), "pw-link -l": (0, fl_only)})) == NODE,
      "FL linked, FR not -> links")
check(FR in calls and FL not in calls, "links only the missing FR")

# phone FL goes to a DIFFERENT sink: still link to ours
elsewhere = (NODE + ":output_FL\n"
             "  |-> dayside-intake.other:playback_FL\n"
             "dayside-intake.kc-s24:playback_FL\n"
             "  |<- bluez_input.11_22_33_44_55_66.4:output_FL\n")
calls.clear()
check(intake.link_once(e, run=fake({"pw-link -o": (0, outputs), "pw-link -l": (0, elsewhere)})) == NODE,
      "phone linked to another sink -> links ours")
check(FL in calls and FR in calls, "links both channels to ours")

both = (NODE + ":output_FL\n  |-> dayside-intake.kc-s24:playback_FL\n"
        + NODE + ":output_FR\n  |-> dayside-intake.kc-s24:playback_FR\n"
        "dayside-intake.kc-s24:playback_FL\n  |<- " + NODE + ":output_FL\n"
        "dayside-intake.kc-s24:playback_FR\n  |<- " + NODE + ":output_FR\n" + other)
calls.clear()
check(intake.link_once(e, run=fake({"pw-link -o": (0, outputs), "pw-link -l": (0, both)})) is None,
      "both linked -> no-op")
check(FL not in calls and FR not in calls, "both linked -> no pw-link calls")

# pw-link -l fails: the listing is unknown, so nothing is linked
calls.clear()
check(intake.link_once(e, run=fake({"pw-link -o": (0, outputs), "pw-link -l": (1, "")})) is None,
      "pw-link -l fails -> None")
check(FL not in calls and FR not in calls, "pw-link -l fails -> no pw-link calls")

# ensure_sink
spawned = []
def fake_spawn(argv, **kw):
    spawned.append(list(argv))
    return "PROC"
check(intake.ensure_sink(e, run=fake({"pw-link -i": (0, "alsa_output.x:playback_FL\n")}),
                         spawn=fake_spawn) == "PROC", "missing sink -> spawned, returns the process")
check(len(spawned) == 1 and spawned[0][0] == "pw-loopback"
      and any("node.name=dayside-intake.kc-s24" in a for a in spawned[0]), "spawns one pw-loopback for the sink")
spawned.clear()
present = "dayside-intake.kc-s24:playback_FL\ndayside-intake.kc-s24:playback_FR\n"
check(intake.ensure_sink(e, run=fake({"pw-link -i": (0, present)}), spawn=fake_spawn) is None,
      "sink present -> None")
check(spawned == [], "sink present -> nothing spawned")
check(intake.ensure_sink(e, run=fake({"pw-link -i": (1, "")}), spawn=fake_spawn) is None,
      "pw-link -i fails -> None")
check(spawned == [], "pw-link -i fails -> nothing spawned")

# stream_argv
argv = intake.stream_argv(e)
check(argv[0] == "sh" and "pw-record" in argv[2] and "dayside-intake.kc-s24" in argv[2], "stream reads the sink")
check("-f mp3" in argv[2] and "pipe:1" in argv[2], "stream encodes mp3 to stdout")
try:
    intake.stream_argv({**e, "sink": "x'; rm -rf /"})
    check(False, "unsafe sink name rejected")
except ValueError:
    check(True, "unsafe sink name rejected")

# --- run_loop ---
class FakeProc:
    def __init__(self):
        self.rc = None
        self.terminated = False
    def poll(self):
        return self.rc
    def terminate(self):
        self.terminated = True
        self.rc = -15
    def wait(self, timeout=None):
        return self.rc

def loop_env(responses, doc=None, load=None):
    env = {"now": 0.0, "logs": [], "procs": [], "calls": []}
    def run(argv, timeout=5):
        env["calls"].append(list(argv))
        if env.get("raise_on") and env["raise_on"](argv):
            raise RuntimeError("boom")
        for key, val in responses.items():
            if key in " ".join(argv):
                return val
        return (0, "")
    def spawn(argv, **kw):
        p = FakeProc()
        env["procs"].append((list(argv), p))
        return p
    def sleep(s):
        env["now"] += s
    env["kw"] = dict(sleep=sleep, run=run, spawn=spawn, clock=lambda: env["now"],
                     log=env["logs"].append)
    env["load"] = load or (lambda: doc)
    return env

LOOP_DOC = {"intake": [{"id": "kc-s24", "mac": "DC:69:E2:E5:AB:E8", "controller": "hci8"}]}
STREAMING = {"Trusted": (0, "b true\n"), "pw-link -i": (0, ""), "pw-link -o": (0, outputs),
             "pw-link -l": (0, "")}

# 1. one tick: trust read, one sink spawn, one FL+FR link pair, both logged
env = loop_env(STREAMING, doc=LOOP_DOC)
intake.run_loop(env["load"], ticks=1, **env["kw"])
trust_reads = [c for c in env["calls"] if c[:2] == ["busctl", "get-property"] and c[-1] == "Trusted"]
check(len(trust_reads) == 1, "loop tick 1: one Trusted read")
check(len(env["procs"]) == 1 and env["procs"][0][0][0] == "pw-loopback", "loop tick 1: one pw-loopback")
check(env["calls"].count(FL) == 1 and env["calls"].count(FR) == 1, "loop tick 1: one FL+FR link pair")
check("intake.sink.started kc-s24" in env["logs"], "loop logs sink.started")
check("intake.linked kc-s24 " + NODE in env["logs"], "loop logs linked")
check(env["now"] == 0.0, "no sleep after the last tick")

# 2. three ticks 0.25s apart: one maintenance pass, a link attempt every tick
env = loop_env(STREAMING, doc=LOOP_DOC)
intake.run_loop(env["load"], ticks=3, **env["kw"])
check(len(env["procs"]) == 1, "3 ticks: one spawn total")
check(sum(1 for c in env["calls"] if c[-1] == "Trusted") == 1, "3 ticks: one maintenance pass")
check(sum(1 for c in env["calls"] if c == ["pw-link", "-o"]) == 3, "3 ticks: link attempted every tick")
check(env["now"] == 0.5, "slept link_every between ticks")

# 3. config load fails on a later maintenance pass: previous entries kept, logged once
loads = {"n": 0}
def flaky_load():
    loads["n"] += 1
    if loads["n"] > 1:
        raise OSError("disk gone")
    return LOOP_DOC
env = loop_env(STREAMING, load=flaky_load)
intake.run_loop(env["load"], ticks=3, maintain_every=0.25, **env["kw"])
check(loads["n"] == 3, "config reloaded each maintenance pass")
check(sum(1 for c in env["calls"] if c == ["pw-link", "-o"]) == 3, "failed reload keeps previous entries")
check(env["logs"].count("intake.config.failed disk gone") == 1, "config failure logged once")

# 4. a tick whose run raises is logged and the loop continues
env = loop_env(STREAMING, doc=LOOP_DOC)
state = {"n": 0}
def raise_first_list(argv):
    if argv == ["pw-link", "-o"]:
        state["n"] += 1
        return state["n"] == 1
    return False
env["raise_on"] = raise_first_list
intake.run_loop(env["load"], ticks=2, **env["kw"])
check("intake.tick.failed boom" in env["logs"], "tick failure logged")
check("intake.linked kc-s24 " + NODE in env["logs"], "loop continued and linked on the next tick")

# 5. an exited pw-loopback handle is dropped on the next maintenance pass
env = loop_env(STREAMING, doc=LOOP_DOC)
orig_spawn = env["kw"]["spawn"]
def spawn_then_exit(argv, **kw):
    p = orig_spawn(argv, **kw)
    if len(env["procs"]) == 1:
        p.rc = 0  # the first one exits right away
    return p
env["kw"]["spawn"] = spawn_then_exit
intake.run_loop(env["load"], ticks=2, maintain_every=0.25, **env["kw"])
check(len(env["procs"]) == 2, "exited sink respawned on the next pass")
check(not env["procs"][0][1].terminated, "exited handle dropped, not terminated")
check(env["logs"].count("intake.sink.started kc-s24") == 2, "respawn logged")
# a still-running handle whose sink vanished is stopped before the respawn
env = loop_env(STREAMING, doc=LOOP_DOC)
intake.run_loop(env["load"], ticks=2, maintain_every=0.25, **env["kw"])
check(len(env["procs"]) == 2 and env["procs"][0][1].terminated, "live duplicate stopped on respawn")

print("\n%d failure(s)" % len(FAILS))
sys.exit(1 if FAILS else 0)
