// End-to-end: spawn the real MCP server over stdio, talk to a mock OBS
// (with password auth) over obs-websocket v5, drive streamer workflows.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MockObs } from './mock-obs.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let mock;
let proc;
let nextId = 1;
const pending = new Map();
let stdoutBuffer = '';

function send(message) {
  proc.stdin.write(`${JSON.stringify(message)}\n`);
}

function rpc(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (pending.delete(id)) reject(new Error(`Timed out waiting for ${method}`));
    }, 15000);
    pending.set(id, {
      resolve: (value) => { clearTimeout(timer); resolve(value); },
      reject: (err) => { clearTimeout(timer); reject(err); },
    });
    send({ jsonrpc: '2.0', id, method, params });
  });
}

async function callTool(name, args = {}) {
  const result = await rpc('tools/call', { name, arguments: args });
  const textContent = result.content?.filter((c) => c.type === 'text').map((c) => c.text).join('\n') ?? '';
  return { result, text: textContent, isError: Boolean(result.isError) };
}

before(async () => {
  mock = new MockObs({ password: 'secret' });
  const url = await mock.start();

  const macrosDir = mkdtempSync(join(tmpdir(), 'stream-pilot-test-'));
  const macrosFile = join(macrosDir, 'macros.json');
  writeFileSync(macrosFile, JSON.stringify({
    macros: {
      hype: {
        description: 'Set the title and unmute',
        steps: [
          { action: 'set_text', input: 'Title Text', text: 'HYPE TRAIN' },
          { action: 'wait', ms: 10 },
          { action: 'unmute' },
        ],
      },
    },
  }));

  proc = spawn(process.execPath, [join(ROOT, 'bin', 'stream-pilot.js')], {
    env: {
      ...process.env,
      OBS_WEBSOCKET_URL: url,
      OBS_WEBSOCKET_PASSWORD: 'secret',
      STREAMPILOT_MACROS: macrosFile,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk;
    let newline;
    while ((newline = stdoutBuffer.indexOf('\n')) >= 0) {
      const line = stdoutBuffer.slice(0, newline).trim();
      stdoutBuffer = stdoutBuffer.slice(newline + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      if (message.id != null && pending.has(message.id)) {
        const { resolve, reject } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
      }
    }
  });

  const init = await rpc('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'stream-pilot-test', version: '1.0.0' },
  });
  assert.equal(init.serverInfo.name, 'stream-pilot');
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
});

after(async () => {
  proc?.stdin.end();
  proc?.kill();
  await mock?.close();
});

test('tools/list exposes the streamer workflow tools', async () => {
  const { tools } = await rpc('tools/list');
  const names = tools.map((t) => t.name);
  for (const expected of [
    'stream_health', 'list_scenes', 'switch_scene', 'go_live', 'end_stream',
    'start_recording', 'stop_recording', 'clip_that', 'list_audio_inputs',
    'mute_mic', 'unmute_mic', 'set_mic_volume', 'show_source', 'hide_source',
    'set_text', 'screenshot', 'list_macros', 'run_macro',
    'list_scene_packs', 'install_scene_pack',
  ]) {
    assert.ok(names.includes(expected), `missing tool ${expected}`);
  }
  assert.equal(names.length, 20);
});

test('stream_health reports connection, scene and stats', async () => {
  const { text, isError } = await callTool('stream_health');
  assert.equal(isError, false);
  assert.match(text, /Connected to OBS/);
  assert.match(text, /Current scene: Main/);
  assert.match(text, /Not streaming/);
  assert.match(text, /CPU: 12\.5%/);
});

test('switch_scene works and missing scene errors list alternatives', async () => {
  const okCall = await callTool('switch_scene', { scene: 'BRB' });
  assert.equal(okCall.isError, false);
  assert.equal(mock.state.currentScene, 'BRB');

  const bad = await callTool('switch_scene', { scene: 'Nope' });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /not found/);
  assert.match(bad.text, /Main/);

  await callTool('switch_scene', { scene: 'Main' });
  assert.equal(mock.state.currentScene, 'Main');
});

test('panic macro mutes mic and switches to BRB', async () => {
  const { text, isError } = await callTool('run_macro', { macro: 'panic' });
  assert.equal(isError, false);
  assert.match(text, /Muted "Mic"/);
  assert.match(text, /Switched to scene "BRB"/);
  assert.equal(mock.state.inputs.get('Mic').muted, true);
  assert.equal(mock.state.currentScene, 'BRB');
});

test('back-live returns to previous scene', async () => {
  const { text } = await callTool('run_macro', { macro: 'back-live' });
  assert.match(text, /Back to scene "Main"/);
  assert.equal(mock.state.currentScene, 'Main');
  await callTool('unmute_mic');
  assert.equal(mock.state.inputs.get('Mic').muted, false);
});

test('go_live refuses without confirm, works with it', async () => {
  const refused = await callTool('go_live', {});
  assert.equal(refused.isError, true);
  assert.match(refused.text, /confirm:true/);
  assert.equal(mock.state.streaming, false);

  const live = await callTool('go_live', { confirm: true });
  assert.equal(live.isError, false);
  assert.match(live.text, /LIVE/);
  assert.equal(mock.state.streaming, true);

  const ended = await callTool('end_stream', { confirm: true });
  assert.equal(ended.isError, false);
  assert.equal(mock.state.streaming, false);
});

