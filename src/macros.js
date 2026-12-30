// Macros: named sequences of streamer actions.
// Built-ins below; users/contributors add their own via a JSON file
// (STREAMPILOT_MACROS) — see docs/macros.md. No code needed.
import { readFileSync, existsSync } from 'node:fs';
import {
  switchScene, switchToFirstScene, setMicMuted, setTextSource, setSourceVisible,
} from './obs-helpers.js';

export const BUILTIN_MACROS = {
  'starting-soon': {
    description: 'Switch to your Starting Soon scene before you go live.',
    steps: [{ action: 'switch_scene_any', scenes: ['Starting Soon', 'Starting soon', 'Intro', 'Pre-stream'] }],
  },
  brb: {
    description: 'Switch to your BRB / break scene.',
    steps: [{ action: 'switch_scene_any', scenes: ['BRB', 'Be Right Back', 'Break', 'Intermission'] }],
  },
  'back-live': {
    description: 'Return to the scene you were on before BRB/panic (or your main Live scene).',
    steps: [{ action: 'back_to_previous', fallbackScenes: ['Live', 'Gameplay', 'Main', 'Just Chatting'] }],
  },
  panic: {
    description: 'Emergency button: mute the mic AND switch to a privacy/BRB scene immediately.',
    steps: [
      { action: 'mute' },
      { action: 'switch_scene_any', scenes: ['Privacy', 'BRB', 'Be Right Back', 'Starting Soon', 'Break'] },
    ],
  },
  ending: {
    description: 'Switch to your Ending scene and stop the recording if one is running.',
    steps: [
      { action: 'switch_scene_any', scenes: ['Ending', 'Outro', 'Thanks for Watching', 'End Screen'] },
      { action: 'stop_recording_if_active' },
    ],
  },
};

const KNOWN_ACTIONS = new Set([
  'switch_scene', 'switch_scene_any', 'back_to_previous',
  'mute', 'unmute', 'wait', 'set_text',
  'start_recording', 'stop_recording', 'stop_recording_if_active',
  'show_source', 'hide_source', 'clip',
]);

export function validateMacro(name, macro) {
  const errors = [];
  if (!macro || !Array.isArray(macro.steps) || macro.steps.length === 0) {
    return [`macro "${name}" needs a non-empty "steps" array`];
  }
  macro.steps.forEach((step, i) => {
    if (!KNOWN_ACTIONS.has(step.action)) {
      errors.push(`macro "${name}" step ${i + 1}: unknown action "${step.action}" (known: ${[...KNOWN_ACTIONS].join(', ')})`);
    }
    if (step.action === 'switch_scene' && !step.scene) errors.push(`macro "${name}" step ${i + 1}: switch_scene needs "scene"`);
    if (step.action === 'set_text' && (!step.input || typeof step.text !== 'string')) {
      errors.push(`macro "${name}" step ${i + 1}: set_text needs "input" and "text"`);
    }
    if ((step.action === 'show_source' || step.action === 'hide_source') && !step.source) {
      errors.push(`macro "${name}" step ${i + 1}: ${step.action} needs "source"`);
    }
  });
  return errors;
}

/** Load custom macros from a JSON file: { "macros": { "name": {description, steps} } } */
export function loadCustomMacros(filePath) {
  if (!filePath) return {};
  if (!existsSync(filePath)) {
    throw new Error(`STREAMPILOT_MACROS file not found: ${filePath}`);
  }
  const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  const macros = parsed.macros ?? parsed;
  const errors = Object.entries(macros).flatMap(([name, macro]) => validateMacro(name, macro));
  if (errors.length) throw new Error(`Invalid macros file: ${errors.join('; ')}`);
  return macros;
}

export function allMacros(customMacros = {}) {
  // Custom macros can override built-ins by name.
  return { ...BUILTIN_MACROS, ...customMacros };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runStep(obs, step, context) {
  switch (step.action) {
    case 'switch_scene': {
      await switchScene(obs, step.scene, context);
      return `✓ Switched to scene "${step.scene}"`;
    }
    case 'switch_scene_any': {
      const used = await switchToFirstScene(obs, step.scenes, context);
      if (!used) {
        return `⚠ None of these scenes exist: ${step.scenes.join(', ')}. ` +
          'Install a scene pack (install_scene_pack) or create one in OBS.';
      }
      return `✓ Switched to scene "${used}"`;
    }
    case 'back_to_previous': {
      if (context.previousScene) {
        const target = context.previousScene;
        await switchScene(obs, target, context);
        return `✓ Back to scene "${target}"`;
      }
      const used = await switchToFirstScene(obs, step.fallbackScenes ?? ['Live', 'Main'], context);
      if (!used) return '⚠ No previous scene remembered and no Live/Main scene found.';
      return `✓ Switched to scene "${used}"`;
    }
    case 'mute': {
      const name = await setMicMuted(obs, true, step.input ?? null);
      return `✓ Muted "${name}"`;
    }
    case 'unmute': {
      const name = await setMicMuted(obs, false, step.input ?? null);
      return `✓ Unmuted "${name}"`;
    }
    case 'wait': {
      const ms = step.ms ?? (step.seconds ?? 1) * 1000;
      await sleep(Math.min(ms, 30000));
      return `✓ Waited ${ms}ms`;
    }
    case 'set_text': {
      await setTextSource(obs, step.input, step.text);
      return `✓ Set "${step.input}" to "${step.text}"`;
    }
    case 'start_recording': {
      await obs.request('StartRecord');
      return '✓ Recording started';
    }
    case 'stop_recording': {
      const { outputPath } = await obs.request('StopRecord');
      return `✓ Recording stopped${outputPath ? ` — saved to ${outputPath}` : ''}`;
    }
    case 'stop_recording_if_active': {
      const { outputActive } = await obs.request('GetRecordStatus');
      if (!outputActive) return '• No recording was running';
      const { outputPath } = await obs.request('StopRecord');
      return `✓ Recording stopped${outputPath ? ` — saved to ${outputPath}` : ''}`;
    }
    case 'show_source':
    case 'hide_source': {
      const visible = step.action === 'show_source';
      const scene = await setSourceVisible(obs, step.scene ?? null, step.source, visible);
      return `✓ ${visible ? 'Showed' : 'Hid'} "${step.source}" in "${scene}"`;
    }
    case 'clip': {
      await obs.request('SaveReplayBuffer');
      return '✓ Replay buffer saved (clip created)';
    }
    default:
      return `⚠ Unknown macro action "${step.action}" — skipped`;
  }
}

/**
 * Run a macro by name. Steps run in order; a failing step is reported and
 * the macro continues (a panic button must never half-fail silently).
 * Returns { name, report: string[], ok: boolean }.
 */
export async function runMacro(obs, name, { customMacros = {}, context = {} } = {}) {
  const macros = allMacros(customMacros);
  const macro = macros[name];
  if (!macro) {
    throw new Error(
      `Macro "${name}" not found. Available macros: ${Object.keys(macros).join(', ')}.`,
    );
  }
  const report = [];
  let ok = true;
  for (const step of macro.steps) {
    try {
      const line = await runStep(obs, step, context);
      report.push(line);
      if (line.startsWith('⚠')) ok = false;
    } catch (err) {
      ok = false;
      report.push(`⚠ ${step.action} failed: ${err.message}`);
    }
  }
  return { name, report, ok };
}
