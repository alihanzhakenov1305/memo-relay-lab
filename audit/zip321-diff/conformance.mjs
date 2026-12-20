import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { isUtf8 } from 'node:buffer';
import { count, defaultSeed, generate } from './generate.mjs';
import {
  comparableRecipient, loadOracle, normalizeRust, runMrl, runShieldedZecCheckout,
  runZcashZip321, runZlabsZip321,
} from './parsers.mjs';

const seed = Number(process.argv.find(x => x.startsWith('--seed='))?.slice(7) ?? defaultSeed);
assert.ok(Number.isInteger(seed) && seed > 0 && seed <= 0xffffffff, 'Use a nonzero uint32 seed');
const oracle = await loadOracle();
const parsers = {
  'memo-relay-lab': runMrl,
  'zcash-zip321': runZcashZip321,
  'shielded-zec-checkout': runShieldedZecCheckout,
  '@z-labs/zip321': runZlabsZip321,
};

function differences(ref, actual) {
  if (actual.exception) return ['exception/' + actual.exception];
  if (ref.accepted !== actual.accepted) return [ref.accepted ? 'rejected' : 'accepted'];
  if (!ref.accepted) return [];
  const byIndex = new Map(actual.payments.map(p => [p.index, p]));
  const diffs = new Set();
  if (actual.payments.length !== ref.payments.length || byIndex.size !== ref.payments.length)
    diffs.add('indices');
  for (const p of ref.payments) {
    const other = byIndex.get(p.index);
    if (!other) {
      diffs.add('indices');
      continue;
    }
    if (comparableRecipient(other.recipient) !== p.recipient) diffs.add('recipient');
    if (other.amount !== p.amount) diffs.add('amount');
    if (other.memoBytesHex !== p.memoBytesHex) diffs.add('raw-bytes');
    if (other.memoPaddedHex !== p.memoPaddedHex) diffs.add('padded-bytes');
    if (other.memoText !== p.memoText) diffs.add('text');
    if (other.memoKind !== null && other.memoKind !== p.memoKind) diffs.add('classification');
  }
  return [...diffs];
}

// Check the JSON boundary independently of all four comparison adapters.
function assertWire(uri, rust) {
  assert.equal(rust.accepted, rust.errorKind === null);
  if (!rust.accepted) return assert.equal(rust.payments.length, 0);
  const pairs = (uri.split('?')[1] ?? '').split('&').map(pair => pair.split('='));
  const params = new Map(pairs);
  let previous = -1;
  for (const payment of rust.payments) {
    const { index, memoEncoded, memoHex, utf8Valid, amountZatoshi } = payment;
    assert.ok(index > previous && index <= 9999);
    previous = index;
    const suffix = index === 0 ? '' : '.' + index;
    const amount = params.get('amount' + suffix);
    if (amount === undefined) assert.equal(amountZatoshi, null);
    else {
      const [whole, fraction = ''] = amount.split('.');
      const zats = BigInt(whole + fraction.padEnd(8, '0'));
      assert.equal(amountZatoshi, zats.toString());
      assert.ok(zats <= 2100000000000000n);
    }
    assert.equal(memoEncoded, params.get('memo' + suffix) ?? null);
    if (memoEncoded === null) {
      assert.equal(memoHex, null);
      assert.equal(utf8Valid, null);
    } else {
      const bytes = Buffer.from(memoEncoded, 'base64url');
      assert.ok(bytes.length <= 512);
      assert.equal(memoHex, bytes.toString('hex'));
      assert.equal(utf8Valid, isUtf8(bytes));
    }
  }
}

function evaluate(uri) {
  const rust = oracle(uri);
  assertWire(uri, rust);
  const ref = normalizeRust(rust);
  const results = {};
  const differencesByParser = {};
  for (const [name, parse] of Object.entries(parsers)) {
    const result = parse(uri);
    results[name] = result;
    const diff = differences(ref, result);
    if (diff.length) differencesByParser[name] = diff;
  }
  // Fingerprint full live outputs, including rejections and every indexed field.
  const hash = createHash('sha256').update(JSON.stringify([uri, rust, results])).digest('hex');
  return { hash, differencesByParser };
}

