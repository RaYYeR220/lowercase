import { receiptJsonSchema, type ExpenseCategory, type ReceiptResult } from '@lowercase/shared';
import { cfg } from '../../config/rc';
import { runModel } from '../router';
import type { AIResult } from '../types';

const CATEGORIES: ExpenseCategory[] = ['medical', 'school', 'activities', 'clothing', 'food', 'childcare', 'other'];

/** Downscale to at most 1024px and re-encode as JPEG; drops EXIF (location, device) on the way. */
export async function prepareImage(file: Blob): Promise<{ mimeType: 'image/jpeg'; base64: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { mimeType: 'image/jpeg', base64: btoa(binary) };
}

export function normaliseReceipt(raw: unknown): ReceiptResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const amount = typeof o.amount === 'number' && Number.isFinite(o.amount) && o.amount > 0 ? Math.round(o.amount * 100) / 100 : null;
  const date = typeof o.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : null;
  const category = CATEGORIES.includes(o.category as ExpenseCategory) ? (o.category as ExpenseCategory) : 'other';
  return {
    amount,
    currency: typeof o.currency === 'string' && /^[A-Z]{3}$/.test(o.currency) ? o.currency : 'USD',
    merchant: typeof o.merchant === 'string' && o.merchant.trim() ? o.merchant.trim().slice(0, 200) : null,
    date,
    category,
  };
}

/** Receipt photo → expense fields. Prefers the on-device model, so the photo stays on the device. */
export async function readReceipt(image: { mimeType: 'image/jpeg' | 'image/png'; base64: string }): Promise<AIResult<ReceiptResult>> {
  const r = await runModel<unknown>(
    {
      feature: 'receipt',
      modeKey: 'mode_receipt',
      modelKey: 'model_main',
      system: cfg('prompt_receipt'),
      schema: receiptJsonSchema,
      image,
      maxOutputTokens: 300,
      uploadDescription: 'the receipt photo (resized, location data removed)',
    },
    'Read this receipt.',
  );
  return { ...r, data: normaliseReceipt(r.data) };
}
