import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeMemo, encodeMemo, formatAmount, generateZip321, memoToText, parseAmount, parseZip321, textToMemo, Zip321Error, type AddressValidator } from './zip321';

type Vector = { id: string; uri: string; lines?: [number, number] };
const { addresses: { S, T, U }, official, derived } = JSON.parse(readFileSync(new URL('../fixtures/zip321.json', import.meta.url), 'utf8')) as { addresses: Record<'S'|'T'|'U', string>; official: Vector[]; derived: Vector[] };
const validate: AddressValidator = (address) => {
  if (![S, T, U].includes(address)) throw new Error('Unknown test fixture address');
  return { normalized: address, isTransparent: address === T };
};
const parse = (u: string) => parseZip321(u, validate).payments;
const rejects = (uri: string, code: string) => expect(() => parse(uri)).toThrow(new Zip321Error(code));
const negatives: Record<string, string> = {
  O03: 'UNSUPPORTED_ASSET', O04: 'MISSING_ADDRESS', O05: 'MISSING_ADDRESS', O06: 'INVALID_PARAMETER',
  O07: 'DUPLICATE_PARAMETER', O08: 'DUPLICATE_PARAMETER', O09: 'INVALID_AMOUNT', O10: 'INVALID_PARAMETER',
  O11: 'INVALID_ADDRESS', O12: 'HIERARCHICAL_URI', O13: 'AMOUNT_ASSET_CONFLICT',
  D02: 'UNKNOWN_REQUIRED_PARAMETER', D04: 'INVALID_AMOUNT', D05: 'INVALID_ADDRESS', D07: 'MEMO_TOO_LONG',
  D08: 'TRANSPARENT_MEMO', D09: 'INVALID_MEMO_BASE64URL', D10: 'DUPLICATE_PARAMETER',
};
describe('ZIP-321 official pinned examples', () => {
  it('retains exact original bytes and every extracted vector', () => {
    const raw = readFileSync(new URL('../fixtures/upstream/zip-0321.rst', import.meta.url));
    expect(createHash('sha256').update(raw).digest('hex')).toBe('0b45f783fadd9b1684119de265283e036cb8967c42c436771dae9e3c059a5bd2');
    const spans = [[333,333],[340,340],[347,350],[367,367],[373,373],[379,379],[386,386],[388,388],[394,394],[395,395],[396,396],[403,403],[411,413]];
    const lines = raw.toString('utf8').split(/\r?\n/);
    expect(official.map((fixture) => fixture.lines)).toEqual(spans);
    expect(official.map(({ uri }) => uri)).toEqual(spans.map(([a,b]) => lines.slice(a-1,b).map(s => s.trim()).join('')));
  });
  it.each(official)('$id', ({id, uri}) => {
    if (id === 'O01') {
      expect(parse(uri)).toEqual([{address:S,amount:100_000_000n,memo:textToMemo('This is a simple memo.'),message:'Thank you for your purchase'}]);
    } else if (id === 'O02') {
      const result = parse(uri);
      expect(result).toHaveLength(2); // protocol-valid, not allowed by single-payment UI
      expect(result[0]).toEqual({address:T, amount:12_345_600_000n});
      expect(result[1]).toEqual({address:S, amount:78_900_000n, memo:textToMemo('This is a unicode memo ✨🦄🏆🎉')});
    } else rejects(uri, negatives[id]); // O03: ZIP example valid; custom assets unsupported here.
  });
});
describe('ZIP-321 derived cases', () => {
  it.each(derived)('$id', ({id, uri}) => {
    if (id === 'D01') {
      const [payment] = parse(uri);
      expect(payment).toEqual({address:U, amount:100_000n, memo:textToMemo('MRL-20261212-A-B')});
      expect(generateZip321(payment, validate)).toBe(uri);
    } else if (id === 'D03') expect(parse(uri)).toEqual(parse(official[0].uri));
    else if (id === 'D06') expect(parse(uri)[0].memo).toEqual(new Uint8Array(512).fill(65));
    else {
      rejects(uri, negatives[id]);
      if (id === 'D05') rejects(derived[0].uri.replace(U, U.slice(0,-1)+'x'), 'INVALID_ADDRESS');
    }
  });
});
describe('ZIP-321 batches', () => {
  const sample = derived[0].uri;
  const fields = new URL(sample).searchParams;
  const amount = fields.get('amount')!;
  const memo = fields.get('memo')!;

  it('keeps unsuffixed and indexed fields separate, including repeated destinations', () => {
    const result = parseZip321(sample + '&memo.1=' + memo + '&address.1=' + U, validate);
    expect(result.parameterIndices).toEqual(['', '1']);
    expect(result.warnings).toEqual(['MULTIPLE_RECIPIENTS']);
    expect(result.payments).toEqual([...parse(sample), { address: U, memo: decodeMemo(memo) }]);
  });
  it('orders sparse indices numerically and retains each recipient’s fields and scheme warning', () => {
    const result = parseZip321(
      'ZCASH:?memo.9999=' + memo + '&amount.2=' + amount + '&address.9999=' + U +
      '&label.2=second&address.2=' + S + '&message.9999=last', validate,
    );
    expect(result.parameterIndices).toEqual(['2', '9999']);
    expect(result.payments).toEqual([
      { address: S, amount: parseAmount(amount), label: 'second' },
      { address: U, memo: decodeMemo(memo), message: 'last' },
    ]);
    expect(result.warnings).toEqual(['NON_LOWERCASE_SCHEME', 'MULTIPLE_RECIPIENTS']);
  });
  it('does not treat a single indexed payment as a batch', () => {
    const result = parseZip321('zcash:?address.7=' + U, validate);
    expect(result.parameterIndices).toEqual(['7']);
    expect(result.warnings).toEqual([]);
  });
  it.each(['0', '01', '10000', '-1'])('rejects invalid index .%s', (index) => {
    rejects(sample + '&address.' + index + '=' + U, 'INVALID_PARAMETER');
  });
  it.each([
    ['memo.2=' + memo, 'MISSING_ADDRESS'],
    ['memo.1=' + memo + '=', 'INVALID_MEMO_BASE64URL'],
    ['amount.1=' + amount + 'e0', 'INVALID_AMOUNT'],
    ['Memo.1=' + memo, 'AMBIGUOUS_PARAMETER_CASE'],
    ['address.1=' + U, 'DUPLICATE_PARAMETER'],
    ['memo.1=' + memo + '&memo.1=' + memo, 'DUPLICATE_PARAMETER'],
    ['req-future.1', 'UNKNOWN_REQUIRED_PARAMETER'],
  ])('rejects the whole batch on %s', (query, code) => {
    rejects(sample + '&address.1=' + U + '&' + query, code);
  });
  it('rejects a memo for a transparent second recipient', () => {
    rejects(sample + '&address.1=' + T + '&memo.1=' + memo, 'TRANSPARENT_MEMO');
  });
});
describe('precision and exact grammar', () => {
  it.each([['.5'], ['1.'], ['+1'], ['-0'], ['1e-8'], ['1,000'], ['1\n'], ['1.000000000']])('rejects amount %j', (s) => {
    expect(() => parseAmount(s)).toThrow('INVALID_AMOUNT');
  });
  it('distinguishes zero transparent outputs from shielded zero and unspecified amounts', () => {
    rejects('zcash:' + T + '?amount=0', 'ZERO_TRANSPARENT_AMOUNT');
    rejects('zcash:' + U + '?address.8=' + T + '&amount.8=00.000', 'ZERO_TRANSPARENT_AMOUNT');
    expect(() => generateZip321({ address: T, amount: 0n }, validate)).toThrow('ZERO_TRANSPARENT_AMOUNT');
    expect(parse(generateZip321({ address: T }, validate))).toEqual([{ address: T }]);
    expect(parse(generateZip321({ address: S, amount: 0n }, validate))).toEqual([{ address: S, amount: 0n }]);
  });
  it('uses exact endpoints and leading decimal zeros', () => {
    expect(parseAmount('0000000.00000001')).toBe(1n);
    expect(parseAmount('20999999.99999999')).toBe(2_099_999_999_999_999n);
    expect(parseAmount('21000000')).toBe(2_100_000_000_000_000n);
    expect(formatAmount(2_099_999_999_999_999n)).toBe('20999999.99999999');
    expect(formatAmount(0n)).toBe('0');
    expect(() => parseAmount('21000000.00000001')).toThrow('AMOUNT_OUT_OF_RANGE');
  });
  it('does not double decode or interpret plus as space', () => {
    const payment = parse('zcash:'+S+'?message=+%2520&label=%C3%A9')[0];
    expect(payment.message).toBe('+%20'); expect(payment.label).toBe('é');
    expect(parse(generateZip321(payment, validate))).toEqual([payment]);
    rejects('zcash:'+S+'?message=%zz', 'INVALID_QUERY_ENCODING');
    rejects('zcash:'+S+'?message=%FF', 'INVALID_QUERY_ENCODING');
  });
  it('rejects primary alias duplicate, unknown optional duplicate, and noncanonical base64 bits', () => {
    rejects('zcash:'+S+'?address='+S, 'DUPLICATE_PARAMETER');
    rejects('zcash:'+S+'?future=1&future=2', 'DUPLICATE_PARAMETER');
    expect(() => decodeMemo('QR')).toThrow('INVALID_MEMO_BASE64URL');
    expect(encodeMemo(decodeMemo('QQ'))).toBe('QQ');
  });
  it('preserves bytes and rejects invalid text rather than repairing it', () => {
    expect(memoToText(textToMemo('\ufeff A '))).toBe('\ufeff A ');
    expect(() => textToMemo('\ud800')).toThrow('INVALID_MEMO_UTF8');
    expect(() => memoToText(new Uint8Array([255]))).toThrow('INVALID_MEMO_UTF8');
  });
});

describe('URI case handling', () => {
  it('accepts an uppercase scheme and reports it as an interoperability note', () => {
    const upper = parseZip321('ZCASH:' + U + '?amount=1', validate);
    expect(upper.payments[0].amount).toBe(100_000_000n);
    expect(upper.warnings).toEqual(['NON_LOWERCASE_SCHEME']);
    expect(parseZip321('zcash:' + U + '?amount=1', validate).warnings).toEqual([]);
    expect(generateZip321({ address: U, amount: 1n }, validate).startsWith('zcash:')).toBe(true);
  });
  it.each(['?AMOUNT=1', '?amount=1&Memo=QQ', '?amount=1&REQ-future=1', '?address.1=' + U + '&Amount.1=1'])(
    'rejects a known parameter name in another case: %s',
    (query) => rejects('zcash:' + U + query, 'AMBIGUOUS_PARAMETER_CASE'),
  );
  it('still ignores unknown optional parameters', () => {
    expect(parse('zcash:' + U + '?amount=1&Foo=bar')[0].amount).toBe(100_000_000n);
  });
});
