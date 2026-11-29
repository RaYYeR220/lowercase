import { initializeApp } from 'firebase/app';
import { getToken, initializeAppCheck, ReCaptchaEnterpriseProvider, type AppCheck } from 'firebase/app-check';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';
import { fetchAndActivate, getRemoteConfig, getValue, onConfigUpdate, activate } from 'firebase/remote-config';
import { AgentPlatformBackend, getAI } from 'firebase/ai';
import { AI_LOCATION, firebaseConfig, RECAPTCHA_SITE_KEY } from './firebase-config';
import { defaults, setConfigReader, type ConfigKey } from './config/rc';

declare global {
  // Read by the App Check SDK before initialisation; only set in local development.
  var FIREBASE_APPCHECK_DEBUG_TOKEN: string | boolean | undefined;
}

if (import.meta.env.DEV && import.meta.env.VITE_APPCHECK_DEBUG_TOKEN) {
  globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN;
}

/** Local development against the Firebase emulators (`npm run dev:emulators`). */
export const usingEmulators = import.meta.env.MODE === 'emulators';

export const app = initializeApp(
  usingEmulators ? { ...firebaseConfig, projectId: 'demo-lowercase', apiKey: 'demo-key', appId: '1:0:web:demo' } : firebaseConfig,
);

export const appCheck: AppCheck | null = usingEmulators
  ? null
  : initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY),
      isTokenAutoRefreshEnabled: true,
    });

// The first reCAPTCHA check in a browser can take several seconds. Running it while the landing page is
// read means "Try it as Maya" and the first AI call do not wait for it.
if (appCheck) {
  const warm = () => void getToken(appCheck).catch(() => undefined);
  if ('requestIdleCallback' in globalThis) requestIdleCallback(warm, { timeout: 2000 });
  else setTimeout(warm, 500);
}

export const auth = getAuth(app);

export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

export const functions = getFunctions(app, 'us-central1');

if (usingEmulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8181);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}

/**
 * Firebase AI Logic on the Gemini API in Vertex AI (Agent Platform), billed to the project's Cloud
 * Billing account under a service-level spend cap, with replay-protected App Check tokens.
 */
export const ai = getAI(app, { backend: new AgentPlatformBackend(AI_LOCATION), useLimitedUseAppCheckTokens: true });

const remoteConfig = getRemoteConfig(app);
remoteConfig.settings.minimumFetchIntervalMillis = import.meta.env.DEV ? 30_000 : 10 * 60_000;
remoteConfig.defaultConfig = { ...defaults };

setConfigReader((key: ConfigKey) => {
  const v = getValue(remoteConfig, key);
  return v.getSource() === 'static' ? undefined : v.asString();
});

export const remoteConfigReady: Promise<void> = usingEmulators
  ? Promise.resolve()
  : fetchAndActivate(remoteConfig)
      .then(() => setConfigReader((key) => getValue(remoteConfig, key).asString()))
      .catch(() => undefined);

if (!usingEmulators) onConfigUpdate(remoteConfig, {
  next: () => {
    void activate(remoteConfig).then(() => setConfigReader((key) => getValue(remoteConfig, key).asString()));
  },
  error: () => undefined,
  complete: () => undefined,
});
