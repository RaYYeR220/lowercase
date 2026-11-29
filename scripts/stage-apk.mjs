// Copies the Android debug build into the hosting output, so the deployed site serves it at
// /android/lowercase-<version>-judge.apk. Does nothing when there is no local Android build.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const apk = join(root, 'android/app/build/outputs/apk/debug/app-debug.apk');
if (!existsSync(apk)) {
  console.log('stage-apk: no Android debug build, skipping');
  process.exit(0);
}
const gradle = readFileSync(join(root, 'android/app/build.gradle.kts'), 'utf8');
const version = gradle.match(/versionName\s*=\s*"([^"]+)"/)?.[1] ?? 'dev';
const out = join(root, 'web/dist/android');
mkdirSync(out, { recursive: true });
copyFileSync(apk, join(out, `lowercase-${version}-judge.apk`));
console.log(`stage-apk: web/dist/android/lowercase-${version}-judge.apk`);