// Different inputs can expose the same implementation decision. Retain the
// specific mutation and field within each cause so byte and text never merge.
function cause({ rule, parser, field }) {
  if (['zero-index', 'padded-index'].includes(rule)) return 'Index grammar allows initial zero';
  if (['escaped-amount', 'escaped-base64', 'escaped-memo'].includes(rule))
    return 'Percent decoding applied to typed fields';
  if (['standard-plus', 'standard-slash', 'padding', 'invalid-length'].includes(rule))
    return 'Memo decode failure swallowed';
  if (rule === 'nonzero-pad-bits') return 'Unused Base64URL bits ignored';
  if (rule === 'long-address' || /-(mixed|checksum)$/.test(rule)) return 'Address validation omitted';
  if (field === 'classification') return 'Private-use vs reserved ZIP-302 marker';
  if (['arbitrary', 'private-use', 'reserved', 'empty-marker', 'invalid-utf8'].includes(rule))
    return parser === 'shielded-zec-checkout' ? 'Fatal UTF-8 decoding required' : 'Lossy UTF-8 decoding';
  if (field === 'exception/URIError') return 'Uncaught decodeURIComponent error';
  return {
    'over-limit': 'Missing 21 million ZEC ceiling',
    'zero-transparent': 'Zero amount allowed on transparent outputs',
    'parameter-case': 'Case-sensitive vs folded payment keys',
    'missing-address': 'Unpaired indexed parameters',
    required: 'Unknown required parameter treated as optional',
    'optional-flag': 'Rust requires equals on optional parameters',
    'empty-pair': 'Rust rejects empty query components',
    'bad-escape': 'Rust leaves malformed percent escapes literal',
    oversize: 'Missing memo length bound',
    'trailing-nul': 'Text includes trailing padding',
    bom: 'BOM stripped during text decoding',
  }[rule] ?? rule;
}

const groups = new Map();
const hashes = [];
const totals = Object.fromEntries(Object.keys(parsers).map(name => [name, 0]));
let differing = 0;
for (const { uri, rule, minimal } of generate(seed)) {
  const { hash, differencesByParser } = evaluate(uri);
  hashes.push(hash);
  if (Object.keys(differencesByParser).length) differing++;
  for (const [parser, diffs] of Object.entries(differencesByParser)) {
    totals[parser]++;
    for (const field of diffs) {
      const key = [rule, parser, field].join('/');
      if (!groups.has(key)) groups.set(key, { rule, parser, field, hits: 0, uri, minimal });
      const group = groups.get(key);
      group.hits++;
      if (uri.length < group.uri.length) group.uri = uri;
    }
  }
}
assert.equal(hashes.length, count);
assert.equal(new Set(hashes).size, count);
console.log({ seed, count, differing, totals });

// Simplify the generated context first. Then delete each nonessential query
// pair to a fixed point, always retesting the same parser and field live.
function reduce({ rule, parser, field, minimal, uri }) {
  const reproduces = candidate => differences(normalizeRust(oracle(candidate)), parsers[parser](candidate)).includes(field);
  if (minimal && minimal.length <= uri.length && reproduces(minimal)) uri = minimal;
  const [head, query] = uri.split('?');
  const parts = query === undefined ? [] : query.split('&');
  for (let i = 0; i < parts.length;) {
    const rest = parts.toSpliced(i, 1);
    const candidate = head + (rest.length ? '?' + rest.join('&') : '');
    // Preserve a paired recipient so .01 is isolated from missing-address.
    if ((rule !== 'padded-index' || rest.some(p => p.startsWith('address.1='))) && reproduces(candidate)) {
      parts.splice(i, 1);
      uri = candidate;
      i = 0;
    } else i++;
  }
  assert.ok(reproduces(uri));
  return uri;
}

const byCause = {};
for (const group of groups.values()) {
  const { rule, parser, field, hits } = group;
  const uri = reduce(group);
  const first = evaluate(uri);
  assert.deepEqual(evaluate(uri), first);
  (byCause[cause(group)] ??= []).push({ rule, parser, field, hits, uri });
}

let verified = 0;
for (const { uri } of generate(seed)) {
  assert.equal(evaluate(uri).hash, hashes[verified], 'Non-reproducible URI #' + (verified + 1));
  verified++;
}
assert.equal(verified, count);
const report = {
  seed, count, differing, totals,
  sha256: createHash('sha256').update(hashes.join('\n')).digest('hex'),
  byCause,
};
for (const [name, rows] of Object.entries(byCause)) {
  console.log(name, rows.reduce((n, row) => n + row.hits, 0), [...new Set(rows.map(r => r.parser))].join(', '));
}
console.log(verified + '/' + count + ' identical replays, ' + groups.size + ' reduced differences', report.sha256);
const file = new URL('./conformance.json', import.meta.url);
if (seed === defaultSeed) {
  if (process.argv.includes('--write-results')) writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
  else assert.deepEqual(report, JSON.parse(readFileSync(file, 'utf8')), 'Conformance baseline drift');
}
