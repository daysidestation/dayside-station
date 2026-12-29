# Relay protocol, version 1

A private station opens one outbound WebSocket (TLS, port 443) to a relay its household owns. Guests connect to the same relay. The relay carries typed messages between them. It has no route into the home network, no WireGuard configuration and no household authority. The station decides every request itself.

Local use and direct WireGuard federation do not need a relay.

| Part | Where |
| --- | --- |
| Message schema (JSON Schema 2020-12) | [`messages.schema.json`](../../../__capabilities/connectivity/portable/relay-v1/messages.schema.json) |
| Limits, checks and signatures, for Node and browsers | [`protocol.mjs`](../../../__capabilities/connectivity/portable/relay-v1/protocol.mjs) |
| Guest client | [`GuestClient.mjs`](../../../__capabilities/connectivity/portable/relay-v1/GuestClient.mjs) |
| Station connection and dispatch | [`RelayLink.mjs`](../../../__capabilities/connectivity/server/application/RelayLink.mjs), [`GuestGateway.mjs`](../../../__capabilities/connectivity/server/application/GuestGateway.mjs) |
| Relay, and a one-process deployment of it | [`RelayCore.mjs`](../../../__capabilities/connectivity/services/relay/RelayCore.mjs), [`referenceRelay.mjs`](../../../__capabilities/connectivity/services/relay/referenceRelay.mjs) |
| Example of every message, with valid signatures | [`transcript.json`](../../../__capabilities/connectivity/conformance/transcript.json) |

## Run the conformance suite

```sh
npm run test:file -- __capabilities/connectivity/conformance/relay.conformance.test.mjs
```

Expected: 33 tests pass. Fifteen cases run against each of two relays, a real WebSocket process and a simulated gateway. Set `MINIFLARE` to also run Cloudflare's, for 48 tests. In the simulation every message goes to a new worker, order is not kept, data messages can arrive twice, and connections can have a short lifetime.

## Keys and signatures

- Signatures are ECDSA P-256 with SHA-256, in the fixed 64-byte form. Keys are SPKI. Both are base64url without padding. Browsers can make a key pair whose private half cannot be exported.
- A signature covers the UTF-8 bytes of a JSON array of strings, whole numbers and booleans that starts with `"dayside-relay/1"` and a purpose. The arrays are listed in `signed` in `protocol.mjs`.
- `body` is a string that holds JSON text. The signature covers its exact characters, so no canonical JSON is needed.
- A secret (pairing code or invitation) is never sent. The sender proves it with HMAC-SHA-256 over its own new public key. The HMAC key is the base64url SHA-256 of the secret, and only that hash is stored.

| Key | Held by | Proves |
| --- | --- | --- |
| Installation key | The station only | This is the paired station. Also signs every answer to a guest |
| Relay key | The relay deployment | This is the relay the owner paired with |
| Session key | One guest's browser, or a peer household | This request comes from that session |

## Pairing and connecting

1. The deployment makes a pairing code. It works once and for 10 minutes. The owner copies the relay's address, its key and the code into the station.
2. The station sends `hello` with its key, a new nonce and the versions it speaks.
3. The relay sends `challenge`, signed with the relay key over both nonces. The station stops here if the key is not the one it was given.
4. The station sends `prove`, signed over both nonces. The first time it adds the pairing proof.
5. The relay sends `ready` with an `epoch`, its clock and its limits.

Every connection needs a new proof. A proof for one connection fails on the next, because the relay's nonce differs.

**One connection speaks for a station.** Each accepted connection gets a higher epoch. The earlier one is told `superseded` and closed, and anything it still sends is refused.

**Rotation.** `rotate` carries the new key, signed by the old key and the new one, with the current epoch. Save the new key before sending, and keep the old one until `rotated` arrives. If the connection is lost in between, only one of the two will be accepted.

**Unpairing.** `unpair` makes the relay forget the station. If the relay cannot be reached, delete the deployment. The station stops connecting until it is paired again.

