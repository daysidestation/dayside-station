# Garmin Dispatch (planned)

A Connect IQ host could present selected owner actions on a watch. The existing [Forerunner 245 Music remote experiment](../../__capabilities/screen-host/integrations/garmin-remote/README.md) sends directional input to a screen. It remains an independent spike with its own configuration and sideload instructions. This planned platform cannot build or deploy it.

Follow the [platform template](../README.md). Put future contributions in device-profiles/garmin/&lt;profile&gt;.yml and garmin/&lt;module&gt;/ beneath the owning app or capability. Declare supported watch models, available controls and required operations. The host must check SDK compatibility, permissions and memory limits and verify the packaged selection. Pairing and endpoint configuration belong in separate provisioning.
