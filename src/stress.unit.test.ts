import { describe, expect, it } from 'vitest';
import { STRESS_CASES, stressPack } from './stress';
import { generateZip321, parseZip321, textToMemo, type AddressValidator } from './zip321';
import { guardInput } from './guard';
import vectors from '../fixtures/zip321.json';

const { U } = vectors.addresses;
const validate: AddressValidator = (address) => {
  if (address !== U) throw new Error('fixture only');
  return { normalized: address, isTransparent: false };
};

describe('memo stress pack', () => {
  it('has unique ids and memos within the 512-byte limit', () => {
    expect(new Set(STRESS_CASES.map((c) => c.id)).size).toBe(STRESS_CASES.length);
    for (const c of STRESS_CASES) expect(textToMemo(c.memo).length).toBeLessThanOrEqual(512);
    expect(textToMemo(STRESS_CASES.find((c) => c.id === 'max-512-bytes')!.memo)).toHaveLength(512);
  });
  it.each(STRESS_CASES.map((c) => [c.id, c.memo]))('%s round-trips through ZIP-321 byte for byte', (_, memo) => {
    const bytes = textToMemo(memo);
    const uri = generateZip321({ address: U, amount: 10_000n, memo: bytes }, validate);
    expect(() => guardInput(uri)).not.toThrow();
    expect(Array.from(parseZip321(uri, validate).payments[0].memo!)).toEqual(Array.from(bytes));
  });
  it('exports vectors without addresses', () => {
    const pack = stressPack('test');
    const text = JSON.stringify(pack);
    expect(text).not.toContain(U);
    expect(text).not.toMatch(/zcash:u/);
    expect(pack.cases.every((c) => c.zip302 === 'TEXT')).toBe(true);
    expect(pack.cases).toHaveLength(STRESS_CASES.length);
  });
});
