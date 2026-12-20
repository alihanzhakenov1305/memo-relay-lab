import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import assert from 'node:assert/strict';
import test from 'node:test';
import fixtures from '../../fixtures/zip321.json' with { type: 'json' };
import {
  differences, normalizeRust, sdkParsers, loadOracle, runMrl, runShieldedZecCheckout as checkout, runZcashZip321, runZlabsZip321 as labs,
} from './parsers.mjs';

const parse = await loadOracle();
const { S, T, U } = fixtures.addresses;
const request = query => 'zcash:' + S + '?' + query;

test('checks every network, including later recipients, without partial payments', () => {
  const main = 't1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs';
  assert.equal(parse('zcash:' + main, 'mainnet').accepted, true);
  assert.equal(parse('zcash:' + U, 'mainnet').errorKind, 'NetworkMismatch');
  const mismatch = parse(request('address.9=' + main));
  assert.equal(mismatch.errorKind, 'NetworkMismatch');
  assert.deepEqual(mismatch.payments, []);
  assert.equal(parse('zcash:' + main, 'other').errorKind, 'InvalidNetwork');
});

test('sparse indices retain amounts, explicit NULs and UTF-8 status', () => {
  const uri = 'zcash:?memo.9=_wA&address.9=' + U.toUpperCase() + '&amount.9=0.29&address.2=' + S + '&memo.2=QQAA';
  const [a, b] = parse(uri).payments;
  assert.deepEqual([a.index, a.amountZatoshi, a.memoHex, a.utf8Valid, a.displayText], [2, null, '410000', true, 'A']);
  assert.deepEqual([b.index, b.address, b.amountZatoshi, b.memoHex, b.utf8Valid, b.zip302Kind],
    [9, U, '29000000', 'ff00', false, 'ARBITRARY']);
  assert.equal(parse(request('memo=')).payments[0].memoHex, '');
  assert.equal(parse(request('amount=1')).payments[0].memoHex, null);
});

test('exact decimal conversion and upper bound', () => {
  for (const [value, zats] of [['0.1', '10000000'], ['0.29', '29000000'], ['19.99999999', '1999999999'],
    ['0021000000', '2100000000000000']]) {
    const uri = request('amount=' + value);
    assert.equal(parse(uri).payments[0].amountZatoshi, zats);
    for (const parser of [runMrl, runZcashZip321, labs, checkout]) assert.equal(parser(uri).amount, zats);
  }
  const uri = request('amount=21000000.00000001');
  assert.equal(labs(uri).amount, '2100000000000001');
  for (const parser of [parse, runMrl, runZcashZip321, checkout]) assert.equal(parser(uri).accepted, false);
});

test('explicit transparent zero rejected by the Lab and Rust', () => {
  const uri = 'zcash:' + T + '?amount=0';
  assert.equal(parse(uri).errorKind, 'ZeroValuedTransparentOutput');
  assert.equal(runMrl(uri).accepted, false);
  assert.ok(labs(uri).accepted && checkout(uri).accepted);
});

test('zero-prefixed index associates an amount with a different spelling of the index', () => {
  const uri = 'zcash:?address.1=' + T + '&amount.01=1';
  assert.equal(parse(uri).accepted, false);
  assert.deepEqual(labs(uri).payments.map(p => [p.index, p.recipient, p.amount]), [[1, T, '100000000']]);
  assert.equal(parse(request('amount=1&amount=99')).errorKind, 'DuplicateParameter');
  assert.equal(parse(request('memo.1=QQ')).errorKind, 'RecipientMissing');
});

test('typed fields cannot be percent encoded', () => {
  for (const q of ['amount=%31', 'memo=%51Q', 'memo=%26', 'memo=%3D']) {
    assert.equal(parse(request(q)).accepted, false);
    assert.equal(labs(request(q)).accepted, true);
  }
  assert.equal(labs(request('amount=%31')).amount, '100000000');
  assert.equal(labs(request('memo=%51Q')).rawBytesHex, '41');
});

test('amount key case changes the requested value across parsers', () => {
  const uri = request('Amount=1');
  assert.equal(parse(uri).payments[0].amountZatoshi, null);
  for (const parser of [checkout, labs]) {
    const mixed = parser(uri);
    assert.equal(mixed.accepted, true);
    assert.equal(mixed.amount, null);
  }
  assert.equal(runZcashZip321(uri).amount, '100000000');
  const control = request('amount=1');
  assert.equal(parse(control).payments[0].amountZatoshi, '100000000');
  for (const parser of [runMrl, checkout, labs, runZcashZip321])
    assert.equal(parser(control).amount, '100000000');
  assert.match(runMrl(uri).error, /AMBIGUOUS_PARAMETER_CASE/);
});

