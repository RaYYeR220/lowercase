import { vi } from 'vitest';

/** A scripted stand-in for GenerativeModel used by the AI layer tests. */
export interface FakeReply {
  text: string;
  source?: 'on_device' | 'in_cloud';
  throws?: Error;
  usage?: { promptTokenCount: number; candidatesTokenCount: number; thoughtsTokenCount?: number; totalTokenCount: number };
}

export const calls: { mode: string; prompt: unknown; params: Record<string, unknown>; options?: Record<string, unknown> }[] = [];
let script: FakeReply[] = [];

export function queue(...replies: FakeReply[]): void {
  script.push(...replies);
}

export function resetFake(): void {
  calls.length = 0;
  script = [];
}

export function fakeGetGenerativeModel(_ai: unknown, params: Record<string, unknown>, options?: Record<string, unknown>) {
  const mode = String(params.mode);
  const respond = async (prompt: unknown) => {
    calls.push({ mode, prompt, params, options });
    const next = script.shift() ?? { text: '{}' };
    if (next.throws) throw next.throws;
    return {
      response: {
        text: () => next.text,
        inferenceSource: next.source ?? (mode === 'only_on_device' ? 'on_device' : 'in_cloud'),
        usageMetadata: next.usage,
        functionCalls: () => undefined,
      },
    };
  };
  return {
    generateContent: vi.fn(respond),
    startChat: () => ({ sendMessage: vi.fn(respond) }),
  };
}
