// Scene packs: JSON templates that create scenes + sources in OBS.
// This is a main contributor surface — see docs/scene-packs.md.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'packs');

const SOURCE_TYPES = new Set(['text', 'color', 'browser', 'image']);

// Text source kind differs per OS in OBS; try in order.
const TEXT_KINDS = ['text_gdiplus_v2', 'text_ft2_source_v2', 'text_gdiplus', 'text_ft2_source'];

export function validatePack(pack) {
  const errors = [];
  if (!pack || typeof pack !== 'object') return ['pack must be a JSON object'];
  if (!pack.name || typeof pack.name !== 'string') errors.push('pack.name (string) is required');
  if (!pack.title || typeof pack.title !== 'string') errors.push('pack.title (string) is required');
  if (!Array.isArray(pack.scenes) || pack.scenes.length === 0) {
    errors.push('pack.scenes must be a non-empty array');
    return errors;
  }
  pack.scenes.forEach((scene, i) => {
    if (!scene.name || typeof scene.name !== 'string') errors.push(`scenes[${i}].name (string) is required`);
    if (scene.sources !== undefined && !Array.isArray(scene.sources)) {
      errors.push(`scenes[${i}].sources must be an array`);
      return;
    }
    (scene.sources ?? []).forEach((source, j) => {
      if (!source.name) errors.push(`scenes[${i}].sources[${j}].name is required`);
      if (!SOURCE_TYPES.has(source.type)) {
        errors.push(`scenes[${i}].sources[${j}].type must be one of: ${[...SOURCE_TYPES].join(', ')}`);
      }
      if (source.type === 'text' && typeof source.text !== 'string') {
        errors.push(`scenes[${i}].sources[${j}].text (string) is required for text sources`);
      }
      if (source.type === 'browser' && !source.url) {
        errors.push(`scenes[${i}].sources[${j}].url is required for browser sources`);
      }
      if (source.type === 'image' && !source.file) {
        errors.push(`scenes[${i}].sources[${j}].file is required for image sources`);
      }
    });
  });
  return errors;
}

export function listScenePacks(packsDir = PACKS_DIR) {
  if (!existsSync(packsDir)) return [];
  const packs = [];
  for (const file of readdirSync(packsDir).filter((f) => f.endsWith('.json')).sort()) {
    try {
      const pack = JSON.parse(readFileSync(join(packsDir, file), 'utf8'));
      if (validatePack(pack).length === 0) packs.push(pack);
    } catch { /* skip broken pack files */ }
  }
  return packs;
}

export function getScenePack(name, packsDir = PACKS_DIR) {
  return listScenePacks(packsDir).find((p) => p.name === name) ?? null;
}

/** "#1a1a2e" -> OBS color int (0xAABBGGRR byte order used by color sources). */
export function hexToObsColor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return 0xff000000;
  const rgb = parseInt(m[1], 16);
  const r = (rgb >> 16) & 0xff;
  const g = (rgb >> 8) & 0xff;
  const b = rgb & 0xff;
  return (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
}

async function createSource(obs, sceneName, source) {
  const base = { sceneName, inputName: source.name, sceneItemEnabled: true };
  if (source.type === 'text') {
    const inputSettings = { text: source.text, ...(source.settings ?? {}) };
    let lastError;
    for (const inputKind of TEXT_KINDS) {
      try {
        await obs.request('CreateInput', { ...base, inputKind, inputSettings });
        return;
      } catch (err) {
        if (err.code === 601) throw err; // already exists — not a kind problem
        lastError = err;
      }
    }
    throw lastError;
  }
  if (source.type === 'color') {
    await obs.request('CreateInput', {
      ...base,
      inputKind: 'color_source_v3',
      inputSettings: {
        color: hexToObsColor(source.color ?? '#101018'),
        width: source.width ?? 1920,
        height: source.height ?? 1080,
        ...(source.settings ?? {}),
      },
    });
    return;
  }
  if (source.type === 'browser') {
    await obs.request('CreateInput', {
      ...base,
      inputKind: 'browser_source',
      inputSettings: { url: source.url, width: source.width ?? 1920, height: source.height ?? 1080, ...(source.settings ?? {}) },
    });
    return;
  }
  if (source.type === 'image') {
    await obs.request('CreateInput', {
      ...base,
      inputKind: 'image_source',
      inputSettings: { file: source.file, ...(source.settings ?? {}) },
    });
  }
}

/**
 * Install a pack into OBS. Existing scenes/sources are skipped, never
 * overwritten. Returns a human-readable report of every step.
 */
export async function installScenePack(obs, pack) {
  const errors = validatePack(pack);
  if (errors.length) throw new Error(`Invalid scene pack "${pack?.name}": ${errors.join('; ')}`);

  const steps = [];
  for (const scene of pack.scenes) {
    try {
      await obs.request('CreateScene', { sceneName: scene.name });
      steps.push(`✓ Created scene "${scene.name}"`);
    } catch (err) {
      if (err.code === 601) steps.push(`• Scene "${scene.name}" already exists — kept as-is`);
      else throw err;
    }
    for (const source of scene.sources ?? []) {
      try {
        await createSource(obs, scene.name, source);
        steps.push(`  ✓ Added ${source.type} source "${source.name}" to "${scene.name}"`);
      } catch (err) {
        if (err.code === 601) steps.push(`  • Source "${source.name}" already exists — skipped`);
        else steps.push(`  ⚠ Could not add source "${source.name}": ${err.message}`);
      }
    }
  }
  return steps;
}
