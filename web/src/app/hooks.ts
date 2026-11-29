import { useEffect, useState, useSyncExternalStore } from 'react';
import { onDeviceStatus, onStatusChange } from '../ai/availability';
import { receipts } from '../ai/receipts';
import { getOverride, onOverrideChange } from '../ai/router';
import { onWarmChange, warmState, warmUpDevice } from '../ai/warmup';
import { onConfigChange } from '../config/rc';
import type { DeviceStatus } from '../ai/types';

export function useDeviceStatus(): DeviceStatus | null {
  const [s, setS] = useState<DeviceStatus | null>(null);
  useEffect(() => {
    let alive = true;
    void onDeviceStatus().then((v) => alive && setS(v));
    const off = onStatusChange(setS);
    const t = setInterval(() => void onDeviceStatus().then((v) => alive && setS(v)), 15_000);
    return () => {
      alive = false;
      off();
      clearInterval(t);
    };
  }, []);
  return s;
}

/** Starts the background warm-up once and reports its state. */
export function useWarmUp() {
  const st = useSyncExternalStore(onWarmChange, warmState, warmState);
  useEffect(() => {
    void warmUpDevice();
  }, []);
  return st;
}

let receiptsSnapshot = receipts.list();
receipts.subscribe(() => {
  receiptsSnapshot = receipts.list();
});
export function useReceipts() {
  return useSyncExternalStore(receipts.subscribe, () => receiptsSnapshot);
}

export function useOverride() {
  return useSyncExternalStore(onOverrideChange, getOverride);
}

let configVersion = 0;
onConfigChange(() => {
  configVersion++;
});
/** Re-renders when Remote Config activates new values. */
export function useConfigVersion() {
  return useSyncExternalStore(onConfigChange, () => configVersion);
}

export function useOnline(): boolean {
  const [on, setOn] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const up = () => setOn(true);
    const down = () => setOn(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return on;
}
