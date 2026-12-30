# Macros

A macro is a named sequence of streamer actions. Run one with the `run_macro` tool:
*"run my panic macro"*, *"starting soon sequence"*.

## Built-in macros

| Macro | What it does |
| --- | --- |
| `starting-soon` | Switch to `Starting Soon` (or `Intro` / `Pre-stream`) |
| `brb` | Switch to `BRB` (or `Be Right Back` / `Break` / `Intermission`) |
| `back-live` | Return to the previous scene (or `Live` / `Gameplay` / `Main`) |
| `panic` | **Mute mic + switch to `Privacy`/`BRB` scene.** The emergency button. |
| `ending` | Switch to `Ending` scene, stop recording if one is running |

If a scene doesn't exist, the macro says so and tells you how to fix it
(usually: `install_scene_pack`). Steps that fail are reported, and the macro
keeps going — a panic button must never half-fail silently.

## Custom macros (no code)

Create a JSON file and point `STREAMPILOT_MACROS` at it in your MCP client config:

```json
{
  "macros": {
    "raid-incoming": {
      "description": "Welcome raiders: title card, unmute, just chatting",
      "steps": [
        { "action": "set_text", "input": "Title Text", "text": "WELCOME RAIDERS!" },
        { "action": "unmute" },
        { "action": "switch_scene", "scene": "Just Chatting" },
        { "action": "wait", "seconds": 2 },
        { "action": "clip" }
      ]
    }
  }
}
```

Custom macros can override a built-in by using the same name.
An example file lives at [`examples/macros.json`](../examples/macros.json).

## Step reference

| Action | Fields | Notes |
| --- | --- | --- |
| `switch_scene` | `scene` | Exact scene name |
| `switch_scene_any` | `scenes` (array) | First existing scene wins |
| `back_to_previous` | `fallbackScenes` (array, optional) | Previous scene, else first existing fallback |
| `mute` / `unmute` | `input` (optional) | Defaults to your mic |
| `wait` | `ms` or `seconds` | Max 30s |
| `set_text` | `input`, `text` | Update a text source |
| `start_recording` | — | |
| `stop_recording` | — | Reports the saved path |
| `stop_recording_if_active` | — | No-op when not recording |
| `show_source` / `hide_source` | `source`, `scene` (optional) | Defaults to current scene |
| `clip` | — | Save the replay buffer |

Invalid macro files are reported on stderr at startup and StreamPilot falls
back to built-ins only — your assistant keeps working either way.
