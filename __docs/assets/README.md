# Third-party assets

The third-party assets in the installation manifest are installed into the media volume (`<media>/vendor`) by `npm run install:assets`, which downloads and checksum-verifies each entry listed in [the asset manifest](assets.manifest.yml) (items marked `local` are owner-provided and only checked).

Credits for artwork shipped in the repository are kept with the [integration logos](integrations/SOURCES.md) and [branding](branding/). Dayside Station is distributed under the [MIT license](../../LICENSE).

The pre-release verification and replacement list for UI icons, sounds, ArtMode
and demo content is in the [asset rights review](RIGHTS-REVIEW.md).
Current notices for assets with recorded license evidence are in
[third-party asset notices](THIRD-PARTY-NOTICES.md).
