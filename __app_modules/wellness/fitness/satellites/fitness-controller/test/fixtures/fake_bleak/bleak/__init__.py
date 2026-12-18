"""A stand-in for bleak in the monitor-script tests: counts discovery starts and
stops, and reports the target after FAKE_SEEN_AFTER_S if that is set."""
import asyncio
import json
import os
import sys

COUNTS = {"start": 0, "stop": 0}


def _report(event):
    print(json.dumps({"fake": event, **COUNTS}), flush=True)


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
    def __init__(self, device, timeout=20.0):
        self.is_connected = False

    async def connect(self):
        # The link fails at once, so the monitor goes back to scanning.
        raise RuntimeError("fake connect failure")

    async def disconnect(self):
        return None

    async def start_notify(self, *_args):
        return None
