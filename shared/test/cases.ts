export interface Case<I, E> {
  name: string;
  input: I;
  expected: E;
}

export interface Throws {
  throws: true;
}

export const cases = <I, E>(json: unknown): Case<I, E>[] => json as Case<I, E>[];

export const throws = (expected: unknown): expected is Throws =>
  typeof expected === 'object' && expected !== null && 'throws' in expected;
