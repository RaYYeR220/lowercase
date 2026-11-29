import defaults from '@lowercase/shared/config/defaults.json';

export type ConfigKey = keyof typeof defaults;

type Reader = (key: ConfigKey) => string | undefined;

let reader: Reader = () => undefined;
const listeners = new Set<() => void>();

/** Remote Config (or a test) plugs in here; bundled defaults answer until it does. */
export function setConfigReader(next: Reader): void {
  reader = next;
  listeners.forEach((l) => l());
}

export function onConfigChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function cfg(key: ConfigKey): string {
  const v = reader(key);
  return v === undefined || v === '' ? defaults[key] : v;
}

export function cfgNum(key: ConfigKey): number {
  const n = Number(cfg(key));
  return Number.isFinite(n) ? n : Number(defaults[key]);
}

export function cfgBool(key: ConfigKey): boolean {
  return cfg(key).trim().toLowerCase() === 'true';
}

/** Fill `{name}` placeholders in a prompt. */
export function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m));
}

export { defaults };
