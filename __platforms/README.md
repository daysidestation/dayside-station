# Device platforms

For the design, a worked example, file formats and checks, read [Device platforms](../__docs/reference/core/device-platforms.md). This page covers inspecting a selection and adding a platform.

A platform owns its SDK, host, generated registration, packaging and deployment mechanics. Dispatch is a role for presenting selected owner contributions. Station authorizes each operation. Device identity, software selection and hardware bindings stay in the installation inventory.

## Inspect a selection

Run from the repository root. In the examples, DEVICES is a directory of existing device YAML records.

```sh
node tools/cli/device.cli.mjs platforms
node tools/cli/device.cli.mjs profiles --platform macos
node tools/cli/device.cli.mjs inspect desk --devices "$DEVICES"
node tools/cli/device.cli.mjs inspect desk --devices "$DEVICES" --json
node tools/cli/device.cli.mjs validate desk --devices "$DEVICES"
```

Use --bundles DIR for private bundle YAML, --android DIR or --macos DIR for legacy records, --scales FILE for a board registry and --adapters FILE for stock thermal printers. Resolve ambiguous IDs with --source devices, android, macos, scales or thermal_printers. A stock printer supports inspection only.

The [adapter registry](../tools/device/registry.mjs) drives the platform list. Supported means profile discovery and resolution are available. Check the native field for adapter availability and read the separate platform and native results of validate. Static success alone provides no release evidence.

When a native adapter is available, build ID --out DIR writes a fresh generation under a private output directory outside Git. Keep the returned digest. The target's current.json points to the latest verified artifact. Older generations remain available for recovery. No build deploys. Explicit install ID or flash ID for boards requires the same inventory flags, --out DIR, --digest HEX and a trusted host that verifies hardware, signing and provisioning. The standalone entry point has no provisioning authority. Use logs ID only on an authorized host.

A build may already be paired with a station, and belong to a person. The rules are the same on every platform: [Prepared builds](../__docs/reference/core/prepared-builds.md).

## Template for a future Dispatch platform

1. Choose a platform ID and document the surface, SDK, permissions and recovery path in __platforms/&lt;id&gt;/README.md. A watchOS complication could expose a glance and action. A Safari extension could offer a toolbar action. These are examples of possible surfaces.
2. Add a planned record in the adapter registry. Keep validation, builds and deployment disabled while planned.
3. Define the native entry convention in discovery. An owner is either __app_modules/&lt;category&gt;/&lt;app&gt; or __capabilities/&lt;capability&gt;. Place a schema 1 profile under the owner's device-profiles/&lt;id&gt;/&lt;profile&gt;.yml and its implementation under &lt;id&gt;/&lt;module&gt;/ in that same owner. Declare surfaces, operations, dependencies and constraints there. Select profiles in existing device records.
4. Pin the SDK and implement the adapter in tools/device/adapters. Generate from the resolved modules. Inspect the packaged target and module IDs, enforce resource and permission limits and verify removal on a reduced build. Keep credentials in host composition.
5. Register the adapter and providers in the same record when supported. Follow [Prepared builds](../__docs/reference/core/prepared-builds.md) for pairing. Prove fresh provisioning, hardware bindings, authorization and recovery separately before rollout.
