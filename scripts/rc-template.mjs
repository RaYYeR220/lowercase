// Builds firebase/remoteconfig.template.json from shared/config/defaults.json, so the web app,
// the Android app and Remote Config always start from the same values.
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const defaults = JSON.parse(readFileSync(new URL('shared/config/defaults.json', root), 'utf8'));

const GROUPS = {
  Models: (k) => k.startsWith('model_'),
  'Inference modes': (k) => k.startsWith('mode_'),
  Prompts: (k) => k.startsWith('prompt_'),
  Safety: (k) => k === 'threat_lexicon' || k === 'cloud_enabled' || k === 'feature_cooldown_call',
  Tuning: () => true,
};

function valueType(key, value) {
  if (value === 'true' || value === 'false') return 'BOOLEAN';
  if (value !== '' && !Number.isNaN(Number(value)) && !key.startsWith('price_')) return 'NUMBER';
  return 'STRING';
}

const parameterGroups = {};
for (const [key, value] of Object.entries(defaults)) {
  const group = Object.keys(GROUPS).find((g) => GROUPS[g](key));
  parameterGroups[group] ??= { parameters: {} };
  parameterGroups[group].parameters[key] = { defaultValue: { value }, valueType: valueType(key, value) };
}

const out = new URL('firebase/remoteconfig.template.json', root);
writeFileSync(out, JSON.stringify({ parameterGroups }, null, 2) + '\n');
console.log(`wrote ${Object.keys(defaults).length} parameters to firebase/remoteconfig.template.json`);
