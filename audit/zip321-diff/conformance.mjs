import fixtures from '../../fixtures/zip321.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { isUtf8 } from 'node:buffer';
import { count, defaultSeed, generate } from './generate.mjs';
import {
  differences, sdkParsers, loadOracle, normalizeRust, runMrl, runShieldedZecCheckout,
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
  ...sdkParsers,
};

// Check the JSON boundary independently of all seven comparison adapters.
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

// A generator label alone cannot explain a mismatch. Check the actual error
// or payment, then change only the feature under review and reparse both sides.
const labCategories = {
  'bad-escape': 'F-15 · Lab rejects a malformed percent escape that Rust accepts',
  'optional-flag': 'F-16 · Lab accepts an optional key without a value that Rust rejects',
  'empty-pair': 'F-16 · Lab accepts empty query components that Rust rejects',
  'parameter-case': 'F-17 · Lab blocks ambiguous key case while Rust leaves the amount unset',
  'private-use': 'ZIP-302 · Same bytes and no text, Lab PRIVATE_USE vs Rust RESERVED for 0xF5',
};
const labCounts = Object.fromEntries(Object.keys(labCategories).map(rule => [rule, 0]));

function checkLabDifference(uri, rule, ref, lab, diff) {
  const [head, query] = uri.split('?');
  const parts = query.split('&');
  let control;
  switch (rule) {
    case 'bad-escape':
      assert.deepEqual(diff, ['rejected']);
      assert.match(lab.error, /^\[INVALID_QUERY_ENCODING\]/);
      assert.match(query, /(?:^|&)label=%(?![0-9a-f]{2})/i);
      control = uri.replace('label=%', 'label=%25');
      break;
    case 'optional-flag':
      assert.deepEqual(diff, ['accepted']);
      control = uri.replace(/([?&]x[0-9a-f]*)(?=&|$)/, '$1=');
      break;
    case 'empty-pair': {
      assert.deepEqual(diff, ['accepted']);
      const kept = parts.filter(Boolean);
      control = head + (kept.length ? '?' + kept.join('&') : '');
      break;
    }
    case 'parameter-case':
      assert.deepEqual(diff, ['rejected']);
      assert.match(lab.error, /^\[AMBIGUOUS_PARAMETER_CASE\]/);
      assert.equal(ref.payments.find(p => p.index === 0).amount, null);
      control = uri.replace('Amount=', 'amount=');
      break;
    case 'private-use': {
      assert.deepEqual(diff, ['classification']);
      const markers = ref.payments.filter(p => p.memoBytesHex?.startsWith('f5'));
      assert.equal(markers.length, 1);
      const marker = markers[0];
      const local = lab.payments.find(p => p.index === marker.index);
      assert.equal(marker.memoKind, 'RESERVED');
      assert.equal(local.memoKind, 'PRIVATE_USE');
      assert.equal(local.memoText, null);
      const bytes = Buffer.from(marker.memoBytesHex, 'hex');
      bytes[0] = 0xf7;
      const key = marker.index ? 'memo.' + marker.index : 'memo';
      control = head + '?' + parts.map(part =>
        part.startsWith(key + '=') ? key + '=' + bytes.toString('base64url') : part
      ).join('&');
      break;
    }
    default:
      assert.fail('Unreviewed Lab difference for ' + rule + ' in ' + uri);
  }
  assert.notEqual(control, uri);
  const fixed = normalizeRust(oracle(control));
  assert.ok(fixed.accepted, control);
  assert.deepEqual(differences(fixed, runMrl(control)), [], control);
  if (rule === 'parameter-case') {
    const amount = new URLSearchParams(query).get('Amount');
    assert.equal(fixed.payments.find(p => p.index === 0).amount, String(BigInt(amount) * 100000000n));
  } else if (rule !== 'private-use') {
    // Adding "=" or removing empty components must preserve every payment.
    // Escaping "%" must preserve Rust's measured payment fields too.
    assert.deepEqual(differences(fixed, ref.accepted ? ref : lab), []);
  }
  labCounts[rule]++;
}

const status = Object.fromEntries(['rust-zip321', ...Object.keys(parsers)].map(name =>
  [name, { returned: 0, statusMatches: 0 }]));
function evaluate(uri, rule) {
  const rust = oracle(uri);
  assertWire(uri, rust);
  const ref = normalizeRust(rust);
  if (rule) {
    status['rust-zip321'].returned += Number(rust.accepted);
    status['rust-zip321'].statusMatches++;
  }
  const results = {};
  const differencesByParser = {};
  for (const [name, parse] of Object.entries(parsers)) {
    const result = parse(uri);
    if (rule) {
      status[name].returned += Number(result.accepted);
      status[name].statusMatches += Number(result.accepted === rust.accepted);
    }
    results[name] = result;
    const diff = differences(ref, result);
    if (diff.length) {
      differencesByParser[name] = diff;
      if (name === 'memo-relay-lab' && rule) checkLabDifference(uri, rule, ref, result, diff);
    }
  }
  // Fingerprint full live outputs, including rejections and every indexed field.
  const hash = createHash('sha256').update(JSON.stringify([uri, rust, results])).digest('hex');
  return { hash, differencesByParser };
}

