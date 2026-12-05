# fly-forever

TeraToolbox mod: infinite flight energy, mid-air auto-remount, auto-mount on the ground, flight speed boost and no fall damage.
Based on PsykoDev's fly-forever.

## Commands

| Command | What it does |
|---|---|
| `/8 ff` | Turn the mod on / off |
| `/8 ff set` | Save your flying mount (run it, then mount up) |
| `/8 ff auto` | Turn auto-mount on / off |
| `/8 ff delay N` | Steps to walk after dismounting or combat before auto-mount |
| `/8 ff speed N` | Flight speed multiplier, 1 to 50 (1 = default) |
| `/8 ff status` | Show the current settings |

## Notes

- No fall damage hides the client's real falls in every zone, whether `ff` is on or off. It and the auto-mount check read movement before other movement mods (order -20), so their rewritten movement (e.g. speedster's type 2) is neither blocked nor missed.
- Settings are saved per character in `config.json`.
