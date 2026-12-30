# Scene packs

A scene pack is a JSON template that `install_scene_pack` turns into real OBS
scenes and sources. Existing scenes/sources are **kept, never overwritten** —
installing a pack twice is safe.

This is the main way to contribute to StreamPilot: **one JSON file, no code.**

## Format

Create `packs/<name>.json`:

```json
{
  "name": "speedrun",
  "title": "Speedrun",
  "description": "Timer-focused layout for speedrunners.",
  "author": "your-github-username",
  "version": "1.0.0",
  "scenes": [
    {
      "name": "Starting Soon",
      "sources": [
        { "name": "Starting Soon Background", "type": "color", "color": "#0a0a12" },
        { "name": "Starting Soon Title", "type": "text", "text": "STARTING SOON" }
      ]
    },
    {
      "name": "Run",
      "sources": [
        { "name": "PB Text", "type": "text", "text": "PB: --:--" },
        { "name": "Attempts Text", "type": "text", "text": "Attempt #1" }
      ]
    },
    {
      "name": "BRB",
      "sources": [
        { "name": "BRB Title", "type": "text", "text": "BE RIGHT BACK" }
      ]
    },
    {
      "name": "Ending",
      "sources": [
        { "name": "Ending Title", "type": "text", "text": "GG — THANKS FOR WATCHING" }
      ]
    }
  ]
}
```

## Source types

| Type | Required fields | Optional fields |
| --- | --- | --- |
| `text` | `name`, `text` | `settings` (raw OBS text settings, merged in) |
| `color` | `name` | `color` (`#rrggbb`, default dark), `width`, `height` |
| `browser` | `name`, `url` | `width`, `height`, `settings` |
| `image` | `name`, `file` (path on the streamer's PC) | `settings` |

Notes:

- Text sources use the platform's OBS text kind automatically
  (`text_gdiplus_v2` on Windows, `text_ft2_source_v2` on macOS/Linux).
- Source names must be unique across the whole OBS profile (that's an OBS rule),
  so prefix them with the scene or pack name when in doubt.
- Position/size styling is done by the streamer in OBS after install — packs
  create the structure and the words, not pixel-perfect layouts. Yet. (PRs welcome.)

## Make macros work out of the box

Name scenes so the built-in macros find them:

- `Starting Soon`, `BRB`, `Ending` — used by `starting-soon`, `brb`, `panic`, `ending`
- `Gameplay`, `Live`, `Main`, or `Just Chatting` — used by `back-live`

## Validate

```bash
npm test   # every pack in packs/ is schema-validated by the test suite
```
