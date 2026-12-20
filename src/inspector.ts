import vectors from '../fixtures/zip321.json';
import { parseZip321, memoToText, Zip321Error, type AddressValidator, type Payment } from './zip321';
import { guardInput } from './guard';

const sample = vectors.derived[0].uri;
export const oraclePresets = [
  ['O02 · Multi-Recipient (38B Memo)', vectors.official[1].uri],
  ['F-06 · 0xFF Arbitrary Bytes', 'zcash:' + vectors.addresses.U + '?amount=0.0001&memo=_w'],
  ['F-17 · Ambiguous Amount=1', 'zcash:' + vectors.addresses.S + '?Amount=1'],
] as const;

export const presets = [
  ['Orchard-only Testnet', sample],
  ['Bad address checksum', sample.replace('kjh8?', 'kjhx?')],
  ['513-byte memo', vectors.derived[6].uri],
  ['Transparent with memo', vectors.derived[7].uri],
  ['Unknown required field', vectors.derived[1].uri],
  ['Duplicate parameter', vectors.derived[9].uri],
  ['Base64URL padding', vectors.derived[8].uri],
] as const;

export function checkPolicy(payments: Payment[], requireOrchard: (address: string) => string): string | null {
  if (payments.length !== 1) return 'MULTIPLE_RECIPIENTS';
  const p = payments[0];
  try {
    requireOrchard(p.address);
    if (!p.amount) return 'POSITIVE_AMOUNT_REQUIRED';
    if (!p.memo?.length) return 'MEMO_REQUIRED';
    memoToText(p.memo);
    return null;
  } catch (e) {
    return e instanceof Zip321Error ? e.code : 'UNSUPPORTED_RECEIVER';
  }
}

export function inspect(
  uri: string,
  validate: AddressValidator,
  requireOrchard: (address: string) => string,
) {
  guardInput(uri);
  try {
    const parsed = parseZip321(uri, validate);
    return { ...parsed, error: null, policy: checkPolicy(parsed.payments, requireOrchard) };
  } catch (e) {
    return {
      payments: [],
      parameterIndices: [],
      warnings: [],
      error: e instanceof Zip321Error ? e.code : 'INVALID_URI',
      policy: 'INVALID_REQUEST',
    };
  }
}