// A valid URI can change shape independently of the generated mutation.
// Attribute single-payment scope to the URI shape, not e.g. to decimal precision.
function observation(rule, parser, field, uri, minimal) {
  if (sdkParsers[parser]) {
    const { S, T } = fixtures.addresses;
    if (field === 'indices') return ['additional-recipient', 'zcash:' + T + '?address.1=' + S];
    if (field === 'empty-address' || (field === 'rejected' && uri.startsWith('zcash:?')))
      return ['query-recipient', 'zcash:?address=' + T];
    if (field === 'rejected' && rule === 'leading-zeros')
      return [rule, 'zcash:' + S + '?amount=01'];
    if (field === 'accepted' && /[?&]memo\.\d+=/.test(uri) && rule !== 'missing-address')
      return ['unchecked-indexed-memo', 'zcash:' + T + '?address.1=' + S + '&memo.1=A'];
    if (field === 'accepted' && parser === '@siwz/core' && rule === 'excess-precision')
      return [rule, 'zcash:' + S + '?amount=0.000000010'];
  }
  return [rule, minimal];
}

function sdkCause(rule, parser) {
  if (rule === 'query-recipient')
    return parser === '@siwz/core' ? 'Lead address required' : 'Query recipient returned as empty address';
  if (rule === 'additional-recipient')
    return parser === '@siwz/core' ? 'Indexed recipient retained only in unknown' : 'Indexed recipient omitted from payment';
  if (['address-conflict', 'padded-index', 'zero-index', 'missing-address', 'unchecked-indexed-memo'].includes(rule))
    return 'Indexed fields not validated';
  if (rule === 'duplicate-amount')
    return parser === '@siwz/core' ? 'Last amount wins' : 'First amount wins';
  if (rule === 'empty-memo') return 'Explicit empty memo indistinguishable from absent';
  if (rule === 'leading-zeros') return 'Amount regex rejects leading zeroes';
  if (rule.endsWith('-mixed') && parser === '@siwz/core') return 'Address lowercased before Bech32 validation';
  if (['excess-precision', 'missing-whole', 'missing-fraction', 'exponent', 'negative-sign', 'positive-sign'].includes(rule))
    return parser === '@siwz/core' ? 'Amount normalized before validation' : 'Amount string returned without grammar check';
  if (['standard-plus', 'standard-slash', 'padding', 'invalid-length', 'escaped-memo'].includes(rule))
    return 'Memo encoding not enforced';
  if (rule === 'required') return 'Unsupported required flag does not stop parsing';
}

// Different inputs can expose the same implementation decision. Retain the
// specific mutation and field within each cause so byte and text never merge.
function cause({ rule, parser, field }) {
  if (sdkParsers[parser]) {
    const specific = sdkCause(rule, parser);
    if (specific) return specific;
  }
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
  const { hash, differencesByParser } = evaluate(uri, rule);
  hashes.push(hash);
  if (Object.keys(differencesByParser).length) differing++;
  for (const [parser, diffs] of Object.entries(differencesByParser)) {
    totals[parser]++;
    for (const field of diffs) {
      const [trigger, target] = observation(rule, parser, field, uri, minimal);
      const key = [trigger, parser, field].join('/');
      if (!groups.has(key)) groups.set(key, { rule: trigger, parser, field, hits: 0, uri, minimal: target });
      const group = groups.get(key);
      group.hits++;
      if (uri.length < group.uri.length) group.uri = uri;
    }
  }
}
assert.equal(hashes.length, count);
assert.equal(new Set(hashes).size, count);
const labDifferences = {
  total: totals['memo-relay-lab'],
  acceptance: totals['memo-relay-lab'] - labCounts['private-use'],
  classificationOnly: labCounts['private-use'],
  byCategory: Object.entries(labCounts).map(([rule, uris]) => ({ rule, uris, explanation: labCategories[rule] })),
};
assert.equal(Object.values(labCounts).reduce((sum, n) => sum + n, 0), labDifferences.total);
console.log({ seed, count, differing, totals, status });
console.log('Lab differences against Rust, one category per URI');
for (const { uris, explanation } of labDifferences.byCategory) console.log(uris, explanation);

// Simplify the generated context first. Then delete each nonessential query
// pair to a fixed point, always retesting the same parser and field live.
function reduce({ rule, parser, field, minimal, uri }) {
  const reproduces = candidate => differences(normalizeRust(oracle(candidate)), parsers[parser](candidate)).includes(field);
  if (minimal && reproduces(minimal)) uri = minimal;
  // Retain the invalid parameter and a matching address. Removing either
  // can manufacture a different reason for a single-payment SDK to return.
  if (sdkParsers[parser]) return uri;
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
  assert.ok(first.differencesByParser[parser]?.includes(field), `Lost ${parser} ${field} during reduction`);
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
  seed, count, differing, totals, status, labDifferences,
  sha256: createHash('sha256').update(hashes.join('\n')).digest('hex'),
  byCause,
};
for (const [name, rows] of Object.entries(byCause)) {
  console.log(name, rows.reduce((n, row) => n + row.hits, 0), [...new Set(rows.map(r => r.parser))].join(', '));
}
console.log(verified + '/' + count + ' identical replays, ' + groups.size + ' reduced differences across ' + Object.keys(byCause).length + ' causes', report.sha256);
const file = new URL('./conformance.json', import.meta.url);
if (seed === defaultSeed) {
  if (process.argv.includes('--write-results')) writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
  else assert.deepEqual(report, JSON.parse(readFileSync(file, 'utf8')), 'Conformance baseline drift');
}
