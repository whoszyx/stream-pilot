# Contributing to StreamPilot

Thanks for helping streamers fly hands-free. 🎙️

## Ways to contribute (easiest first)

1. **A scene pack** — one JSON file in `packs/`. No code. See [docs/scene-packs.md](docs/scene-packs.md).
2. **A macro** — add a built-in macro in `src/macros.js`, or share a custom-macro JSON in an issue.
   See [docs/macros.md](docs/macros.md).
3. **A tool** — a new streamer workflow in `src/tools.js`. Workflow-first: one tool should do
   something a streamer would *say*, not expose a raw obs-websocket request.
4. **Docs, translations, bug reports** — always welcome.

## Ground rules

- **Safety first.** Anything public or destructive (going live, ending a stream, deleting
  sources) must require explicit confirmation, like `go_live` does.
- **Friendly errors.** If OBS is closed, a scene is missing, or a password is wrong, the tool
  must return a human sentence that says how to fix it. Never crash the server.
- **No native dependencies.** StreamPilot must `npm install` cleanly on a stock Windows PC
  with no C++ toolchain.
- **Tests pass.** Run `npm test` before opening a PR. New tools/macros should come with a test
  against the mock OBS in `test/mock-obs.js` (add the obs-websocket request there if needed).

## Dev setup

```bash
git clone https://github.com/whoszyx/stream-pilot.git
cd stream-pilot
npm install
npm test
```

To try it against real OBS: enable Tools → WebSocket Server Settings in OBS, then point your
MCP client at `node bin/stream-pilot.js` (see README) with `OBS_WEBSOCKET_PASSWORD` set.

## Scene pack checklist

- [ ] File in `packs/<name>.json`, `name` is kebab-case and matches the filename
- [ ] `title`, `description`, `author`, `version` filled in
- [ ] Scenes cover the macro names where sensible (`Starting Soon`, `BRB`, `Ending`, …)
      so built-in macros work out of the box
- [ ] Text sources have sensible placeholder text a streamer can edit with `set_text`
- [ ] `npm test` passes (packs are validated automatically)

## Macro checklist

- [ ] Name is kebab-case and sayable ("starting-soon", not "ss2")
- [ ] Degrades gracefully when scenes/inputs don't exist (report ⚠, don't throw mid-sequence)
- [ ] Description explains what a streamer gets, in one line
