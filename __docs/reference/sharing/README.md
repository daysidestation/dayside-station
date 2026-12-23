# Sharing with people outside the household

These documents describe how a household can let someone outside in, for one album, one lesson or one workout, without a VPN, an account or a Dayside service.

**Status.** The relay, the short-name service, and sharing between two synthetic households have working code and tests. No app uses it yet, and nothing here is installed in a running station. The architecture and collaboration documents are designs for that work.

- [Guest architecture](guest-architecture.md): who owns what, what each part may trust, and the checks every implementation must pass.
- [Relay protocol, version 1](relay-protocol-v1.md): the wire format between a private station, its relay and a guest.
- [Host your own relay](hosting.md): choosing a host, the steps, and how to remove it.
- [Two households and a guest](federation.md): a working rehearsal over WireGuard and a relay.
- [Friendly addresses](names.md): the optional short-name service, and how to do without it.
- [Contributions and live sessions](contributions-and-live-sessions.md): what guests can do across apps, and which experience to build first.
- [Tutor sessions on LiveKit](livekit-tutor-prototype.md): a working prototype, its measurements and the decision.

Household access rules are in [Identity and access management](../iam/README.md).