test('clip_that saves the replay buffer, friendly error when inactive', async () => {
  const clip = await callTool('clip_that');
  assert.equal(clip.isError, false);
  assert.equal(mock.state.clipsSaved, 1);

  mock.state.replayActive = false;
  const failed = await callTool('clip_that');
  assert.equal(failed.isError, true);
  assert.match(failed.text, /replay buffer/i);
  mock.state.replayActive = true;
});

test('recording start/stop returns the saved path', async () => {
  await callTool('start_recording');
  assert.equal(mock.state.recording, true);
  const stopped = await callTool('stop_recording');
  assert.match(stopped.text, /stream-pilot-mock-recording\.mp4/);
  assert.equal(mock.state.recording, false);
});

test('set_text, volume, show/hide source, screenshot', async () => {
  const set = await callTool('set_text', { input: 'Title Text', text: 'Road to Diamond' });
  assert.equal(set.isError, false);
  assert.equal(mock.state.inputs.get('Title Text').settings.text, 'Road to Diamond');

  const missing = await callTool('set_text', { input: 'Nope', text: 'x' });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /Title Text/);

  await callTool('set_mic_volume', { percent: 50 });
  assert.ok(Math.abs(mock.state.inputs.get('Mic').volumeDb - -6.02) < 0.1);

  await callTool('hide_source', { source: 'Title Text' });
  assert.equal(mock.state.scenes[0].items[0].enabled, false);
  await callTool('show_source', { source: 'Title Text' });
  assert.equal(mock.state.scenes[0].items[0].enabled, true);

  const shot = await callTool('screenshot');
  assert.equal(shot.isError, false);
  const image = shot.result.content.find((c) => c.type === 'image');
  assert.ok(image, 'screenshot should return MCP image content');
  assert.equal(image.mimeType, 'image/png');
  assert.ok(image.data.length > 20);
});

test('custom macro from STREAMPILOT_MACROS runs', async () => {
  const { text, isError } = await callTool('run_macro', { macro: 'hype' });
  assert.equal(isError, false);
  assert.match(text, /HYPE TRAIN/);
  assert.equal(mock.state.inputs.get('Title Text').settings.text, 'HYPE TRAIN');

  const list = await callTool('list_macros');
  assert.match(list.text, /hype/);
  assert.match(list.text, /panic/);
});

test('install_scene_pack gaming creates scenes and sources, skips existing', async () => {
  const packs = await callTool('list_scene_packs');
  assert.match(packs.text, /gaming/);
  assert.match(packs.text, /just-chatting/);
  assert.match(packs.text, /podcast/);

  const before = mock.state.scenes.map((s) => s.sceneName);
  assert.ok(!before.includes('Gameplay'));

  const { text, isError } = await callTool('install_scene_pack', { pack: 'gaming' });
  assert.equal(isError, false);
  const names = mock.state.scenes.map((s) => s.sceneName);
  for (const scene of ['Starting Soon', 'Gameplay', 'BRB', 'Ending']) {
    assert.ok(names.includes(scene), `scene ${scene} should exist`);
  }
  assert.match(text, /Created scene "Gameplay"/);
  assert.match(text, /Scene "BRB" already exists/);
  assert.ok(mock.state.inputs.has('Starting Soon Title'));
  assert.equal(mock.state.inputs.get('Starting Soon Title').settings.text, 'STARTING SOON');

  // Starting-soon macro now finds its scene.
  const macro = await callTool('run_macro', { macro: 'starting-soon' });
  assert.match(macro.text, /Switched to scene "Starting Soon"/);
  assert.equal(mock.state.currentScene, 'Starting Soon');
});

test('unknown macro and pack error helpfully, server survives', async () => {
  const macro = await callTool('run_macro', { macro: 'does-not-exist' });
  assert.equal(macro.isError, true);
  assert.match(macro.text, /panic/);

  const pack = await callTool('install_scene_pack', { pack: 'nope' });
  assert.equal(pack.isError, true);
  assert.match(pack.text, /gaming/);

  const health = await callTool('stream_health');
  assert.equal(health.isError, false);
});

test('OBS not running returns a friendly error, not a crash', async () => {
  const dead = spawn(process.execPath, [join(ROOT, 'bin', 'stream-pilot.js')], {
    env: { ...process.env, OBS_WEBSOCKET_URL: 'ws://localhost:9', OBS_WEBSOCKET_PASSWORD: '' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  try {
    let buffer = '';
    const responses = new Map();
    dead.stdout.setEncoding('utf8');
    dead.stdout.on('data', (chunk) => {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        const message = JSON.parse(line);
        if (message.id != null) responses.set(message.id, message);
      }
    });
    const sendDead = (message) => dead.stdin.write(`${JSON.stringify(message)}\n`);
    const waitFor = async (id) => {
      for (let i = 0; i < 100 && !responses.has(id); i++) {
        await new Promise((r) => setTimeout(r, 50));
      }
      return responses.get(id);
    };
    sendDead({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
      protocolVersion: '2024-11-05', capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    } });
    await waitFor(1);
    sendDead({ jsonrpc: '2.0', method: 'notifications/initialized' });
    sendDead({ jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'stream_health', arguments: {} } });
    const response = await waitFor(2);
    assert.ok(response, 'server should answer even when OBS is down');
    assert.equal(response.result.isError, true);
    assert.match(response.result.content[0].text, /Could not connect to OBS/);
    assert.match(response.result.content[0].text, /WebSocket Server Settings/);
  } finally {
    dead.stdin.end();
    dead.kill();
  }
});
