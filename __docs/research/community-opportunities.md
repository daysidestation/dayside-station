# Communities already building parts of Dayside Station

[Research](README.md) · [Related products](related-products.md) · [Demonstration ideas](../reference/uses/leveling-up.md)

Reviewed 20 December 2026. These are leads for learning from people who have already tried something similar. No outreach or endorsement is implied.

## 1. Immich and Plex users assembling family presentations

**Strongest direct match.** In January 2021 a [Plex feature request](https://forums.plex.tv/t/fade-music-from-playlist-in-and-out-during-photo-slideshow/679211) asked for a music playlist that would fade out for home videos and return for photos. That thread was archived in July 2021. In October 2026 an [Immich user](https://github.com/immich-app/immich/discussions/32579) wanted music from a self-hosted server for family trip slideshows. A maintainer replied that an external integration was a good fit.

The second request names Navidrome/Subsonic. Demonstrate the soundtrack source actually tested with Dayside Station. The overlap is the desired experience, and support for those particular services requires separate verification.

**Working title** — *How I got to watch the birthday slideshow instead of running the sound.*

**What to share** — A short continuous shot of the [birthday presentation](../reference/uses/celebrations.md). Launch from the phone, set it down and leave the sound live through a photograph, a spoken clip and the next photograph. Include a small example query with fictitious identifiers, actual hardware and setup steps. Show which choices the host made once and what the player handles on every transition.

**Where to contribute** — [Awesome Immich](https://awesome.immich.app/) lists community projects and guides. Its [announcement](https://immich.app/blog/immich-awesome) explains the submission process. Consider a guide once the example is reproducible. The archived Plex request is research evidence. For a new technical discussion, follow the [Plex forum rules on advertising](https://forums.plex.tv/guidelines) and disclose the connection to Dayside Station.

**What to learn** — “What did you have to keep doing during the last slideshow you put on for somebody?” Listen for audio mixing, curation, starting the TV and reluctance to install another service. Each answer suggests a different first demonstration.

## 2. Home Assistant builders making the house usable by children

[Owlbox](https://community.home-assistant.io/t/owlbox-a-simpler-ha-native-rfid-jukebox/929553) documents a parent's effort to simplify a child's music player. The project already handles RFID mapping and playback. [Home Assistant's tag guide](https://www.home-assistant.io/integrations/tag/) also includes a jukebox example. Start beyond the first successful tap.

**What to share** — A diagram and one continuous demonstration of [two-card reading](../reference/uses/learning.md). The child taps a learner card, then a book before the television has finished waking. Show the story starting and the completed read appearing under the right learner. Explain how a book tap survives the delay. Use a fictitious pupil and short test story.

**Where to contribute** — A self-contained build write-up in the Home Assistant community's [Share your Projects category](https://community.home-assistant.io/c/projects/9), following its [guidelines](https://community.home-assistant.io/guidelines). Credit prior builds and include enough detail to help someone adapting their own reader.

**What to learn** — “What happens when siblings share a reader, or the second card arrives before the screen is ready?”

## 3. People programming their own television and radio

An [ErsatzTV discussion](https://www.reddit.com/r/ErsatzTV/comments/1xjtrq3/fillers_and_bumpers/) shows builders choosing material to give channels a distinctive sound and rhythm. [PreShow Experience users](https://preshowexperience.com/forums/topic/368-how-do-you-use-actions/) also discuss triggering room lighting during a presentation.

**What to share** — A small running order with original or cleared recordings. Show the same [station opener](../reference/uses/music-and-radio.md) surviving two different shuffles. Then show how checked cuts in a [Christmas concert](../reference/uses/television-and-programming.md) can supply a songs program and a stories program. Include the time spent marking boundaries so people can judge the trade-off.

**What to learn** — “Which part of your programming do you rebuild every season?” Distinguish a need for an always-on channel from a show that starts when the family sits down.

## More conversations worth testing

| Community evidence | What they already achieved | Useful contribution | Question to test |
| --- | --- | --- | --- |
| [Arduino exercise-bike build](https://www.reddit.com/r/arduino/comments/bypzxn) | A rider tied Netflix viewing to cycling speed. | Show [two participants with individual targets](../reference/uses/fitness.md), the warning period and the saved explanation of a pause. Include how the system treats sensor interruptions. | What should happen when one rider rests or a monitor disconnects? |
| [Home Assistant and Overwolf](https://community.home-assistant.io/t/overwolf-game-event-integration/528083) | Builders already trigger room effects from game events. | Show [one emulator state controlling a room](../reference/uses/gaming.md), including how lighting is restored on exit. Describe the event and the household effect separately. | Which game events are hard to obtain or reset reliably? |
| [MyChores](https://community.home-assistant.io/t/app-introducing-mychores/1038396) | A household ties Wi-Fi access to completed chores. | Trace a [completed school activity](../reference/uses/learning.md) through the [earnings preview and payout](../reference/uses/personal-routines.md) to a [prepaid arcade session](../reference/uses/gaming.md). Show the separate purchase decision. | Which accomplishments still require a parent to enter the same information twice? |

## Test an opportunity before broadening the pitch

1. Reproduce the experience on a clean setup with sample data. List required devices, accounts, manual work and any custom code. Check [configuration and evidence](../reference/uses/coverage.md) before recording.
2. Give the community something useful on its own, such as a diagram, tested recipe or explanation of an edge case. Check the current venue rules, disclose authorship and avoid promotional replies to old support threads.
3. Record what people tried, which existing tool they prefer, where they got stuck and whether they ran the experience a second time. Separate interest in a demo from willingness to install and maintain it.
4. If people only want one small integration, document that finding. A request for a slideshow soundtrack is weak evidence for demand for an entire household platform.
