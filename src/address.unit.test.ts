import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ORCHARD_TEST_FIXTURE, receiverSummary, requireOrchardTestnet, validZipAddress } from './address';

const { addresses } = JSON.parse(
  readFileSync(new URL('../fixtures/zip321.json', import.meta.url), 'utf8'),
) as { addresses: { S: string; T: string; U: string } };

describe('address validation and F-10 UA case handling', () => {
  it('accepts a valid lowercase Unified Address', () => {
    expect(validZipAddress(ORCHARD_TEST_FIXTURE)).toEqual({
      normalized: ORCHARD_TEST_FIXTURE,
      isTransparent: false,
    });
    expect(requireOrchardTestnet(ORCHARD_TEST_FIXTURE)).toBe(ORCHARD_TEST_FIXTURE);
    expect(receiverSummary(ORCHARD_TEST_FIXTURE)).toEqual({
      type: 'unified',
      receivers: ['orchard'],
      orchardOnly: true,
    });
  });

  it('accepts a valid all-uppercase Testnet Unified Address and normalizes to lowercase', () => {
    const upper = ORCHARD_TEST_FIXTURE.toUpperCase();
    expect(upper.startsWith('UTEST1')).toBe(true);
    expect(validZipAddress(upper)).toEqual({
      normalized: ORCHARD_TEST_FIXTURE,
      isTransparent: false,
    });
    expect(requireOrchardTestnet(upper)).toBe(ORCHARD_TEST_FIXTURE);
    expect(receiverSummary(upper)).toEqual({
      type: 'unified',
      receivers: ['orchard'],
      orchardOnly: true,
    });
  });

  it.each([
    ['uppercase HRP with lowercase body', 'UTEST1' + ORCHARD_TEST_FIXTURE.slice(6)],
    ['lowercase HRP with uppercase body', 'utest1' + ORCHARD_TEST_FIXTURE.slice(6).toUpperCase()],
    ['mixed HRP', 'UTest1' + ORCHARD_TEST_FIXTURE.slice(6)],
    ['single flipped character in body', ORCHARD_TEST_FIXTURE.slice(0, -2) + 'H' + ORCHARD_TEST_FIXTURE.slice(-1)],
    ['mixed-case mainnet UA prefix', 'U1' + 'Q'.repeat(20) + 'a'.repeat(20)],
  ])('strictly rejects mixed-case Bech32m UA (%s)', (_label, mixed) => {
    expect(() => validZipAddress(mixed)).toThrow('INVALID_ADDRESS');
    expect(() => requireOrchardTestnet(mixed)).toThrow('INVALID_ADDRESS');
  });

  it('normalizes an all-uppercase Sapling address without admitting it to the Orchard workbench', () => {
    const upper = addresses.S.toUpperCase();
    expect(validZipAddress(upper)).toEqual({ normalized: addresses.S, isTransparent: false });
    expect(receiverSummary(upper).type).toBe('sapling');
    expect(() => requireOrchardTestnet(upper)).toThrow('NOT_ORCHARD_TESTNET');
  });

  it('rejects mixed-case Sapling and a bad all-uppercase Sapling checksum', () => {
    const upper = addresses.S.toUpperCase();
    expect(() => validZipAddress('Z' + addresses.S.slice(1))).toThrow('INVALID_ADDRESS');
    expect(() => validZipAddress(upper.slice(0, -1) + 'Q')).toThrow('INVALID_ADDRESS');
  });

  it('still rejects all-uppercase UAs with invalid Bech32m checksums', () => {
    const badTestnet = ORCHARD_TEST_FIXTURE.slice(0, -1).toUpperCase() + 'X';
    expect(() => validZipAddress(badTestnet)).toThrow('INVALID_ADDRESS');
    expect(() => validZipAddress('U1' + 'Q'.repeat(100))).toThrow('INVALID_ADDRESS');
  });

  it('preserves strict Base58 case-sensitivity for transparent and Sprout addresses', () => {
    const validTransparent = addresses.T;
    expect(validTransparent.startsWith('tm')).toBe(true);
    expect(validZipAddress(validTransparent)).toEqual({
      normalized: validTransparent,
      isTransparent: true,
    });
    expect(() => validZipAddress(validTransparent.toUpperCase())).toThrow('INVALID_ADDRESS');
    expect(() => validZipAddress(validTransparent.toLowerCase())).toThrow('INVALID_ADDRESS');

    for (const prefix of ['t1', 't3', 'tm', 't2', 'zc', 'zt']) {
      const sample = prefix + 'A'.repeat(32);
      expect(() => validZipAddress(sample)).toThrow('INVALID_ADDRESS');
      expect(() => validZipAddress(sample.toUpperCase())).toThrow('INVALID_ADDRESS');
    }
  });
});
