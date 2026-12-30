import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeAuth } from '../src/obs-client.js';
import { validatePack, hexToObsColor, listScenePacks } from '../src/packs.js';
import { validateMacro, runMacro, BUILTIN_MACROS } from '../src/macros.js';
import { createHash } from 'node:crypto';

test('obs-websocket auth hash matches the spec formula', () => {
  const password = 'hunter2';
  const salt = 'c2FsdA==';
  const challenge = 'Y2hhbGxlbmdl';
  const secret = createHash('sha256').update(password + salt).digest('base64');
  const expected = createHash('sha256').update(secret + challenge).digest('base64');
  assert.equal(computeAuth(password, salt, challenge), expected);
});

test('all shipped scene packs are valid', () => {
  const packs = listScenePacks();
  assert.deepEqual(packs.map((p) => p.name), ['gaming', 'just-chatting', 'podcast']);
  for (const pack of packs) assert.deepEqual(validatePack(pack), []);
});

test('validatePack catches broken packs', () => {
  assert.ok(validatePack({}).length >= 3);
  assert.ok(validatePack({
    name: 'x', title: 'X',
    scenes: [{ name: 'S', sources: [{ name: 'T', type: 'text' }] }],
  }).some((e) => e.includes('text')));
  assert.ok(validatePack({
    name: 'x', title: 'X',
    scenes: [{ name: 'S', sources: [{ name: 'T', type: 'hologram' }] }],
  }).some((e) => e.includes('type')));
});

test('hexToObsColor converts to OBS byte order', () => {
  assert.equal(hexToObsColor('#000000'), 0xff000000);
  assert.equal(hexToObsColor('#ff0000'), 0xff0000ff); // red in BGR order
  assert.equal(hexToObsColor('garbage'), 0xff000000);
});

test('built-in macros are valid and validateMacro catches bad steps', () => {
  for (const [name, macro] of Object.entries(BUILTIN_MACROS)) {
    assert.deepEqual(validateMacro(name, macro), [], name);
  }
  assert.ok(validateMacro('bad', { steps: [{ action: 'explode' }] }).length === 1);
  assert.ok(validateMacro('bad', { steps: [] }).length === 1);
  assert.ok(validateMacro('bad', { steps: [{ action: 'switch_scene' }] }).length === 1);
});

test('macro runner continues past a failing step and reports it', async () => {
  const calls = [];
  const fakeObs = {
    async request(type, data) {
      calls.push([type, data]);
      if (type === 'GetSceneList') return { scenes: [{ sceneName: 'BRB' }] };
      if (type === 'GetCurrentProgramScene') return { currentProgramSceneName: 'Main' };
      if (type === 'GetInputList') return { inputs: [{ inputName: 'Mic', inputKind: 'wasapi_input_capture' }] };
      return {};
    },
  };
  const { report, ok } = await runMacro(fakeObs, 'panic', { context: {} });
  assert.equal(ok, true);
  assert.match(report[0], /Muted "Mic"/);
  assert.match(report[1], /Switched to scene "BRB"/);

  const missing = await runMacro(fakeObs, 'starting-soon', { context: {} });
  assert.equal(missing.ok, false);
  assert.match(missing.report[0], /None of these scenes exist/);
});
