# Dayside Station terminal

Kiosk mode is opt-in on Linux x86_64. Keep Firefox, ordinary browsers, standalone PWA and browser fullscreen available on every display. This launcher changes no host policy. Do not install it during build or validation.

In the existing private device record retain its ID and bindings. Select exactly one of the following combinations.

| platform | variant | profiles | example runtime origin | start and readiness | audio sink example | watchdog |
| --- | --- | --- | --- | --- | --- | --- |
| chromium | terminal | [screen-host/office] | https://office.test | /screen/example | office-output | 18 s |
| chromium | terminal | [screen-host/garage] | https://garage.test | /fitness | garage-output | 12 s |

Override timeout in milliseconds under the selected profile in settings (8000 to 24000). The office probe looks for the configured screen root. Fitness signals initialization with no fetch error. Set STATION_DEVICE_ID separately at launch to the preserved Station ID for this display. The fresh session starts at /fitness?device=ID so Fitness captures its identity before replacing the URL. Only this exact query on this route is accepted. All fragments are rejected. Bind STATION_FITNESS_SCREENS to the comma-separated screen IDs configured for this Station, including its first screen (example training,history). Home is always available. Fitness permits these screens, their session links, single and grouped menu IDs, and play, show and module routes with one identifier.

Download the [official Electron Linux x64 ZIP](https://github.com/electron/electron/releases/tag/v45.8.2) outside Git. Set DAYSIDE_ELECTRON_ZIP to its absolute path. The adapter verifies the archive digest before repackaging with zip and unzip. Run from the repository root.

```sh
node tools/cli/device.cli.mjs build "$ID" --devices "$DEVICES" --out "$OUT"
```

For separate authorized provisioning verify the recorded digest and unpack a fresh generation. Run as an unprivileged graphical user with working Chromium sandbox, curl, GNU timeout, pactl and PulseAudio or PipeWire compatibility. Keep the existing display-mode guard and set DISPLAY_GUARD to its absolute executable path. It must exit successfully only in the required mode. Bind STATION_ORIGIN to the canonical HTTPS origin without trailing slash, STATION_SCREEN to the office screen ID (example above), STATION_SINK to the exact sink name and TERMINAL_KEY_FILE to a separate owner-only file holding 32–128 random base64url characters. Never put the bearer in arguments, inventory or logs. Run ./start.sh for one attempt or ./recover.sh for bounded backoff. Both check display, sink and network before launch. Stop the supervisor before reverting to a previously verified directory or returning to a browser. No startup registration, browser replacement, display changes or default sink changes are performed.

Use Authorization Bearer on loopback 127.0.0.1 port 8765 for GET /status, POST /kiosk/reload and GET /debug/screenshot (PNG). No remote listener or arbitrary URL control. Restrict access to screenshot data. The bearer is independent of Station authentication and operation authorization. The isolated session is ephemeral, denies permission requests and checks deployed HTML every minute. Verify stable HTML and hashed assets before rollout.

Before deployment record separate on-hardware results for both profiles. Test cold boot with delayed network and missing sink, display guard refusal, renderer crash and hung renderer recovery within 30 seconds, service redeploy, authenticated control refusal and recovery. Verify Plex DASH H.264/AAC hardware decode and sustained playback, EmulatorJS WASM and SharedArrayBuffer with cross-origin isolation, gamepad, WebGL, 1080p touch, audio autoplay and correct sink after wake, sensors and a complete session. Verify browser, PWA and fullscreen access independently. Keep deployment blocked on any missing evidence.
