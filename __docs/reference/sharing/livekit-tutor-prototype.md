# Tutor sessions on LiveKit: prototype and decision

**Decision: go, as an optional adapter.** A self-hosted [LiveKit](https://github.com/livekit/livekit) server can carry audio, video and TURN while Dayside draws every control and School keeps the lesson. Before anyone relies on it, the four conditions at the end must be met. Recording is a separate choice with a much larger server.

The prototype is in [`prototypes/tutor-media`](../../../__app_modules/learning/school/prototypes/tutor-media/). It uses made-up data and is not connected to a running station.

## What was tested

| Question | Result |
| --- | --- |
| Can two browsers see and hear each other in Dayside's own components? | Yes, with Dayside's own camera and microphone buttons. There is no LiveKit interface |
| Who owns the lesson? | School. The tutor's button sends `lesson.checkpoint.open` through the [relay](relay-protocol-v1.md). The learner sees School's own [question overlay](../../../__app_modules/learning/school/browser/lesson/CheckpointQuizOverlay.jsx), and School's `RecordCheckpointAnswer` grades it |
| What if the media server dies during a question? | The question stays. The learner answered wrong, then right, with the server stopped. School saved one `checkpoint_cleared`. After the restart the picture came back, and no lesson record had changed |
| Does removing a tutor hold? | Yes, with the setting below. The learner's camera also stops |
| Does an expired session hold? | Yes. The station's lease ends it |
| Separate networks? | Two networks, each behind its own NAT, that cannot reach each other: both people connected directly to the server |
| A strict network? | With everything blocked for the tutor except signaling and TURN, the tutor's browser moved to TURN by itself. Both had a picture 2.3 s after the session was set up |
| A recording that lines up with School? | The question's time matched the video to within 0.8 s |

## Run it

Two browsers, outage, removal and expiry. `LIVEKIT_ADDRESS` adds the TURN case and needs one of this machine's own network addresses, because Chromium sends no TURN request to loopback.

```sh
LIVEKIT_SERVER=/path/to/livekit-server \
LIVEKIT_CLIENT=/path/to/livekit-client/dist/livekit-client.esm.mjs \
LIVEKIT_ADDRESS=192.0.2.10 \
npm run test:file -- __app_modules/learning/school/prototypes/tutor-media/tutorMedia.test.mjs
```

Expected: 4 tests pass. Without the first two variables they are skipped. The versions used were server 1.14.1 and client 2.26.3.

Separate networks and recording need Linux and Docker. The **Tutor media prototype** workflow in GitHub Actions runs them, or use `node __app_modules/learning/school/prototypes/tutor-media/separateNetworks.mjs`.

## What we learned

- **Removal needs two settings.** LiveKit lets a removed person back in with the credential they still hold. Turn on `token_revocation`, and pass `revoke_token_ts` when removing. Without that time, credentials from the last minute still worked in the test. [`LiveKitRooms`](../../../__backend/src/1_adapters/media-session/LiveKitRooms.mjs) does this.
- **A short credential does not end a call.** LiveKit renews it for a connected person. The station has to remove them when the lease ends, and try again if the media server is away.
- **The learner's camera follows the station.** It stops when the station says no tutor is present, whether or not the media server can be reached.
- **Create rooms explicitly.** With `auto_create: false`, an old credential cannot open a closed room.
- **TURN stays out of the home.** LiveKit's TURN refuses private addresses unless they are listed. Keep it that way.
- **The question covered the camera and recording buttons.** A learner could not stop either one while answering. These controls now stay on top. Any app that uses live media needs the same.
- **Coming back must not turn a camera on.** After a reconnection, a camera that was off stays off.

## What it needs

| Port | Use | Public |
| --- | --- | --- |
| TCP 443, to 7880 | Signaling, behind a TLS proxy | Yes |
| UDP 7882 | Audio and video | Yes |
| TCP 7881 | Audio and video when UDP is blocked | Yes |
| UDP 3478 | TURN | Yes |
| TCP 443 or 5349, on its own address or proxy | TURN over TLS, for networks that allow only web traffic | Optional, not tested |

These follow [LiveKit's port list](https://docs.livekit.io/transport/self-hosting/ports-firewall/), with one UDP port in place of its 10,000-port range. Run it on a small cloud server. Hosting it at home would need open router ports.

| Measured with one learner and one tutor | Direct | TURN only |
| --- | --- | --- |
| Sent by each person | 1.4 Mbit/s | 1.4 Mbit/s |
| Server processor, percent of one core | 7 | 9 |
| Server memory | 107 MB | 108 MB |

An hour of a two-person session is about 1.3 GB out of the server. With nobody connected, it used 0.2% of one core and 61 MB. **LiveKit does not scale to zero**: the cost while idle is the price of the smallest server. The test picture moves constantly, so a person on camera may use less.

**If it is down,** lessons, questions and progress on the home network continue. The tutor keeps the question button and progress through the relay, and sees that video is unavailable.

## Recording

Recording uses LiveKit's separate [Egress service](https://docs.livekit.io/transport/self-hosting/egress/). It needs Redis and, for each instance, at least 4 processor cores and 4 GB of memory. Start it only when a household records.

- **Consent.** It started only after both people agreed. Either one can stop it, and leaving stops it. Both screens showed it.
- **Alignment.** Egress reports `started_at` in nanoseconds since 1970. School's event time minus that gives the position in the video. In the test a change of picture at 6.37 s appeared at 7.10 s. Allow about one second, and keep the clocks in sync.
- **What the picture contains.** Only camera and microphone. School's question is not in it, because it is not a LiveKit track. To show it, build a [custom layout page](https://docs.livekit.io/transport/media/ingress-egress/egress/composite-recording/) that reads the lesson, or keep a timeline of School events next to the video. Prefer the timeline: it stays editable and does not put a child's answers into the video.
- **RTMP.** One recording wrote an MP4 and sent 1280×720 H.264 with AAC to a test RTMP server at the same time. No public broadcast was made.

## Alternatives

| | Choose it when |
| --- | --- |
| Direct browser to browser, as Home Line does, with TURN as a fallback | Two people and no recording. It costs less while idle |
| LiveKit | Three or more people, recording, or one place to end media for everyone |

A two-person tutor session can start on Home Line's direct media and move to LiveKit later. The station's operations stay the same.

## Before real use

1. Put it behind the household's own domain with TLS, and test TURN over TLS on a real restricted network.
2. Build sessions, consent and leases in Sharing. The prototype keeps them in one test file.
3. Give the tutor's checkpoint button its own reviewed School operation and permission.
4. Test on the actual tablet and TV. Only Chromium on Linux was used.