test('standard alphabet and impossible Base64URL length pass through the Z-Labs parser', () => {
  for (const m of ['+w', '/w', 'A']) {
    const uri = request('memo=' + m);
    assert.equal(parse(uri).accepted, false);
    assert.equal(labs(uri).memoEncoded, m);
  }
});

test('unused Base64URL bits permit aliases for identical memo bytes', () => {
  const uri = request('memo=QR');
  assert.equal(parse(uri).accepted, false);
  assert.equal(parse(request('memo=QQ')).payments[0].memoHex, '41');
  for (const parser of [checkout, labs]) assert.equal(parser(uri).rawBytesHex, '41');
});

test('non-text markers and invalid UTF-8 remain distinct in Rust', () => {
  for (const [memo, kind] of [['9Q', 'RESERVED'], ['9g', 'EMPTY'], ['9gE', 'RESERVED'], ['wA', 'INVALID_TEXT']]) {
    const uri = request('memo=' + memo);
    assert.equal(parse(uri).payments[0].zip302Kind, kind);
    assert.equal(checkout(uri).accepted, false);
    assert.match(labs(uri).displayText, /\uFFFD/);
  }
});

test('malformed escape triggers a native URIError in Z-Labs but passes Rust', () => {
  const uri = request('label=%');
  assert.equal(parse(uri).accepted, true);
  assert.equal(labs(uri).exception, 'URIError');
  assert.match(runMrl(uri).error, /INVALID_QUERY_ENCODING/);
  for (const parser of [checkout, runZcashZip321]) assert.equal(parser(uri).accepted, false);
  for (const parser of [parse, runMrl, labs, checkout, runZcashZip321])
    assert.equal(parser(request('label=%25')).accepted, true);
});

test('optional parameters and empty query components', () => {
  for (const q of ['x', '&', '&x=', 'x=&']) {
    const uri = request(q);
    assert.equal(parse(uri).errorKind, 'ParseError');
    assert.equal(runMrl(uri).accepted, true);
    assert.equal(runZcashZip321(uri).accepted, true);
  }
  for (const q of ['', 'x=']) {
    assert.equal(parse(request(q)).accepted, true);
    assert.equal(runMrl(request(q)).accepted, true);
  }
  assert.equal(labs(request('x')).accepted, false);
  assert.equal(checkout(request('&')).accepted, false);
});

// Use the actual fields returned by each entry point to distinguish single-
// payment scope from validation and from the adapter's unit conversion.
const siwz = sdkParsers['@siwz/core'];
const cicero = sdkParsers['@cicero-zcash/core'];
const zns = sdkParsers['zcashname-sdk'];
const sdks = Object.values(sdkParsers);

test('O02 returns no typed recipients in the three single-payment SDKs', () => {
  const uri = fixtures.official.find(v => v.id === 'O02').uri;
  const payments = parse(uri).payments;
  assert.deepEqual(payments.map(p => p.index), [0, 1]);
  assert.equal(payments[1].memoHex.length / 2, 38);
  assert.match(siwz(uri).error, /INVALID_ADDRESS/);
  for (const fn of [cicero, zns]) {
    const result = fn(uri);
    assert.equal(result.sdkFields.address, '');
    assert.equal(result.sdkFields.amount, '123.456');
    assert.deepEqual(differences(normalizeRust(parse(uri)), result), ['empty-address']);
  }
});

test('F-18 lead plus indexed recipient returns one typed payment', () => {
  const uri = request('amount=1&address.1=' + T + '&amount.1=2');
  assert.deepEqual(parse(uri).payments.map(p => p.amountZatoshi), ['100000000', '200000000']);
  for (const fn of sdks) {
    const r = fn(uri);
    assert.equal(r.sdkFields.address, S);
    assert.equal(r.sdkFields.amount, '1');
    assert.deepEqual(differences(normalizeRust(parse(uri)), r), ['indices']);
  }
  assert.deepEqual(siwz(uri).sdkFields.unknown, { 'address.1': T, 'amount.1': '2' });
  assert.deepEqual(Object.keys(cicero(uri).sdkFields).sort(), ['address', 'amount', 'rawUri']);
  assert.deepEqual(Object.keys(zns(uri).sdkFields).sort(), ['address', 'amount', 'memoDecoded', 'memoRaw']);
});

