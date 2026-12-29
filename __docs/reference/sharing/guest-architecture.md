# Guest architecture

Dayside Guest lets a household publish a small web experience to someone outside. The guest needs a browser and a link. The private station stays in charge of the data, the policy and the work. Nothing here depends on a service that Dayside runs, and the home keeps working when the cloud part is down.

**Status: design.** The [relay protocol](relay-protocol-v1.md) is built and tested. The rest of this page is the contract for the code that follows.

## The parts

```mermaid
flowchart LR
  subgraph Outside
    G[Guest's browser]
    P[Another household's station]
  end
  subgraph Cloud["The household's own cloud account"]
    S[Static guest page]
    R[Relay]
    T[TURN, optional]
  end
  subgraph Home["Home network"]
    D[Station: policy, data, apps]
    L[TVs, tablets, sensors]
  end
  G -- loads --> S
  G -- signed requests --> R
  P -- signed requests --> R
  D -- outbound WebSocket, port 443 --> R
  G -. direct audio and video .- L
  G -. fallback media .- T
  D --- L
  P -. WireGuard, no relay needed .- D
```

The station opens the only connection to the cloud. The cloud never receives a WireGuard configuration, a route into the home, an administrator's rights or another service's credentials.

## Who owns what

Two new capabilities follow the [usual layout](../core/project-layout.md): `domain`, `application` with its ports, `adapters`, `api`, `composition.mjs` and `public.mjs`.

| Owner | Owns | Does not own |
| --- | --- | --- |
| **Sharing** (`__capabilities/sharing`) | Invitations, standing guest relationships, their grants, enrolled guest devices, active sessions | How messages travel, or what an app's data means |
| **Connectivity** (`__capabilities/connectivity`) | Installation and peer identity, pairing, relay and WireGuard transport, the gateway's lifecycle | Who may do what |
| **IAM** (`__capabilities/iam`) | Policy, decisions and the audit | Invitations |
| **Each app** | Its guest operations, event fields, permissions and guest views | Sessions and transport |
| **Composition** (`5_composition`) | Connecting the above, and choosing adapters | Business rules |

Provider code for a relay or TURN host goes in `__backend/src/1_adapters`. The relay's own runtime ships from Connectivity's `services/` folder and never imports household code.

An app offers a guest operation by registering it, with a name, a permission, an effect, an input check and an output projection. **Registration makes an operation possible. It grants nothing.**

## Identities stay separate

| Question | Example |
| --- | --- |
| Who is acting? | A guest session, or a person in a peer household |
| For which household do they act? | None for a guest. The peer's own household for federation |
| Whose resource is it? | The household that shared the album |

Redeeming an invitation creates a session. It never creates a membership, an account or a seat. Two households on one station and two separate stations are different cases: the second needs a peer identity and its own proof.

## Three lifetimes

| | Starts | Ends | Ending it means |
| --- | --- | --- | --- |
| **Relationship**, optional | The guest and an owner both choose to keep in touch | An owner removes it | Its devices, sessions and grants all end |
| **Enrolled device** | The guest allows notifications on that browser | Either side removes it | That browser can no longer open sessions. Other devices still can |
| **Session** | An invitation or an enrolled device opens one | Its lease passes, the activity ends or an owner stops it | Streams close and media stops. The relationship remains |

A one-time link has only a session. For a coach, each workout needs its own session, approved in the home.

## Who is trusted with what

| Part | If it turns bad, it can | Protection |
| --- | --- | --- |
| **Relay** | Read and drop traffic, claim the home is offline | Requests and answers are signed. Secrets are never sent |
| **The site that serves the guest page** | Do whatever the guest can do, and read what the guest reads | Narrow, short grants. Host the page apart from the relay |
| **A leaked link** | Open the session first | Links work once and expire. An owner sees who opened it, and can require a second check such as a spoken code |
| **A lost guest device** | Use its session until the lease ends | End the device. Leases are short |
| **A guest who misbehaves** | Send anything the operation accepts | Input checks, limits, permitted fields, policy at every request |

Encryption cannot protect a guest from a changed page. A household that worries about this can serve the page from its own domain with a pinned build, and give the guest the address in person.

**The longest stale access.** Ending a session in the station works on its next request or event. Direct audio and video do not pass through the station, so the device that publishes them holds a lease, renewed every 20 s and valid for 60 s. It stops sending when the lease is refused or runs out, even with no signaling. The most a removed guest can keep seeing is 60 s.

## What the station checks

The relay may accept only its own guest page's browser origin. That keeps other sites from using it and proves nothing about the caller, so the station does not rely on it.

