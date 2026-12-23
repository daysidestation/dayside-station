# Friendly addresses

A guest link can read `https://smith.daysidestation.app/coach`. A small service looks up the name and redirects the browser to the address the household owns. It is optional: a provider's address or your own domain works the same way without it.

**Status.** The [service](../../../__capabilities/connectivity/services/names/NameService.mjs), its [Cloudflare entry](../../../__capabilities/connectivity/services/names/worker.mjs) and its tests are written. It is not deployed, and no DNS record points to it.

```sh
npm run test:file -- __capabilities/connectivity/services/names/names.test.mjs
```

The browser test takes a desktop and a phone profile through two separate households. It checks that the secret arrives, that the service never sees it, and that no later traffic passes through.

## What it stores

A name, the station's public key, the address, dates and a state. It has no household name, person, IP address or link. Caller addresses are counted for up to two hours to limit changes.

## What it answers

| Request | Answer |
| --- | --- |
| `GET` a known name with a plain path of up to three parts | `302` to the stored address with the same path, never cached |
| Any query, encoded character, other method or longer path | "This link is not available" |
| An unknown, expired, suspended or abandoned name | The same words |
| `POST` to `names.<domain>` | Registration, below |

The address always comes from the store. A request cannot supply one. API calls, WebSockets, media and sign-in go straight to the household's own address.

## Registering a name

1. The station asks for a challenge. It is good for five minutes and one use.
2. It publishes `/.well-known/dayside-name.json` at the address, with the name and its public key. The service reads it over HTTPS and does not follow redirects.
3. It signs the claim with the [installation key](relay-protocol-v1.md#keys-and-signatures).

| Action | Also needs |
| --- | --- |
| `register`, `move` | The proof file at the new address |
| `renew`, every 90 days | The proof file at the current address |
| `rotate` | A signature from the new key too. Then publish the new key |
| `release` | Nothing more |

Names have 3 to 32 letters, digits and single hyphens. Double hyphens are refused, which rules out encoded international look-alikes. Common and administrative words are reserved.

## Keeping old links safe

- A released or expired name is **held for a year**. Only its last key can take it back. Invitations expire long before that, so an old link cannot reach a new owner.
- Each name is checked daily by a scheduled trigger. If its address stops proving itself for a week, guests are no longer sent there. This covers a cloud project that was deleted and taken by someone else.
- The operator can suspend a name. Links stop at once, and the owner cannot register around it.

**What it cannot protect.** The browser carries the part after `#` to the new address. Whoever controls that address can read it. That includes anyone who takes over the household's cloud account, and whoever runs this service if they changed a stored address. For a sensitive invitation, send the direct address.

**Lost key.** There is no recovery by email or support, because that would be a way to take a name. Stop renewing, wait out the hold, or choose another name.

## Moving to another provider

The guest page, its offline copy and its notifications belong to the household's own address. A move to a new address means a guest has to install the page and allow notifications again. Tell guests first, and keep the old address running for a while. Your own domain avoids this.

## Your own domain

Point a name such as `guest.example.net` at your guest page with your provider's custom-domain setting, and use that in links. Nothing needs to be registered here.

## Running the service

The names live under one wildcard record and one certificate. Deploy to a staging domain with [`wrangler.toml`](../../../__capabilities/connectivity/services/names/wrangler.toml), and run a registration and a phone visit there before changing production DNS.

| | |
| --- | --- |
| Cost | A redirect uses one Worker request and one Durable Object request. Cloudflare's [free plan has daily limits](https://developers.cloudflare.com/durable-objects/platform/pricing); past them, redirects fail and direct addresses still work |
| Abuse | 20 registration calls an hour for each caller, plus Cloudflare's own rules in front |
| Roll back | Remove the route. Every link then needs its direct address |
| Outage | Links by name fail. Direct addresses, open pages and the home are unaffected |

**Neighbors under one domain.** The service only redirects, so no household's page runs under the shared domain. If pages are ever hosted there, one household's page could set cookies for all of them. Put the domain on the [Public Suffix List](https://publicsuffix.org/) before that.
