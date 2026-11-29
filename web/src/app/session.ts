import { useEffect, useState } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInAnonymously, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth } from '../firebase';
import { createDemoFamily } from '../data/api';

const FID_KEY = 'lowercase.fid';
const SEAT_CODE_KEY = 'lowercase.seatCode';

export function useUser(): { user: User | null; ready: boolean } {
  const [user, setUser] = useState<User | null>(auth.currentUser);
  const [ready, setReady] = useState(false);
  useEffect(
    () =>
      onAuthStateChanged(auth, (u) => {
        setUser(u);
        setReady(true);
      }),
    [],
  );
  return { user, ready };
}

export function currentFid(): string | null {
  return localStorage.getItem(FID_KEY);
}

export function rememberFamily(fid: string, seatCode?: string): void {
  localStorage.setItem(FID_KEY, fid);
  if (seatCode) localStorage.setItem(SEAT_CODE_KEY, seatCode);
  else localStorage.removeItem(SEAT_CODE_KEY);
}

export function demoSeatCode(): string | null {
  return localStorage.getItem(SEAT_CODE_KEY);
}

export function forgetFamily(): void {
  localStorage.removeItem(FID_KEY);
  localStorage.removeItem(SEAT_CODE_KEY);
}

/** "Try it as Maya": an anonymous session and a fresh demo family, seeded on the server. */
export async function startDemo(): Promise<string> {
  if (!auth.currentUser) await signInAnonymously(auth);
  const { fid, seatCode } = await createDemoFamily({});
  rememberFamily(fid, seatCode);
  return fid;
}

export async function signInWithGoogle(): Promise<User> {
  const cred = await signInWithPopup(auth, new GoogleAuthProvider());
  return cred.user;
}

export async function leave(): Promise<void> {
  forgetFamily();
  await signOut(auth);
}
