import { describe, expect, it } from 'vitest';
import { classifyMemo, MEMO_KIND_LABEL } from './zip302';

const bytes = (...b: number[]) => Uint8Array.from(b);
const pad = (b: Uint8Array) => {
  const out = new Uint8Array(512);
  out.set(b);
  return out;
};

describe('ZIP-302 memo classification', () => {
  it('reads text up to the last non-zero byte, as librustzcash does', () => {
    expect(classifyMemo(new TextEncoder().encode('Сәлем'))).toMatchObject({ kind: 'TEXT', text: 'Сәлем' });
    expect(classifyMemo(bytes(0x41, 0x42, 0, 0))).toMatchObject({ kind: 'TEXT', text: 'AB', strippedZeros: 2 });
    expect(classifyMemo(pad(bytes(0x41)))).toMatchObject({ kind: 'TEXT', text: 'A', strippedZeros: 511 });
    expect(classifyMemo(new Uint8Array())).toMatchObject({ kind: 'TEXT', text: '' });
  });
  it.each([
    [bytes(0xf5), 'PRIVATE_USE'],
    [bytes(0xf5, 1), 'PRIVATE_USE'],
    [bytes(0xf6), 'EMPTY'],
    [pad(bytes(0xf6)), 'EMPTY'],
    [bytes(0xf6, 1), 'RESERVED'],
    [bytes(0xf7), 'RESERVED'],
    [bytes(0xfe, 0), 'RESERVED'],
    [bytes(0xff, 1, 2, 3), 'ARBITRARY'],
    [bytes(0xc3), 'INVALID_TEXT'],
    [bytes(0xf4, 0x80), 'INVALID_TEXT'],
  ])('lead byte %#', (memo, kind) => {
    expect(classifyMemo(memo).kind).toBe(kind);
  });
  it('distinguishes 0xF5 legacy/private-use from no-memo, future ZIPs, and arbitrary data labels', () => {
    expect(MEMO_KIND_LABEL.PRIVATE_USE).toBe('Legacy / private use (0xF5)');
    expect(MEMO_KIND_LABEL.EMPTY).toBe('Empty memo (0xF6)');
    expect(MEMO_KIND_LABEL.RESERVED).toBe('Future format (0xF7–0xFE or non-zero 0xF6)');
    expect(MEMO_KIND_LABEL.ARBITRARY).toBe('Arbitrary data (0xFF)');
  });
  it('refuses more than 512 bytes', () => {
    expect(() => classifyMemo(new Uint8Array(513))).toThrow('MEMO_TOO_LONG');
  });
});
