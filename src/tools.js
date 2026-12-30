// StreamPilot MCP tools: streamer workflows, not raw protocol dumps.
import {
  getSceneNames, getCurrentScene, switchScene, listAudioInputs,
  resolveMic, setMicMuted, setTextSource, setSourceVisible,
} from './obs-helpers.js';
import { allMacros, runMacro } from './macros.js';
import { listScenePacks, getScenePack, installScenePack } from './packs.js';
import { ObsError } from './obs-client.js';

const text = (value) => ({ content: [{ type: 'text', text: value }] });
const noArgs = { type: 'object', properties: {}, additionalProperties: false };

function formatDuration(ms) {
  if (!ms && ms !== 0) return 'unknown';
  const totalSeconds = Math.floor(ms / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return h > 0 ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`;
}

export function createTools(context) {
  const { obs } = context;

  return [
    {
      name: 'stream_health',
      description:
        'Check OBS connection and stream health: OBS version, current scene, whether you are live/recording, ' +
        'dropped frames, CPU and FPS. Use for "how is my stream doing?" / "am I live?".',
      inputSchema: noArgs,
      async handler() {
        const [version, scene, stream, record, stats] = await Promise.all([
          obs.request('GetVersion'),
          getCurrentScene(obs),
          obs.request('GetStreamStatus'),
          obs.request('GetRecordStatus'),
          obs.request('GetStats').catch(() => ({})),
        ]);
        const lines = [
          '🟢 Connected to OBS',
          `OBS version: ${version.obsVersion ?? 'unknown'} (obs-websocket ${version.obsWebSocketVersion ?? 'unknown'})`,
          `Current scene: ${scene}`,
          stream.outputActive
            ? `🔴 LIVE for ${formatDuration(stream.outputDuration)}` +
              (stream.outputBytes ? `, ${(stream.outputBytes / 1e6).toFixed(1)} MB sent` : '') +
              (stream.outputSkippedFrames != null ? `, ${stream.outputSkippedFrames} skipped frames` : '')
            : '⚪ Not streaming',
          record.outputActive
            ? `⏺ Recording for ${formatDuration(record.outputDuration)}${record.outputPaused ? ' (paused)' : ''}`
            : '⏹ Not recording',
        ];
        if (stats.cpuUsage != null) lines.push(`CPU: ${stats.cpuUsage.toFixed(1)}%`);
        if (stats.activeFps != null) lines.push(`FPS: ${stats.activeFps.toFixed(1)}`);
        if (stats.renderSkippedFrames != null) {
          lines.push(`Render skipped frames: ${stats.renderSkippedFrames}/${stats.renderTotalFrames ?? '?'}`);
        }
        if (stats.outputSkippedFrames != null) {
          lines.push(`Output dropped frames: ${stats.outputSkippedFrames}/${stats.outputTotalFrames ?? '?'}`);
        }
        if (stats.memoryUsage != null) lines.push(`Memory: ${stats.memoryUsage.toFixed(0)} MB`);
        return text(lines.join('\n'));
      },
    },
    {
      name: 'list_scenes',
      description: 'List all OBS scenes and mark the current one.',
      inputSchema: noArgs,
      async handler() {
        const [names, current] = await Promise.all([getSceneNames(obs), getCurrentScene(obs)]);
        if (!names.length) return text('No scenes exist in OBS yet. Install a scene pack with install_scene_pack.');
        return text(names.map((n) => `${n === current ? '▶' : '•'} ${n}`).join('\n'));
      },
    },
    {
      name: 'switch_scene',
      description: 'Switch the live (program) scene by exact name. Use list_scenes first if unsure of names.',
      inputSchema: {
        type: 'object',
        properties: { scene: { type: 'string', description: 'Exact scene name, e.g. "BRB"' } },
        required: ['scene'],
        additionalProperties: false,
      },
      async handler({ scene }) {
        const { previous } = await switchScene(obs, scene, context);
        return text(`✓ Switched to scene "${scene}"${previous ? ` (was "${previous}")` : ''}.`);
      },
    },
    {
      name: 'go_live',
      description:
        'Start streaming. SAFETY: requires confirm:true — only set it after the streamer explicitly confirms they want to go live.',
      inputSchema: {
        type: 'object',
        properties: {
          confirm: { type: 'boolean', description: 'Must be true. Ask the streamer first; going live is public.' },
        },
        additionalProperties: false,
      },
      async handler({ confirm }) {
        if (confirm !== true) {
          throw new ObsError(
            'Refused: go_live needs confirm:true. Ask the streamer to confirm they really want to start the public stream, then retry.',
          );
        }
        const status = await obs.request('GetStreamStatus');
        if (status.outputActive) return text('Already live — stream is already running.');
        await obs.request('StartStream');
        return text('🔴 You are LIVE. Have a great stream!');
      },
    },
    {
      name: 'end_stream',
      description:
        'Stop streaming. SAFETY: requires confirm:true — only set it after the streamer explicitly confirms ending the stream.',
      inputSchema: {
        type: 'object',
        properties: {
          confirm: { type: 'boolean', description: 'Must be true. Ask the streamer first.' },
        },
        additionalProperties: false,
      },
      async handler({ confirm }) {
        if (confirm !== true) {
          throw new ObsError(
            'Refused: end_stream needs confirm:true. Ask the streamer to confirm they really want to end the stream, then retry.',
          );
        }
        const status = await obs.request('GetStreamStatus');
        if (!status.outputActive) return text('Not streaming — nothing to end.');
        await obs.request('StopStream');
        return text(`⚪ Stream ended after ${formatDuration(status.outputDuration)}. GG!`);
      },
    },
    {
      name: 'start_recording',
      description: 'Start recording in OBS.',
      inputSchema: noArgs,
      async handler() {
        const status = await obs.request('GetRecordStatus');
        if (status.outputActive) return text('Already recording.');
        await obs.request('StartRecord');
        return text('⏺ Recording started.');
      },
    },
    {
      name: 'stop_recording',
      description: 'Stop recording and report the saved file path.',
      inputSchema: noArgs,
      async handler() {
        const status = await obs.request('GetRecordStatus');
        if (!status.outputActive) return text('Not recording — nothing to stop.');
        const { outputPath } = await obs.request('StopRecord');
        return text(`⏹ Recording stopped.${outputPath ? ` Saved to: ${outputPath}` : ''}`);
      },
    },
    {
      name: 'clip_that',
      description:
        'Save the replay buffer as a clip ("clip that!"). Requires the replay buffer to be enabled and running in OBS.',
      inputSchema: noArgs,
      async handler() {
        try {
          await obs.request('SaveReplayBuffer');
        } catch (err) {
          throw new ObsError(
            'Could not save a clip — the replay buffer is probably not running. In OBS: ' +
            'Settings → Output → Replay Buffer → enable it, then start it (or set it to start with the stream). ' +
            `(${err.message})`,
          );
        }
        return text('🎬 Clip saved from the replay buffer!');
      },
    },
    {
      name: 'list_audio_inputs',
      description: 'List audio inputs (mic, desktop audio, etc.) with mute state, to find exact names.',
      inputSchema: noArgs,
      async handler() {
        const inputs = await listAudioInputs(obs);
        if (!inputs.length) return text('No audio inputs found in OBS.');
        const lines = [];
        for (const input of inputs) {
          let state = '';
          try {
            const { inputMuted } = await obs.request('GetInputMute', { inputName: input.inputName });
            state = inputMuted ? ' 🔇 muted' : ' 🔊 live';
          } catch { /* ignore */ }
          lines.push(`• ${input.inputName} (${input.inputKind})${state}`);
        }
        return text(lines.join('\n'));
      },
    },
    {
      name: 'mute_mic',
      description: 'Mute the microphone (first mic-like input, or inputName if given).',
      inputSchema: {
        type: 'object',
        properties: { inputName: { type: 'string', description: 'Optional exact input name' } },
        additionalProperties: false,
      },
      async handler({ inputName }) {
        const name = await setMicMuted(obs, true, inputName ?? null);
        return text(`🔇 Muted "${name}".`);
      },
    },
    {
      name: 'unmute_mic',
      description: 'Unmute the microphone (first mic-like input, or inputName if given).',
      inputSchema: {
        type: 'object',
        properties: { inputName: { type: 'string', description: 'Optional exact input name' } },
        additionalProperties: false,
      },
      async handler({ inputName }) {
        const name = await setMicMuted(obs, false, inputName ?? null);
        return text(`🔊 Unmuted "${name}". You are audible!`);
      },
    },
    {
      name: 'set_mic_volume',
      description: 'Set microphone volume by percent (0–100) or decibels (volumeDb).',
      inputSchema: {
        type: 'object',
        properties: {
          percent: { type: 'number', minimum: 0, maximum: 100, description: 'Volume percent 0-100' },
          volumeDb: { type: 'number', description: 'Volume in dB (e.g. -10). Overrides percent.' },
          inputName: { type: 'string', description: 'Optional exact input name' },
        },
        additionalProperties: false,
      },
      async handler({ percent, volumeDb, inputName }) {
        if (percent == null && volumeDb == null) {
          throw new ObsError('Give either percent (0-100) or volumeDb.');
        }
        const mic = await resolveMic(obs, inputName ?? null);
        const db = volumeDb ?? (percent <= 0 ? -100 : 20 * Math.log10(percent / 100));
        await obs.request('SetInputVolume', { inputName: mic.inputName, inputVolumeDb: db });
        return text(`🔊 Set "${mic.inputName}" volume to ${db.toFixed(1)} dB${percent != null ? ` (${percent}%)` : ''}.`);
      },
    },
    {
      name: 'show_source',
      description: 'Show a source in a scene (defaults to the current scene). E.g. show the webcam or an alert overlay.',
      inputSchema: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'Exact source name' },
          scene: { type: 'string', description: 'Optional scene name (default: current scene)' },
        },
        required: ['source'],
        additionalProperties: false,
      },
      async handler({ source, scene }) {
        const used = await setSourceVisible(obs, scene ?? null, source, true);
        return text(`✓ Showing "${source}" in scene "${used}".`);
      },
    },
    {
      name: 'hide_source',
      description: 'Hide a source in a scene (defaults to the current scene).',
      inputSchema: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'Exact source name' },
          scene: { type: 'string', description: 'Optional scene name (default: current scene)' },
        },
        required: ['source'],
        additionalProperties: false,
      },
      async handler({ source, scene }) {
        const used = await setSourceVisible(obs, scene ?? null, source, false);
        return text(`✓ Hid "${source}" in scene "${used}".`);
      },
    },
    {
      name: 'set_text',
      description:
        'Update a text source (stream title card, lower third, timer, "now playing", etc.). ' +
        'Use list_scene_packs / install_scene_pack to create text sources, or make one in OBS.',
      inputSchema: {
        type: 'object',
        properties: {
          input: { type: 'string', description: 'Exact text source name, e.g. "Title Text"' },
          text: { type: 'string', description: 'New text content' },
        },
        required: ['input', 'text'],
        additionalProperties: false,
      },
      async handler({ input, text: value }) {
        await setTextSource(obs, input, value);
        return text(`✓ Set "${input}" to "${value}".`);
      },
    },
    {
      name: 'screenshot',
      description:
        'Take a screenshot of a source or scene (defaults to the current scene) and return it as an image, ' +
        'so the assistant can see what viewers see.',
      inputSchema: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'Optional source/scene name (default: current scene)' },
          width: { type: 'number', description: 'Optional image width in pixels (default 960)' },
        },
        additionalProperties: false,
      },
      async handler({ source, width }) {
        const target = source || (await getCurrentScene(obs));
        const { imageData } = await obs.request('GetSourceScreenshot', {
          sourceName: target,
          imageFormat: 'png',
          imageWidth: width ?? 960,
        });
        const base64 = String(imageData).replace(/^data:image\/\w+;base64,/, '');
        return {
          content: [
            { type: 'image', data: base64, mimeType: 'image/png' },
            { type: 'text', text: `Screenshot of "${target}".` },
          ],
        };
      },
    },
    {
      name: 'list_macros',
      description: 'List available macros (built-in + custom from STREAMPILOT_MACROS) with descriptions.',
      inputSchema: noArgs,
      async handler() {
        const macros = allMacros(context.customMacros);
        return text(
          Object.entries(macros)
            .map(([name, macro]) => `• ${name} — ${macro.description ?? '(no description)'}`)
            .join('\n'),
        );
      },
    },
    {
      name: 'run_macro',
      description:
        'Run a macro: a named sequence like "starting-soon", "brb", "back-live", "panic" (mute + privacy scene), ' +
        '"ending", or a custom macro. Use list_macros to see all. Reports every step taken.',
      inputSchema: {
        type: 'object',
        properties: { macro: { type: 'string', description: 'Macro name, e.g. "panic"' } },
        required: ['macro'],
        additionalProperties: false,
      },
      async handler({ macro }) {
        const { report, ok } = await runMacro(obs, macro, {
          customMacros: context.customMacros,
          context,
        });
        return text([`${ok ? '✓' : '⚠'} Macro "${macro}" finished:`, ...report].join('\n'));
      },
    },
    {
      name: 'list_scene_packs',
      description: 'List installable scene pack templates (gaming, just-chatting, podcast, and community packs).',
      inputSchema: noArgs,
      async handler() {
        const packs = listScenePacks();
        if (!packs.length) return text('No scene packs found.');
        return text(packs.map((p) =>
          `• ${p.name} — ${p.title}: ${p.description ?? ''} ` +
          `(scenes: ${p.scenes.map((s) => s.name).join(', ')})`,
        ).join('\n'));
      },
    },
    {
      name: 'install_scene_pack',
      description:
        'Install a scene pack template into OBS: creates its scenes and text/color sources. ' +
        'Existing scenes/sources are kept, never overwritten. Use list_scene_packs first.',
      inputSchema: {
        type: 'object',
        properties: { pack: { type: 'string', description: 'Pack name, e.g. "gaming"' } },
        required: ['pack'],
        additionalProperties: false,
      },
      async handler({ pack }) {
        const found = getScenePack(pack);
        if (!found) {
          const names = listScenePacks().map((p) => p.name).join(', ');
          throw new ObsError(`Scene pack "${pack}" not found. Available packs: ${names || '(none)'}.`);
        }
        const steps = await installScenePack(obs, found);
        return text([`✓ Installed scene pack "${found.title}":`, ...steps].join('\n'));
      },
    },
  ];
}
