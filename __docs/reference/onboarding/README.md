# Onboarding

A station has two separate decisions to remember. Has an owner claimed the household? Has that owner finished or deferred optional setup? The number of installed packs answers neither question.

## First visit

On a fresh install, Home and Admin lead to owner setup. Use a one-time code issued on the station to create one adult administrator. The owner chooses a username, name, birth year, household name, time zone and password. Add other people later under **Admin → Household → Members**.

If a previously configured station asks for a new owner, stop and check its storage. An empty replacement mount can look like a new installation. See the [installation guide](../../runbooks/installation.md).

### Access defaults

A household created by the first-run form starts in [warn mode](../iam/access-mode.md). The station logs decisions the access policy would refuse. Existing sign-in and administrator checks still apply. Review the warnings before considering [enforcement](../../runbooks/identity-access-rollout.md). Starting or repeating the guide leaves the current access mode alone.

## After sign-in

Open **Admin → Household → App setup**.

1. Choose interests where you need content. Connect Plex or another service if you have one. Return to App setup afterward. You can continue with no services.
2. Browse the optional Starter Library. Matching topics are labeled. Nothing is preselected. Review the download size, dependencies and credits, then choose **Install**. You can continue if the catalog is missing or the network is unavailable.
3. Review enabled apps, adjust their settings as needed and choose **Finish and open launcher**. The launcher lives at `/`.

| State | What the owner sees |
| --- | --- |
| Claimed with an unfinished step | Admin opens App setup. The launcher offers **Continue setup** to signed-in admins. |
| **Skip for now** | The launcher opens. Use **Resume guided setup** in App setup when ready. |
| Finished or already configured before the guide existed | Normal navigation. **Start guided setup** reopens the guide without erasing the household. |

The station saves the current step and interests when you continue. Owner creation and confirmed installs persist independently. If a download fails, return to **Admin → Household → Starter Library** and review the selection again. That page also lets you add content later or turn off installed packs.

## Portable content

The signed catalog identifies the item and its assets. A logical key such as `fitness-foundations/1/workout/easy-ride.json` means the same thing on Windows, Linux and macOS. Release preparation, the simulated CDN and the installer share this convention. No OS symlink setup is required. The storage adapter checks local paths before reading bytes. See [portable references](../core/starter-library.md#portable-references).

## Demonstrations

Ordinary onboarding never creates fictional people, installs demo media automatically or generates history. A studio can independently provision a fictional household, install reviewed packs and run a recurring activity simulator.

**Reset demo station** is available only to a signed-in administrator on an explicitly armed disposable deployment. It clears the station's data and media and returns to a fresh owner claim. The control survives because its opt-in belongs to the deployment. For prerequisites, confirmation and recovery, see [reset a disposable demo](../../runbooks/cold-start.md#reset-a-disposable-demo-to-owner-setup).
