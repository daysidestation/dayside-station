# Two households and a guest

Two households can share one calendar, or one household can show a guest one album. A grant belongs to a public key, so changing how messages travel does not change who may see what.

**Status.** This works between separate synthetic households. No running station has it, and there is no screen to manage it.

| Part | Where |
| --- | --- |
| Invitations, sessions, peers and their grants | [`Sharing`](../../../__capabilities/sharing/server/application/Sharing.mjs) |
| One station on several relays | [`Transports`](../../../__capabilities/connectivity/server/application/Transports.mjs) |
| The guest's album page | [`guest/`](../../../__capabilities/sharing/guest/) |
| The rehearsals | [`two-homes/`](../../../__capabilities/sharing/prototypes/two-homes/) |

## Two routes

- **A relay you host.** Both homes connect outward. [Hosting](hosting.md).
- **WireGuard.** One home runs the same relay on its WireGuard address and the other connects to it. That home needs one UDP port forwarded. Nothing leaves the two homes.

A station can use both at once. The rehearsal granted a calendar over WireGuard, moved to a relay, and the saved grants were identical.

**Limit the tunnel.** Give each home one address in `AllowedIPs`, not its network. On the home that runs the relay, allow the relay's port on `wg0` and drop the rest:

```sh
iptables -A INPUT -i wg0 -p tcp --dport 8080 -j ACCEPT
iptables -A INPUT -i wg0 -m state --state ESTABLISHED -j ACCEPT
iptables -A INPUT -i wg0 -j DROP
iptables -A FORWARD -i wg0 -j DROP
```

## Run it

```sh
npm run test:file -- __capabilities/sharing
```

This starts households and a relay as separate processes, and a browser. Expected: 3 tests pass. With `MINIFLARE` set to a folder that has `miniflare` and `esbuild` installed, the same journeys also run on Cloudflare's runtime, and 5 pass.

The WireGuard rehearsal needs Linux and Docker. The **Household sharing prototype** workflow in GitHub Actions runs it, or use `node __capabilities/sharing/prototypes/two-homes/wireGuard.mjs`.

## What was shown

| Question | Result |
| --- | --- |
| Separate authority | Each household is its own process, with its own folder, keys and grants |
| Only what was granted | Elm saw titles and times from Oak's family calendar. Notes, the medical calendar and albums were refused, and a web address is not something it can ask for |
| Nothing else on the network | Over WireGuard, Oak's file server, its other ports and its home network stayed unreachable, even after Elm added routes to them |
| Grandma | One album in an ordinary browser. The secret leaves the address bar first, and never reached the page's host or the logs. Reloading works |
| Bad links | Used, changed, out-of-date and another album: all say "This link is no longer active." |
| Taking back | Ends an open guest session or a peer on every route, and lasts through a restart |
| Relay down | The other home sees "offline". Home use continues. When the relay returned, nobody paired again |
| Two hosts | The same journeys passed on the container and on Cloudflare's runtime, with no change to Sharing or the page |

A session tied to one live event, with video and two-way control, is in the [tutor prototype](livekit-tutor-prototype.md). It uses the same relay.

## Before real use

1. Compose Sharing into the station, with IAM's evaluator behind `access.decide` and its audit store behind `audit`.
2. Let each app declare its guest operations like any [other operation](../../runbooks/api-contract-playbook.md).
3. Give owners a screen to invite, see and take back.
4. Send larger photos by a separate path. Pictures here fit in a message of 24 KiB.
5. Tell peers when a station's own key changes. Today they have to be given the new one.
6. Deploy to a real account, and record the time, cost and removal.
