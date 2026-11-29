import type { AIReceipt } from './types';

const MAX = 200;
let items: AIReceipt[] = [];
const listeners = new Set<() => void>();

export const receipts = {
  add(r: Omit<AIReceipt, 'id' | 'at'>): AIReceipt {
    const full: AIReceipt = { ...r, id: crypto.randomUUID(), at: Date.now() };
    items = [full, ...items].slice(0, MAX);
    listeners.forEach((l) => l());
    return full;
  },
  list(): AIReceipt[] {
    return items;
  },
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  clear(): void {
    items = [];
    listeners.forEach((l) => l());
  },
};
