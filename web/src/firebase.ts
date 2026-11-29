import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAuth } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
import { getFunctions } from 'firebase/functions';
import { fetchAndActivate, getRemoteConfig, getValue, onConfigUpdate, activate } from 'firebase/remote-config';
import { getAI, GoogleAIBackend } from 'firebase/ai';
import { firebaseConfig, RECAPTCHA_SITE_KEY } from './firebase-config';
import { defaults, setConfigReader, type ConfigKey } from './config/rc';

declare global {
  // Read by the App Check SDK before initialisation; only set in local development.
  var FIREBASE_APPCHECK_DEBUG_TOKEN: string | boolean | undefined;
}

if (import.meta.env.DEV && import.meta.env.VITE_APPCHECK_DEBUG_TOKEN) {
  globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN;
}

export const app = initializeApp(firebaseConfig);

export const appCheck = initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY),
  isTokenAutoRefreshEnabled: true,
});

export const auth = getAuth(app);

export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

export const functions = getFunctions(app, 'us-central1');

/** Firebase AI Logic, Gemini Developer API backend, with replay-protected App Check tokens. */
export const ai = getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true });

const remoteConfig = getRemoteConfig(app);
remoteConfig.settings.minimumFetchIntervalMillis = import.meta.env.DEV ? 30_000 : 10 * 60_000;
remoteConfig.defaultConfig = { ...defaults };

setConfigReader((key: ConfigKey) => {
  const v = getValue(remoteConfig, key);
  return v.getSource() === 'static' ? undefined : v.asString();
});

export const remoteConfigReady: Promise<void> = fetchAndActivate(remoteConfig)
  .then(() => setConfigReader((key) => getValue(remoteConfig, key).asString()))
  .catch(() => undefined);

onConfigUpdate(remoteConfig, {
  next: () => {
    void activate(remoteConfig).then(() => setConfigReader((key) => getValue(remoteConfig, key).asString()));
  },
  error: () => undefined,
  complete: () => undefined,
});