## Staying connected

- Send `ping` every `heartbeatMs` (4 minutes by default). The station closes a connection that has brought nothing for more than two intervals. A provider that answers WebSocket-level pings by itself may do that as well.
- Reconnect after a random wait of up to 1 s, doubling to 60 s. After `goaway`, use its `waitMs` plus up to 1 s.
- There is no resumption. A new connection starts clean, on any worker. A guest's session lives in the station, so it is still valid after reconnecting. Streams are not.
- Nothing is queued while disconnected. When the station goes away, the relay sends each guest `status` with `online: false`, and every stream ends. Guests subscribe again when `online` returns.

## Requests

A guest sends `request` with an ID, its session, an operation name, a resource, a deadline, a body and a signature. The station checks, in this order:

1. The deadline is not past, and at most 60 s ahead (30 s of clock difference is allowed). `status` gives the guest the relay's clock.
2. The session exists and has not ended, and the signature matches its key.
3. The ID is new. The same request again gets the first answer, without running twice. The same ID with other content is `replayed`.
4. The operation is registered. Names look like `albums.view`. There is no field for a URL, path or method.
5. Household policy allows this session, operation, resource and input now.
6. After it runs, the session still exists. The answer is then cut to the permitted fields and signed.
7. After signing, the session is checked once more, right before sending. A repeated answer and the answer to `subscribe` get the same check. If the guest's connection or the station's has been lost, nothing is sent, and the guest can repeat the request.

Answers are remembered for a minute past the deadline, in memory. An operation that must survive a station restart without repeating uses the request ID as its own idempotency key.

`session.open` is the one operation without a session. It exchanges an invitation for a session bound to the guest's key.

**Cancel** stops the wait and the work where the operation supports it. A write that has started still finishes.

## Streams

`subscribe` opens a stream with room for a number of events (`credit`). Each event uses one, and the guest sends `credit` to make room. Each event is checked against policy again before it is sent.

| Kind | When there is no room |
| --- | --- |
| `latest`, such as heart rate | Keep only the newest value |
| `ordered`, such as call signals | Hold up to 256, then close with `slow_consumer` |

`seq` rises by one. The guest puts events in order. If a gap has not filled after 5 s, it ends the stream and subscribes again.

A stream ends with a signed `close`, or when either connection is lost.

## Revocation

The station ends a session by itself. Its streams close, later requests get `session_invalid`, and an answer in progress is not delivered, even one that is already being signed: the guest gets `session_invalid` instead. The guest page then clears the album it had started to show. Data already delivered cannot be recalled. While the relay is unreachable, a timer in the station ends sessions whose lease has passed, and tells the app to stop any direct media. Reconnecting never brings a session back.

Sessions live in the station. The relay holds no copy to fall out of date.

## Calls and large files

**Calls.** Home Line signals travel as an `ordered` stream and a `calls.signal` operation. Their `callId`, `attemptId`, `peerId`, `revision` and `sequence` keep the meaning they have in [`useCallSignaling.js`](../../../__app_modules/household/homeline/browser/call/useCallSignaling.js). The receiver drops a signal from another attempt, an older revision, or a sequence it has passed. Audio and video never cross the relay. They go directly, or through a TURN server with credentials that last no longer than the session's lease.

**Large files.** Anything over a frame needs its own path. The answer names an object: an ID, size, type, SHA-256 and expiry. The guest fetches it once over HTTPS from storage the household owns, and checks the hash. Version 1 reserves this and does not implement it.

## Limits and failures

| Limit | Value |
| --- | --- |
| Whole message, encoded | 32 KiB. This fits one Amazon API Gateway frame |
| `body` | 24 KiB of characters |
| Requests in progress per session | 64 |
| Messages per connection | 40 a second, with bursts of 80 |