The [protocol](relay-protocol-v1.md#requests) lists the order of checks. In short: size and shape, session and signature, repeat, registered operation, current policy, the app's own rules, then permitted fields on the way out. Streams are checked again for each event.

**The owner cuts first.** A grant's field list names only top-level fields, and a list such as `photos` leaves whole. So the operation's owner builds its answer from named fields at every level before Sharing applies the grant. `albums.view` answers with a title, and an ID and caption for each photo. Image bytes leave only through `albums.photo`, which needs its own grant. The [prototype's album owner](../../../__capabilities/sharing/prototypes/two-homes/albums.mjs) shows the shape, and its test refuses any other field on a photo.

Sharing asks IAM's existing evaluator for the decision. A guest is a new kind of caller, so a rule must name guests before it can match one. Household roles, defaults and "future permissions" selections never include guests. Guest operations need an owner declaration like any [other operation](../iam/api-contracts.md) and appear in the inventory under their own channel.

Camera, microphone, readings and controls are four separate permissions. The home shows who is watching for as long as they are.

## The guest page

- A separate, installable build. It contains guest views and the protocol client. It has no admin code, private routes or internal clients.
- Only static files are cached. Answers are marked `no-store` and kept in memory.
- An invitation arrives in the address fragment (`#…`), which browsers do not send to servers. The page reads it, removes it from the address, and redeems it.
- Notifications are optional and use the browser maker's push service, so delivery is best effort and that service sees when one was sent. The message says only that something is waiting. Opening it checks access again.

## Hosting and cost

The aim is no compute cost while nobody is connected.

| | Cloudflare Durable Objects | One small container |
| --- | --- | --- |
| Idle | [No duration charge while hibernating](https://developers.cloudflare.com/durable-objects/platform/pricing) | The host's monthly price |
| In use | Requests, plus time while handling them | Included |
| Limits | Daily free limits. Past them, calls fail | The host's |
| Suits | Most homes | A home with a server elsewhere, or that wants no such account |

Neither needs Redis or a timer in the cloud. TURN is the exception to "free": media that cannot go directly is billed by volume. Cloudflare lists [1,000 GB a month free, then $0.05 per GB](https://developers.cloudflare.com/realtime/sfu/pricing). A deployment sets a spending alert, and relay limits bound what a stranger can cost.

## Two journeys

### Grandma opens one album

```mermaid
sequenceDiagram
  participant O as Owner
  participant S as Sharing (station)
  participant R as Relay
  participant G as Grandma's browser
  O->>S: Share "Lake" for 7 days
  S-->>O: Link with a one-time secret in the fragment
  O->>G: Sends the link
  G->>R: join
  G->>S: session.open with proof of the secret
  S-->>G: Session, 7 days, one album
  G->>S: albums.view "Lake"
  S->>S: Session, policy, permitted fields
  S-->>G: Title and photos
  G->>S: albums.view "Birthday"
  S-->>G: forbidden
  O->>S: Stop sharing
  G->>S: albums.view "Lake"
  S-->>G: session_invalid
```

### A coach joins a workout

```mermaid
sequenceDiagram
  participant H as Person working out
  participant F as Fitness (station)
  participant S as Sharing (station)
  participant C as Coach's console
  C->>S: Enrolled earlier, allowed notifications
  H->>F: Start workout, "Invite coach"
  F->>S: Session for this workout: camera, heart rate, RPM
  S-->>C: Push: "A session is waiting"
  C->>S: Open session from the enrolled device
  F-->>H: "Your coach is watching"
  C->>S: Subscribe to heart rate and RPM
  S-->>C: Permitted readings only
  C-->>H: Direct video, or TURN
  H->>F: Finish
  F->>S: End session
  S-->>C: Streams close
  F->>F: Camera stops sending
```

A coach only observes. Watching never changes the number of participants, credit, rewards or rules.

### The same four things, through their owners

| | Carried by | Allowed by | Ends when |
| --- | --- | --- | --- |
| Request: `albums.view` | Connectivity | Sharing finds the session, IAM decides, the album's owner cuts the fields | Answered |
| Stream: `metrics.live` | Connectivity | The same, for each event | Session or connection ends |
| Push | Notifications | The guest's enrolled device. No content inside | Opened, then checked again |
| Camera | Direct or TURN | Sharing gives a 60 s lease, Fitness publishes | Lease not renewed |

## Checks each implementation must have

| Check | Fixture | Expected |
| --- | --- | --- |
| Forbidden imports | `npm run audit:owners`, `npm run audit:layers` | Sharing and Connectivity import no app. The guest build imports no private client |
| Unregistered operation | A session asks for a name nobody registered | `unknown_operation`, nothing runs. Contract check reports a missing declaration |
| Field leak | An album with a file path, and photos with bytes and a location | The answer has only the declared fields, on the album and on each photo |
| Wrong household | A session from station A sent to station B | `session_invalid` |
| Replay | A captured write, sent again, and again with other content | One write, then `replayed` |
| Expiry | Clock moved past the lease, relay unreachable | Streams end and the app is told |
| Offline | Station disconnected | Guest sees "offline", nothing is queued |
| Live media | Lease refused during a call | The device stops sending within 60 s |
| Observer effect | Coach joins and leaves | Session file, credit and participant count unchanged |

The relay part of this table already runs in the [conformance suite](relay-protocol-v1.md#run-the-conformance-suite). Time can be moved with the [test harness](../iam/test-harness.md).

## Changing versions

The guest page, relay and station change at different times. Each states the protocol versions it speaks, and a relay serves two. Deploy the relay, then the station, then the page. An operation gets a new name when its meaning changes, and the old name stays until no page uses it. A page that is too old shows a reload message.

## Order of work

1. **Sharing**: invitations, sessions, grants and the owner's screen, with the album as the first operation.
2. **Connectivity adapters**: the container relay, then Durable Objects, each through the conformance suite.
3. **Guest page**: the album view and its build.
4. **Relationships, devices and push.**
5. **Live media leases**, with a coach or call as the first user.
