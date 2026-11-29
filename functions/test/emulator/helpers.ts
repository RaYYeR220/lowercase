import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export const PROJECT_ID = 'demo-lowercase';
const REGION = 'us-central1';

interface EmulatorConfig {
  emulators: Record<string, { host?: string; port?: number }>;
}

const config = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../firebase.test.json', import.meta.url)), 'utf8'),
) as EmulatorConfig;

function hostOf(name: string): string {
  const e = config.emulators[name];
  if (!e?.port) throw new Error(`emulator ${name} has no port in firebase.test.json`);
  return `${e.host ?? '127.0.0.1'}:${e.port}`;
}

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Emulator tests must run under `firebase emulators:exec` (use `npm test` in functions/).');
}

export function adminDb(): Firestore {
  const app = getApps().find((a) => a.name === 'test') ?? initializeApp({ projectId: PROJECT_ID }, 'test');
  return getFirestore(app);
}

export interface TestUser {
  uid: string;
  idToken: string;
}

async function authSignUp(fields: Record<string, unknown>): Promise<TestUser> {
  const res = await fetch(
    `http://${hostOf('auth')}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...fields, returnSecureToken: true }) },
  );
  if (!res.ok) throw new Error(`signUp failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { localId: string; idToken: string };
  return { uid: body.localId, idToken: body.idToken };
}

/** Creates an anonymous (guest) user in the Auth emulator: enough for the demo, not for a real family. */
export function signUp(): Promise<TestUser> {
  return authSignUp({});
}

/** Creates an email/password user in the Auth emulator (`sign_in_provider: 'password'`). */
export function signUpWithEmail(): Promise<TestUser> {
  const id = Math.random().toString(36).slice(2, 12);
  return authSignUp({ email: `parent-${id}@example.com`, password: `pw-${id}-secret` });
}

export type CallOutcome<T> = { ok: true; data: T } | { ok: false; code: string; message: string };

/** Invokes a callable through the Functions emulator using the callable wire protocol. */
export async function call<T = unknown>(name: string, data: unknown, user?: TestUser): Promise<CallOutcome<T>> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (user) headers.authorization = `Bearer ${user.idToken}`;
  const res = await fetch(`http://${hostOf('functions')}/${PROJECT_ID}/${REGION}/${name}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ data }),
  });
  const body = (await res.json()) as { result?: T; error?: { status: string; message: string } };
  if (body.error) {
    return { ok: false, code: body.error.status.toLowerCase().replace(/_/g, '-'), message: body.error.message };
  }
  return { ok: true, data: body.result as T };
}

export async function expectOk<T>(outcome: Promise<CallOutcome<T>>): Promise<T> {
  const o = await outcome;
  if (!o.ok) throw new Error(`expected success, got ${o.code}: ${o.message}`);
  return o.data;
}

export async function waitFor<T>(probe: () => Promise<T | undefined | null | false>, timeoutMs = 20_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
