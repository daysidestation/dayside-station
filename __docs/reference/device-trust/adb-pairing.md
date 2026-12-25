# Pairing a device over ADB

A household Android device is paired twice, and the two are separate:

| Pairing | Who trusts whom | Lasts | Without it |
|---|---|---|---|
| **ADB authorization** | The device trusts one computer's ADB key | Until it is revoked on the device or the device is factory reset | `adb devices` says `unauthorized`, or lists nothing |
| **Control credentials** | The Dayside app on the device trusts a control token and a recovery token, which home keeps | 30 days from each pairing | The server's calls to the app get `401`, while the screen itself may look fine |

The first pairing of control credentials needs ADB, so authorize ADB first. Neither is a
device key: those sign statements from the phone and are described in the
[README](README.md). They are enrolled by the phone itself, with no ADB.

A factory reset removes the app and both pairings. Installing an app build that does not
hold the current pair also needs a new first pairing.

## 1. Authorize ADB

Do this with a USB data cable. Some cables only charge.

1. On the device, open **Settings → About** and tap the build number seven times. Then turn
   on **USB debugging** in Developer options.
2. Connect the cable and run `adb devices -l`. The device shows an **Allow USB debugging**
   prompt. Choose **Always allow from this computer**, then **Allow**.
3. Run `adb devices -l` again. The state must be `device`. Check the model, so that the next
   commands go to the right one. With several devices attached, pass `-s <serial>` every time.

| `adb devices` shows | Do this |
|---|---|
| Nothing | Unplug and replug, or turn USB debugging off and on: some devices offer ADB only on the next connection. Try another cable |
| `unauthorized`, and no prompt on the device | An app in front can cover the prompt. Leave the kiosk page, then run `adb kill-server` and `adb start-server` to have it sent again |
| `offline` | Replug the cable, or `adb disconnect <address>:5555` and connect again |

### Over the network

The pairing command below and the backend's ADB provider use `<address>:5555`. With the
cable still connected:

```bash
adb -s <serial> tcpip 5555
adb connect <address>:5555
adb devices -l          # <address>:5555 must also say "device"
```

The device may ask to allow the connection once more. Network ADB usually turns off when the
device restarts; plug in the cable and repeat. It accepts any computer the device has
authorized, so use it on the home network only.

Android 11 and later can also pair with no cable, under **Developer options → Wireless
debugging → Pair device with pairing code**:

```bash
adb pair <address>:<pairing-port>       # asks for the six-digit code on the screen
adb connect <address>:<connect-port>    # a different port, shown on the Wireless debugging page
```

That port changes. If a phone paired this way stops answering, restart the ADB server and look
for its `_adb-tls-connect._tcp` name in `adb devices`; use that name with `-s`. For the pairing
command below, run `adb -s <name> tcpip 5555` once it is connected.

The server's container has an ADB key of its own and needs its own approval on the device. See
[ADB integration](../integrations/adb.md#4-docker-container-authentication).

### Facebook Portal

Seen on a 10-inch Portal (Android 9) after a factory reset:

- Settings, and so the ADB switch, could not be reached until the setup wizard was finished,
  which needed an account.
- After turning ADB on, the device was offered over USB only after a replug.
- Leave Meta's setup app and the accounts in place. Removing them can cost you ADB and the
  on-screen reset.

## 2. Pair the control credentials

The app must be installed and running. Check the device's clock too (`adb shell date`), because
the 30 days are counted on it.

```bash
export INFISICAL_PROJECT_ID=<project-id>
export DAYSIDE_INFISICAL_DOMAIN=https://<infisical-domain>
mkdir -p -m 700 ~/.config/dayside/pending
node __platforms/android/cli/enroll.mjs <device> first ~/.config/dayside/pending
```

`<device>` is the id in the private Android credentials (`portal`, `shield`…), whose `host` is
the address used above. You must be signed in with `infisical login`.

The command:

1. makes two new random tokens and keeps them in `<folder>/<device>.json`;
2. sends only their SHA-256 hashes to the app, over ADB (`PairControl`);
3. proves both tokens to the app through an ADB tunnel to its recovery port, which puts them in
   force;
4. saves them to the household secret, reads that copy back, and deletes the file.

It is done when it prints both lines:

```text
<device>: the device accepts the new credentials
<device>: saved
```

If it stops earlier, run the same command again: it continues from the file. Do not delete
the file by hand, because it can hold the only copy of tokens the device already uses. The
protocol, its time limits and the single-step commands are in the
[Android reference](../android/README.md#authentication).

## 3. Check it

Looking at the screen proves nothing about control. Check both ends:

```bash
node tools/cli/dayside-device.cli.mjs <device> lockdown status   # an answer, not 401
curl -s http://<server>/api/v1/device/<device>                   # the server's own view
```

The first command reads the same credentials, so run it through
`__platforms/android/tools/private-from-infisical.sh`.

| Result | Means |
|---|---|
| Your command works, the server's does not | Wait about 30 seconds: the server picks up a new pair by itself. If it still gets `401`, check that the command printed `saved` |
| `401` from both | The app was never paired, its pair expired, or another build was installed. Run `first` again |
| No answer | The app is not running, or the address changed |

## Keeping it

Renew before the 30 days end. A renewal uses the recovery token in force, so it works over the
home network with no ADB:

```bash
node __platforms/android/cli/enroll.mjs <device> renew ~/.config/dayside/pending
```

Run it weekly from a scheduled job (`__platforms/android/tools/renew-credentials.sh
<device>...`). Once a pair has expired only `first` works, and that needs ADB again. For a
device that is mounted on a wall or has network ADB closed, that means a cable.

To take a computer's access away, use **Revoke USB debugging authorizations** in Developer
options, and turn USB debugging off if nothing else needs it.
