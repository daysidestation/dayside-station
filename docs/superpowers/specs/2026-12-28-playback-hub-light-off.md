# Light-off ends playback

“Turning off the lights should be a full stop. There's should not resume on its own after reconnecting.”

For a public speaker powered by a configured Home Assistant switch, ending power ends the current play. Stop the player, cancel pending work and clear the saved request and its repeat mode. A Bluetooth connection, a return of power, a retry or a daemon restart cannot authorize playback. A fresh play request can. The rule applies to every queue, including Sesame Street.

Preserve ordinary Bluetooth recovery when power continuity can be verified. Give silence priority when continuity is uncertain. Leave personal headbands and speakers without a configured switch alone.

Verify against simulated switch and Bluetooth transitions without changing household devices. Report any gap between physical switch changes and what Home Assistant can observe.