| Code | Meaning | What the guest sees |
| --- | --- | --- |
| `offline` | The station cannot be reached | "This home is offline. Try again later." |
| `expired` | The deadline passed, or the connection reached its time limit | Retry with a new request |
| `session_invalid` | The session is unknown, ended or not this key's | "This link is no longer active." |
| `forbidden` | Not allowed, or the invitation is wrong, used or out of date | "You don't have access to this." |
| `unknown_operation` | The station does not offer it | An update may be needed |
| `replayed` | An ID was used again with other content | A defect in the client |
| `rate_limited`, `slow_consumer` | Too fast, or too slow | Wait, then subscribe again |
| `too_large`, `bad_message`, `unsupported_version` | The message cannot be used | A defect, or an update is needed |
| `not_paired`, `pairing_invalid`, `proof_invalid`, `superseded` | Station connection only | Shown to the owner |
| `canceled`, `internal` | Stopped, or failed inside the station | Retry later |

An `error` comes from the relay and is unsigned. It says nothing about the household's decision. An unknown station and one that is away give the same answer.

## What a dishonest relay could do

| It can | It cannot |
| --- | --- |
| Read operation names, resources, inputs and answers | Read invitation secrets or pairing codes |
| Drop, delay or reorder messages, and claim the station is offline | Change a request or an answer, or invent one |
| See when guests connect, and from which address | Use a guest's session, or repeat a request with a new effect |
| Accept no connections at all | Reach other operations, files or devices in the home |

**The guest page is a separate trust.** Whoever serves its JavaScript can read what the guest reads and act as the guest. A relay that also hosts the page has that power. [Guest architecture](guest-architecture.md#who-is-trusted-with-what) describes hosting it apart. Encrypting bodies from the relay is left for a later version.

Logs name codes and operations. They never hold bodies, secrets, signatures or resources.

## Mapping to providers

The relay keeps every fact in a shared store and none in memory. A provider supplies a store with an atomic `update` for one key, a way to send to a connection held elsewhere, and a way to close one.

| | One container | Cloudflare Durable Objects | Amazon API Gateway and Lambda | Vercel Functions |
| --- | --- | --- | --- | --- |
| Connections | The process | One object per station holds its station and guest sockets | The gateway. Messages go to Lambda | Each stays with one function instance |
| Store | Memory, or a file to survive a restart | The object's own storage | DynamoDB conditional writes | An outside store and messaging, such as Redis |
| Idle cost | The container's price | [No duration charge while hibernating](https://developers.cloudflare.com/durable-objects/platform/pricing) | Connection minutes | Function time while connected |
| Known limits | Your host's | Requests and duration have daily free limits | [32 KB frames, 10 minutes idle, 2 hours in total](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-execution-service-websocket-limits-table.html) | [A connection ends at the function's maximum duration](https://vercel.com/docs/functions/websockets) |
| Fit | The portable reference | Best for low idle cost | Works. Ordering and expiry rely on the rules above | Weakest: short connections and an extra service |

The container and Cloudflare have code and pass the suite, Cloudflare in its own runtime on a test machine. The other columns come from the providers' documentation on December 22, 2026. [Hosting](hosting.md) compares more hosts and has the steps.

## Checklist for a new relay adapter

- [ ] Add its factory to `relays` in the conformance suite and pass every case.
- [ ] `update` is atomic for one key when two workers use it at once.
- [ ] A message to a closed connection reports failure.
- [ ] Losing a connection always leads to `close`, even when the provider ends it.
- [ ] Messages of one connection may arrive out of order without harm. Test it with the provider's real behavior.
- [ ] The heartbeat is shorter than the provider's idle limit, and `goaway` comes before a planned end.
- [ ] Provider logs keep no message text.
- [ ] Record monthly cost when idle and for one hour of use, and prove that teardown removes everything.

## Versions

Both sides list the versions they speak, and the relay picks one. There are no separate feature flags: each version is one fixed set of messages. A change that an older reader would refuse, including a new field, needs a new version. A relay serves the current version and the one before. Update the relay first, then the station, then the guest page.
