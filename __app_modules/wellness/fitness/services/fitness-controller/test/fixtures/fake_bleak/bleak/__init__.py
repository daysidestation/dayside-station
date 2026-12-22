"""A stand-in for bleak in the monitor-script tests: counts discovery starts and
stops, and reports the target after FAKE_SEEN_AFTER_S if that is set."""
import asyncio
import json
import os
import sys
import time

COUNTS = {"start": 0, "stop": 0}


def _report(event):
    print(json.dumps({"fake": event, **COUNTS}), flush=True)


SCENARIOS = os.environ.get("FAKE_STEPS", "").split(",")


def step():
    return SCENARIOS[min(COUNTS["start"], len(SCENARIOS)) - 1]


class _Device:
    def __init__(self, address):
        self.address = address
        self.name = "FitBos Ball_TEST"


class BleakScanner:
    def __init__(self, detection_callback=None, **_kwargs):
        self._callback = detection_callback
        self._task = None

    async def start(self):
        COUNTS["start"] += 1
        _report("start")
        if COUNTS["start"] > 20:
            raise SystemExit(8)
        if step() == "scan":
            raise RuntimeError("GATT error 14")
        if step() and step() != "missing":
            self._callback(_Device(os.environ["FAKE_TARGET"]), None)
            return
        seen_after = os.environ.get("FAKE_SEEN_AFTER_S")
        if seen_after is not None:
            async def later():
                await asyncio.sleep(float(seen_after))
                self._callback(_Device(os.environ["FAKE_TARGET"]), None)
            self._task = asyncio.ensure_future(later())

    async def stop(self):
        COUNTS["stop"] += 1
        _report("stop")


class BleakClient:
    def __init__(self, device, timeout=20.0, disconnected_callback=None):
        self._connected = False

    @property
    def is_connected(self):
        return self._connected and (step() != "stable" or time.monotonic() - self.started < 11)

    async def pair(self, *args, **kwargs):
        raise SystemExit(9)

    async def write_gatt_char(self, *args, **kwargs):
        raise SystemExit(9)

    async def connect(self):
        if step() == "connect":
            raise RuntimeError("GATT error 14")
        if step():
            self.started = time.monotonic()
            self._connected = True
            return
        # The link fails at once, so the monitor goes back to scanning.
        raise RuntimeError("fake connect failure")

    async def disconnect(self):
        return None

    async def start_notify(self, uuid, handler):
        if step() == "notify":
            raise RuntimeError("GATT error 14")
        if step() == "data":
            handler(None, bytes.fromhex("fe 01 05 af 00 01 64 01 c4 5a 5a"))
        if step() in ("drop", "data"):
            self._connected = False
