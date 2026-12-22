# iOS Dispatch (planned)

An iPhone or iPad host could present owner-selected Dispatch actions through native screens or shortcuts. There is no iOS build or install adapter here. Run `node tools/cli/device.cli.mjs platforms` to check availability.

Follow the [platform template](../README.md). An app owner would contribute device-profiles/ios/&lt;profile&gt;.yml and ios/&lt;module&gt;/ beneath __app_modules/&lt;category&gt;/&lt;app&gt; or the equivalent capability owner. Declare operations and required entitlements with each contribution. The host will need a pinned SDK, generated registration, signed package inspection and a separate provisioning flow. Keep signing identities outside source control.