test('F-19 duplicate amounts select opposite values', () => {
  const uri = request('amount=1&amount=99');
  assert.equal(parse(uri).errorKind, 'DuplicateParameter');
  assert.equal(siwz(uri).sdkFields.amount, '99');
  assert.equal(cicero(uri).sdkFields.amount, '1');
  assert.equal(zns(uri).sdkFields.amount, '1');
});

test('F-20 required extensions do not stop component extraction', () => {
  const uri = request('req-x=1');
  assert.equal(parse(uri).accepted, false);
  for (const fn of sdks) assert.equal(fn(uri).sdkFields.address, S);
  assert.equal(siwz(uri).sdkFields.unknown['req-x'], '1');
});

test('F-21 SIWZ checks normalized decimal syntax and rejects a legal leading zero', () => {
  for (const [value, returned] of [['1.', '1'], ['+1', '1'], ['0.000000010', '0.00000001']]) {
    const uri = request('amount=' + value);
    assert.equal(parse(uri).accepted, false);
    assert.equal(siwz(uri).sdkFields.amount, returned);
  }
  const uri = request('amount=01');
  assert.equal(parse(uri).payments[0].amountZatoshi, '100000000');
  assert.equal(siwz(uri).accepted, false);
  for (const fn of [cicero, zns]) assert.equal(fn(request('amount=1e-5')).sdkFields.amount, '1e-5');
});

test('F-22 SIWZ accepts mixed-case Sapling and Unified but verifies the checksum', () => {
  for (const addr of [S, U]) {
    const uri = 'zcash:' + addr[0].toUpperCase() + addr.slice(1);
    assert.equal(parse(uri).accepted, false);
    assert.equal(siwz(uri).accepted, true);
    assert.equal(siwz('zcash:' + addr.slice(0, -1) + 'q').accepted, false);
  }
});

test('F-06 binary memo returns replacement text and only ZNS returns its encoding', () => {
  const uri = 'zcash:' + U + '?amount=0.0001&memo=_w';
  assert.equal(parse(uri).payments[0].zip302Kind, 'ARBITRARY');
  for (const fn of sdks) assert.equal(fn(uri).displayText, '\uFFFD');
  for (const fn of [siwz, cicero]) assert.equal(fn(uri).rawBytesHex, null);
  assert.equal(zns(uri).sdkFields.memoRaw, '_w');
  assert.equal(zns(uri).rawBytesHex, 'ff');
});

test('F-11 each SDK returns amounts beyond the ceiling without rounding', () => {
  for (const amount of ['21000001', '21000000.00000001']) {
    const uri = request('amount=' + amount);
    assert.equal(parse(uri).accepted, false);
    for (const fn of sdks) assert.equal(fn(uri).sdkFields.amount, amount);
  }
});

test('F-17 mixed-case Amount is untyped in each SDK', () => {
  const uri = request('Amount=1');
  assert.equal(siwz(uri).sdkFields.unknown.Amount, '1');
  assert.equal(cicero(uri).sdkFields.amount, undefined);
  assert.equal(zns(uri).sdkFields.amount, '');
  for (const fn of sdks) {
    assert.equal(fn(uri).amount, null);
    assert.equal(fn(request('amount=1')).amount, '100000000');
  }
});

test('shipped WASM has no host directories or absolute Rust source names', () => {
  const wasm = readFileSync(new URL('../../wasm/zip321-oracle/pkg/zip321_oracle_bg.wasm', import.meta.url));
  assert.ok(WebAssembly.validate(wasm));
  assert.doesNotMatch(wasm.toString('latin1'), /[a-z]:[\\/]|\/(?:home|root|users|mnt|tmp|private|var|opt|usr|build|runner|rustc|cargo)\/|\.cargo[/\\]|registry[/\\]src/i);
  const sources = wasm.toString('latin1').match(/[A-Za-z0-9_:./\\-]+\.rs\b/g) ?? [];
  assert.ok(sources.length > 0, 'expected Rust source locations in panic messages');
  for (const source of sources) assert.match(source, /^(?:deps|stdlib|oracle|toolchain)\//);
  for (const root of [process.cwd(), homedir()]) assert.equal(wasm.includes(root), false);
});
