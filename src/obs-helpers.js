// Shared streamer-friendly helpers on top of raw obs-websocket requests.
import { ObsError } from './obs-client.js';

export async function getSceneNames(obs) {
  const { scenes } = await obs.request('GetSceneList');
  return (scenes ?? []).map((s) => s.sceneName);
}

export async function getCurrentScene(obs) {
  const { currentProgramSceneName } = await obs.request('GetCurrentProgramScene');
  return currentProgramSceneName;
}

/** Switch to a scene by exact name; friendly error listing what exists. */
export async function switchScene(obs, sceneName, context = null) {
  const names = await getSceneNames(obs);
  if (!names.includes(sceneName)) {
    throw new ObsError(
      `Scene "${sceneName}" not found. Available scenes: ${names.join(', ') || '(none)'}.`,
    );
  }
  const previous = await getCurrentScene(obs).catch(() => null);
  await obs.request('SetCurrentProgramScene', { sceneName });
  if (context && previous && previous !== sceneName) context.previousScene = previous;
  return { previous };
}

/** Try a list of candidate scene names; returns the one used, or null. */
export async function switchToFirstScene(obs, candidates, context = null) {
  const names = await getSceneNames(obs);
  const match = candidates.find((c) => names.includes(c));
  if (!match) return null;
  await switchScene(obs, match, context);
  return match;
}

const MIC_KINDS = new Set([
  'wasapi_input_capture',      // Windows
  'coreaudio_input_capture',   // macOS
  'alsa_input_capture',        // Linux
  'pulse_input_capture',       // Linux
  'sndio_input_capture',
  'jack_output_capture',
]);

const AUDIO_KINDS = new Set([
  ...MIC_KINDS,
  'wasapi_output_capture',
  'coreaudio_output_capture',
  'pulse_output_capture',
  'alsa_output_capture',
  'ffmpeg_source',
  'vlc_source',
]);

export function isMicLike(input) {
  return MIC_KINDS.has(input.inputKind) || /mic|microphone/i.test(input.inputName ?? '');
}

export async function listInputs(obs) {
  const { inputs } = await obs.request('GetInputList');
  return inputs ?? [];
}

export async function listAudioInputs(obs) {
  const inputs = await listInputs(obs);
  const audio = [];
  for (const input of inputs) {
    if (AUDIO_KINDS.has(input.inputKind) || isMicLike(input)) {
      audio.push(input);
      continue;
    }
    // Unknown kind: if OBS lets us read its mute state, it has audio.
    try {
      await obs.request('GetInputMute', { inputName: input.inputName });
      audio.push(input);
    } catch { /* no audio */ }
  }
  return audio;
}

/** Resolve a mic input: explicit name, else first mic-like input. */
export async function resolveMic(obs, inputName = null) {
  const inputs = await listInputs(obs);
  if (inputName) {
    const found = inputs.find((i) => i.inputName === inputName);
    if (!found) {
      throw new ObsError(
        `Input "${inputName}" not found. Available inputs: ${inputs.map((i) => i.inputName).join(', ') || '(none)'}.`,
      );
    }
    return found;
  }
  const mic = inputs.find(isMicLike);
  if (!mic) {
    throw new ObsError(
      'No microphone input found in OBS. Add your mic as an Audio Input Capture source, ' +
      `or pass inputName explicitly. Available inputs: ${inputs.map((i) => i.inputName).join(', ') || '(none)'}.`,
    );
  }
  return mic;
}

export async function setMicMuted(obs, muted, inputName = null) {
  const mic = await resolveMic(obs, inputName);
  await obs.request('SetInputMute', { inputName: mic.inputName, inputMuted: muted });
  return mic.inputName;
}

export async function setTextSource(obs, inputName, text) {
  const inputs = await listInputs(obs);
  if (!inputs.some((i) => i.inputName === inputName)) {
    const textInputs = inputs.filter((i) => /text/i.test(i.inputKind)).map((i) => i.inputName);
    throw new ObsError(
      `Text source "${inputName}" not found.` +
      (textInputs.length ? ` Text sources available: ${textInputs.join(', ')}.` : ' No text sources exist yet — install a scene pack to create some.'),
    );
  }
  await obs.request('SetInputSettings', {
    inputName,
    inputSettings: { text },
    overlay: true,
  });
}

export async function setSourceVisible(obs, sceneName, sourceName, visible) {
  const scene = sceneName || (await getCurrentScene(obs));
  let sceneItemId;
  try {
    ({ sceneItemId } = await obs.request('GetSceneItemId', { sceneName: scene, sourceName }));
  } catch {
    throw new ObsError(`Source "${sourceName}" not found in scene "${scene}".`);
  }
  await obs.request('SetSceneItemEnabled', { sceneName: scene, sceneItemId, sceneItemEnabled: visible });
  return scene;
}
