# 🎙️ StreamPilot

**Your AI copilot for OBS Studio — say it, stream it.**

![StreamPilot banner](assets/banner.svg)

StreamPilot is an [MCP](https://modelcontextprotocol.io) server that lets your AI assistant
(Claude, Cursor, VS Code, …) run your OBS stream like a co-host: switch scenes, hit the panic
button, clip that moment, check stream health, install whole scene layouts — in plain language.

> *"Run my starting soon sequence."*
> *"Panic button!"* (mic muted + privacy scene, instantly)
> *"Clip that!"*
> *"How's my stream health? Am I dropping frames?"*
> *"Set the title card to 'Road to Diamond — day 12' and switch to Gameplay."*

## Why workflow-first?

Raw OBS MCP servers dump 100+ protocol tools on your assistant and hope it figures out
streaming. StreamPilot ships **20 streamer workflows** instead:

- 🎬 **Macros** — one command runs a whole sequence (`starting-soon`, `brb`, `back-live`,
  `panic`, `ending`), and you can add your own in JSON, no code.
- 📦 **Scene packs** — install a full layout (Gaming, Just Chatting, Podcast) with one call.
  Community packs are just JSON files — that's the contribution surface.
- 🛡️ **Safety built in** — `go_live` / `end_stream` refuse to run without explicit confirmation.
  The panic macro mutes first, asks questions later.
- 🩺 **Health checks** — dropped frames, CPU, FPS, live/recording state in one readable report.
- 💬 **Friendly errors** — OBS closed? Wrong password? Missing scene? You get a human sentence
  telling you what to fix, not a stack trace.

## Quick start

Requires **Node.js 20+** and **OBS Studio 28+** (obs-websocket is built in).

1. In OBS: **Tools → WebSocket Server Settings** → check **Enable WebSocket server**.
   Note the port (default `4455`) and password if you set one.
2. Clone it and install:

```bash
git clone https://github.com/whoszyx/stream-pilot.git
cd stream-pilot
npm install
```

3. Add StreamPilot to your MCP client, pointing at the cloned folder
   (replace `/absolute/path/to/stream-pilot` with your real path —
   on Windows use forward slashes, e.g. `C:/stream-pilot`):

**Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "stream-pilot": {
      "command": "node",
      "args": ["/absolute/path/to/stream-pilot/bin/stream-pilot.js"],
      "env": {
        "OBS_WEBSOCKET_URL": "ws://localhost:4455",
        "OBS_WEBSOCKET_PASSWORD": "your-obs-websocket-password"
      }
    }
  }
}
```

**Cursor** (`.cursor/mcp.json`) / **VS Code** (`.vscode/mcp.json`, key is `servers`):

```json
{
  "mcpServers": {
    "stream-pilot": {
      "command": "node",
      "args": ["/absolute/path/to/stream-pilot/bin/stream-pilot.js"],
      "env": { "OBS_WEBSOCKET_PASSWORD": "your-obs-websocket-password" }
    }
  }
}
```

Then ask your assistant: *"Check my stream health"* or *"Install the gaming scene pack"*.

### Configuration

| Env var | Default | What it does |
| --- | --- | --- |
| `OBS_WEBSOCKET_URL` | `ws://localhost:4455` | obs-websocket address |
| `OBS_WEBSOCKET_PASSWORD` | _(empty)_ | obs-websocket password, if you set one in OBS |
| `STREAMPILOT_MACROS` | _(unset)_ | Path to a JSON file with your custom macros ([docs](docs/macros.md)) |

## Tools

| Tool | What it does |
| --- | --- |
| `stream_health` | Connection, OBS version, scene, live/recording state, dropped frames, CPU, FPS |
| `list_scenes` / `switch_scene` | See and switch scenes (friendly error lists what exists) |
| `go_live` / `end_stream` | Start/stop the stream — **requires `confirm: true`** |
| `start_recording` / `stop_recording` | Record; stop reports the saved file path |
| `clip_that` | Save the replay buffer as a clip |
| `list_audio_inputs` | Find mic/desktop audio inputs and mute states |
| `mute_mic` / `unmute_mic` / `set_mic_volume` | Mic control (auto-detects your mic, percent or dB) |
| `show_source` / `hide_source` | Toggle a source in a scene (webcam, overlay, …) |
| `set_text` | Update a text source: title cards, lower thirds, timers |
| `screenshot` | See what viewers see — returns the scene as an image |
| `list_macros` / `run_macro` | Run built-in or custom macros, step-by-step report |
| `list_scene_packs` / `install_scene_pack` | Install scene layout templates into OBS |

## Macros

Built in: `starting-soon`, `brb`, `back-live`, `panic` (mute + privacy scene), `ending`.
They find your scenes by common names and degrade gracefully if a scene doesn't exist —
install a scene pack and they just work.

Add your own without code — point `STREAMPILOT_MACROS` at a JSON file:

```json
{
  "macros": {
    "hype": {
      "description": "Title card + unmute + gameplay",
      "steps": [
        { "action": "set_text", "input": "Title Text", "text": "HYPE TRAIN" },
        { "action": "unmute" },
        { "action": "switch_scene", "scene": "Gameplay" }
      ]
    }
  }
}
```

Full step reference: [docs/macros.md](docs/macros.md).

## Scene packs

`install_scene_pack` creates scenes and sources from a JSON template — existing scenes are
never overwritten. Ships with **gaming**, **just-chatting**, and **podcast**.

Want your layout in the repo? A pack is one JSON file in `packs/` — see
[docs/scene-packs.md](docs/scene-packs.md) and send a PR. This is the easiest way to contribute.

## How it works

```
AI assistant (MCP client) ──stdio──▶ StreamPilot ──obs-websocket v5──▶ OBS Studio
                                     workflows, macros, scene packs
```

StreamPilot speaks MCP over stdio and obs-websocket v5 (built into OBS 28+) over a local
WebSocket, including the SHA-256 challenge password auth. It reconnects automatically if OBS
was closed when a tool is called.

## Tests

```bash
npm test
```

The suite runs a mock OBS (full obs-websocket v5 handshake with password auth) and drives the
real MCP server over stdio: health checks, scene switches, the panic macro, go-live safety,
clips, custom macros, and scene pack installs.

## Roadmap

- [ ] Twitch / YouTube chat triggers ("chat says !clip → clip that")
- [ ] Alerts overlay control (follows, subs, raids → scene/source reactions)
- [ ] Auto-highlight clips (audio-spike detection on the replay buffer)
- [ ] Live captions / translation overlay as a text source
- [ ] Stream Deck bridge (physical buttons for macros)
- [ ] Macro + scene pack marketplace (community registry)
- [ ] Per-game profiles (auto scene pack + macros per game)

## Contributing

Macros, scene packs, and tools are all welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
Good first contributions: a new scene pack, a new built-in macro, or docs fixes.

## License

[MIT](LICENSE) © zyx
