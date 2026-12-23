# Host your own relay

A relay lets guests and other households reach your station without opening a port at home. You run it in your own account. A guest page can sit on any static host.

**Status.** Two versions exist, one container and Cloudflare. Both pass the [same suite](relay-protocol-v1.md#run-the-conformance-suite). Cloudflare's was run in Cloudflare's own runtime on a test machine. **Neither has been deployed to a cloud account yet**, so the steps below have not been timed. A station has no screen for pairing yet.

## Choose a host

| Host | Relay | Cost while idle | Limits |
| --- | --- | --- | --- |
| **Cloudflare Workers** | Ready: [`cloudflare/`](../../../__capabilities/connectivity/services/relay/cloudflare/) | Free plan. It sleeps between messages | [100,000 requests a day; 20 incoming messages count as one](https://developers.cloudflare.com/durable-objects/platform/pricing/). Past a free limit, it stops until the next day |
| **Your own server or one at home** | Ready: [`container/`](../../../__capabilities/connectivity/services/relay/container/) | Yours. The process used 20 MB | You provide HTTPS and a public name |
| **Render** | The same container, untested | [About $7 a month](https://render.com/hosting/docker) always on | [Free services sleep after 15 minutes without traffic](https://render.com/changelog/free-web-services-now-remain-active-while-receiving-websocket-messages). The station's four-minute heartbeat should prevent that. Add a disk, or pair again after each deploy |
| **Google Cloud Run** | The same container, untested | An open connection [keeps the instance billed](https://docs.cloud.google.com/run/docs/triggering/websockets), and a station is always connected | Connections end after 60 minutes at most. Allow one instance only, and add storage |
| **Azure Container Apps** | The same container, untested | Billed while connected, after a [monthly free amount](https://learn.microsoft.com/en-us/azure/container-apps/billing) | [Idle limit of 4 minutes](https://learn.microsoft.com/en-us/azure/container-apps/ingress-environment-configuration) by default, the same as the heartbeat. Raise it, or shorten the heartbeat |
| **AWS API Gateway and Lambda** | Not written | Billed by message and connection minute | [32 KB frames, 10 minutes idle, 2 hours in total](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-execution-service-websocket-limits-table.html). The suite's simulated gateway has short connections and many workers |
| **Vercel** | Not written | Billed while connected | [A connection ends at the function's time limit](https://vercel.com/docs/functions/websockets), and it needs an outside store |
| **Netlify Functions** | Cannot hold a relay | | [Functions and Edge Functions have no WebSockets](https://docs.netlify.com/build/server/). It suits the guest page. Its separate Server product may work and is untested |

**Start with Cloudflare** if you have no server. Prices and limits were read on December 23, 2026.

A relay carries messages. It does not carry video, forward web requests or give anyone a tunnel. For media see [TURN](guest-architecture.md#hosting-and-cost) and the [LiveKit prototype](livekit-tutor-prototype.md).

## Cloudflare

Sign in once. Try it first: this deploys a relay, sends a message through it, removes it, checks that it is gone, and prints how long each part took.

```sh
npx wrangler login
node __capabilities/connectivity/services/relay/cloudflare/relay.mjs trial
```

The trial has its own name, so it does not touch a relay you already use. To keep one:

```sh
node __capabilities/connectivity/services/relay/cloudflare/relay.mjs up ~/relay-token https://guest.example.net
```

It makes the token file if there is none, and prints the relay's address. Run it again to update. The account needs a free `workers.dev` name, which Cloudflare asks for the first time.

## One container

Make a setup token. It stays with you, and the host gets only its digest.

```sh
node __capabilities/connectivity/services/relay/newSetupToken.mjs ~/relay-token
```

Keep the line it prints. The relay makes its own key on first start, so there is no private key to copy.

```sh
cd __capabilities/connectivity
docker build -f services/relay/container/Dockerfile -t dayside-relay .
docker run -d --name dayside-relay --restart unless-stopped -v dayside-relay:/data -p 127.0.0.1:8080:8080 \
  -e RELAY_NAME=relay.example.net -e SETUP_DIGEST=THE_DIGEST -e GUEST_ORIGIN=https://guest.example.net dayside-relay
```

Put your HTTPS proxy in front, and let it pass WebSockets.

## Check, pair and look after it

| To | Do |
| --- | --- |
| Check it runs | Open `https://YOUR_RELAY/healthz`. It answers 200 |
| Get a pairing code | `curl -X POST -H "Authorization: Bearer $(cat ~/relay-token)" https://YOUR_RELAY/pairing`. It works once, for ten minutes. The answer also has the relay's key, which the station checks on every connection |
| Change the setup token | Give the relay a new digest. On Cloudflare, run `up` with a new file. Paired stations are unaffected |
| Change the station's key | The station does it over the connection, without a gap |
| Disconnect | Unpair from the station. The relay forgets it |
| Go back a version | Deploy the earlier one. The key and pairing stay |
| Remove everything | Unpair first. Then `relay.mjs down`, or `docker rm -f dayside-relay && docker volume rm dayside-relay`. Afterwards check that `/healthz` no longer answers |

Removing the relay ends access through it at once. It does not remove grants. Take those back at the station.

**What the host can see:** addresses, times, and what is requested and answered. It cannot see invitation secrets, or change or invent a request. [Full list](relay-protocol-v1.md#what-a-dishonest-relay-could-do).

## Add another host

1. Supply a store with an atomic `update`, `send` and `drop` to [`createRelayCore`](../../../__capabilities/connectivity/services/relay/RelayCore.mjs). [`hosting.mjs`](../../../__capabilities/connectivity/services/relay/hosting.mjs) has the key, pairing and admission.
2. Add it to the suite and pass every case. Work through the [checklist](relay-protocol-v1.md#checklist-for-a-new-relay-adapter).

Nothing in Sharing, IAM, an app or the guest page changes. That held when Cloudflare was added.
