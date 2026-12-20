import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  runMrl, runZcashZip321, runZlabsZip321, runShieldedZecCheckout, comparableRecipient,
  zcashZip321Pkg, zlabsZip321Pkg, SZC_COMMIT, loadOracle, normalizeRust,
} from './parsers.mjs';

const AUDIT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(AUDIT_DIR, '..', '..');
const VECTORS_PATH = path.join(AUDIT_DIR, 'vectors.json');
const RESULTS_PATH = path.join(AUDIT_DIR, 'results.json');
const args = new Set(process.argv.slice(2));
const jsOnly = args.has('--js-only');
const writeResults = args.has('--write-results');

const vectors = JSON.parse(readFileSync(VECTORS_PATH, 'utf8'));
const baseline = existsSync(RESULTS_PATH) ? JSON.parse(readFileSync(RESULTS_PATH, 'utf8')) : null;
const mrlPkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));

// An ID alone cannot tie a cached Rust result to the input being tested.
const baseById = new Map(baseline?.cases.map((c) => [c.id, c]));
if (baseline) {
  assert.equal(baseline.cases.length, vectors.cases.length, 'Case count drifted vs committed results.json');
  assert.equal(new Set(vectors.cases.map((c) => c.id)).size, vectors.cases.length, 'Duplicate vector ID');
  for (const c of vectors.cases) {
    const b = baseById.get(c.id);
    assert.ok(b, `New case ${c.id} missing from committed results.json`);
    assert.equal(b.uri, c.uri, `Baseline URI drift for ${c.id}`);
    assert.equal(b.expectedAccepted, c.expectedAccepted, `Baseline expectation drift for ${c.id}`);
    assert.equal(b.parsers['rust-zip321'].accepted, c.expectedAccepted, `Baseline Rust acceptance for ${c.id}`);
  }
}

const rustMode = jsOnly ? 'COMMITTED_BASELINE' : 'LIVE_WASM';
const rustMeta = { version: '0.11.0', zcashProtocolVersion: '0.12.1', zcashAddressVersion: '0.15.1' };
if (jsOnly) assert.ok(baseline, '--js-only requires committed results.json');
const parseRust = jsOnly ? null : await loadOracle();

const PARSERS = [
  'rust-zip321',
  'zcash-zip321',
  'memo-relay-lab',
  'shielded-zec-checkout',
  '@z-labs/zip321',
];

const cases = vectors.cases.map((c) => {
  const rustResult = parseRust ? normalizeRust(parseRust(c.uri), true) : baseById.get(c.id).parsers['rust-zip321'];
  assert.ok(rustResult, `Missing rust-zip321 result for ${c.id}`);
  assert.equal(rustResult.accepted, c.expectedAccepted, `Unexpected Rust acceptance for ${c.id}`);
  const labResult = runMrl(c.uri);
  assert.equal(labResult.accepted, c.expectedAccepted, `Unexpected Lab acceptance for ${c.id}`);
  return {
    id: c.id,
    group: c.group,
    edgeGroup: c.edgeGroup ?? null,
    label: c.label,
    expectedAccepted: c.expectedAccepted,
    findings: c.findings ?? [],
    uri: c.uri,
    parsers: {
      'rust-zip321': rustResult,
      'zcash-zip321': runZcashZip321(c.uri),
      'memo-relay-lab': labResult,
      'shielded-zec-checkout': runShieldedZecCheckout(c.uri),
      '@z-labs/zip321': runZlabsZip321(c.uri),
    },
  };
});

/** Compare every payment by normalized numeric index. */
function compareAllPayments(actual, expected) {
  const aList = actual.payments ?? [];
  const eList = expected.payments ?? [];
  const diffs = [];
  if (aList.length !== eList.length) {
    diffs.push(`count:${aList.length}!=${eList.length}`);
    return { textDiff: true, byteDiff: true, amountDiff: true, addrDiff: true, diffs };
  }
  const byIdx = new Map(aList.map((p) => [p.index, p]));
  let textDiff = false;
  let byteDiff = false;
  let amountDiff = false;
  let addrDiff = false;
  for (const ep of eList) {
    const ap = byIdx.get(ep.index);
    if (!ap) {
      diffs.push(`idx${ep.index}:missing`);
      textDiff = true;
      byteDiff = true;
      amountDiff = true;
      addrDiff = true;
      continue;
    }
    if (comparableRecipient(ap.recipient) !== comparableRecipient(ep.recipient)) {
      addrDiff = true;
      diffs.push(`idx${ep.index}:recipient`);
    }
    if (ap.amount !== ep.amount) {
      amountDiff = true;
      diffs.push(`idx${ep.index}:amount`);
    }
    if (ap.memoPaddedHex !== ep.memoPaddedHex) {
      byteDiff = true;
      diffs.push(`idx${ep.index}:memoBytes`);
    }
    if (ap.memoText !== ep.memoText) {
      textDiff = true;
      diffs.push(`idx${ep.index}:memoText`);
    }
  }
  return { textDiff, byteDiff, amountDiff, addrDiff, diffs };
}

// Summary computation across ALL payments by index.
const summary = {};
const multiPaymentDiffs = [];
for (const name of PARSERS) {
  let accepted = 0;
  let rejected = 0;
  let agreeRust = 0;
  let acceptDiff = 0;
  let bothAccepted = 0;
  let addrDiff = 0;
  let textDiff = 0;
  let byteDiff = 0;
  let amountDiff = 0;
  for (const c of cases) {
    const r = c.parsers[name];
    const ru = c.parsers['rust-zip321'];
    if (r.accepted) accepted++;
    else rejected++;
    if (r.accepted === ru.accepted) agreeRust++;
    else acceptDiff++;
    if (r.accepted && ru.accepted) {
      bothAccepted++;
      const cmp = compareAllPayments(r, ru);
      if (cmp.addrDiff) addrDiff++;
      if (cmp.textDiff) textDiff++;
      if (cmp.byteDiff) byteDiff++;
      if (cmp.amountDiff) amountDiff++;
      if ((ru.payments?.length ?? 0) > 1 && cmp.diffs.length > 0) {
        multiPaymentDiffs.push(`${c.id}/${name}: ${cmp.diffs.join(', ')}`);
      }
    }
  }
  summary[name] = { accepted, rejected, agreeRust, acceptDiff, bothAccepted, addrDiff, amountDiff, byteDiff, textDiff };
}

// Findings verification (F-01 through F-10)
const findingsCheck = [
  {
    id: 'F-01',
    cases: ['D09', 'EDGE-B64-PAD'],
    target: '@z-labs/zip321',
    note: 'Accepts forbidden Base64URL "=" padding',
    verify: (byId) =>
      ['D09', 'EDGE-B64-PAD'].every(
        (id) => byId.get(id).parsers['@z-labs/zip321'].accepted && !byId.get(id).parsers['rust-zip321'].accepted,
      ),
  },
  {
    id: 'F-02',
    cases: ['D07', 'EDGE-LEN-513'],
    target: '@z-labs/zip321',
    note: 'Accepts oversized 513-byte memo',
    verify: (byId) =>
      ['D07', 'EDGE-LEN-513'].every(
        (id) => byId.get(id).parsers['@z-labs/zip321'].accepted && !byId.get(id).parsers['rust-zip321'].accepted,
      ),
  },
  {
    id: 'F-03',
    cases: ['D02', 'O13', 'O03'],
    target: '@z-labs/zip321',
    note: 'Accepts unknown/conflicting req-* params',
    verify: (byId) =>
      ['D02', 'O13', 'O03'].every(
        (id) => byId.get(id).parsers['@z-labs/zip321'].accepted && !byId.get(id).parsers['rust-zip321'].accepted,
      ),
  },
  {
    id: 'F-04',
    cases: ['O04', 'O05', 'O06', 'O09', 'O10', 'O11', 'O12'],
    target: '@z-labs/zip321',
    note: 'Accepts missing recipients & invalid URI syntax',
    verify: (byId) =>
      ['O04', 'O05', 'O06', 'O09', 'O10', 'O11', 'O12'].every(
        (id) => byId.get(id).parsers['@z-labs/zip321'].accepted && !byId.get(id).parsers['rust-zip321'].accepted,
      ),
  },
  {
    id: 'F-05',
    cases: ['D05', 'D08', 'EDGE-UA-MIXED'],
    target: '@z-labs/zip321',
    note: 'Accepts bad addr, transparent memo, mixed-case UA',
    verify: (byId) =>
      ['D05', 'D08', 'EDGE-UA-MIXED'].every(
        (id) => byId.get(id).parsers['@z-labs/zip321'].accepted && !byId.get(id).parsers['rust-zip321'].accepted,
      ),
  },
  {
    id: 'F-06',
    cases: ['EDGE-NON-UTF8'],
    target: 'shielded-zec-checkout',
    note: 'Rejects valid 0xFF arbitrary-data memo',
    verify: (byId) =>
      !byId.get('EDGE-NON-UTF8').parsers['shielded-zec-checkout'].accepted &&
      byId.get('EDGE-NON-UTF8').parsers['rust-zip321'].accepted,
  },
  {
    id: 'F-07',
    cases: ['EDGE-NON-UTF8'],
    target: '@z-labs/zip321',
    note: 'Decodes 0xFF arbitrary-data memo as U+FFFD',
    verify: (byId) =>
      byId.get('EDGE-NON-UTF8').parsers['@z-labs/zip321'].payments[0].memoText === '\uFFFD' &&
      byId.get('EDGE-NON-UTF8').parsers['rust-zip321'].payments[0].memoText === null,
  },
  {
    id: 'F-08',
    cases: ['EDGE-BOM'],
    target: 'checkout, @z-labs',
    note: 'Drops leading UTF-8 BOM (U+FEFF)',
    verify: (byId) =>
      byId.get('EDGE-BOM').parsers['shielded-zec-checkout'].payments[0].memoText === 'A' &&
      byId.get('EDGE-BOM').parsers['@z-labs/zip321'].payments[0].memoText === 'A' &&
      byId.get('EDGE-BOM').parsers['rust-zip321'].payments[0].memoText === '\uFEFFA',
  },
  {
    id: 'F-09',
    cases: ['EDGE-TRAIL-NUL'],
    target: 'checkout, @z-labs',
    note: 'Retains trailing NULs in display text',
    verify: (byId) =>
      byId.get('EDGE-TRAIL-NUL').parsers['shielded-zec-checkout'].payments[0].memoText === 'A\u0000\u0000' &&
      byId.get('EDGE-TRAIL-NUL').parsers['@z-labs/zip321'].payments[0].memoText === 'A\u0000\u0000' &&
      byId.get('EDGE-TRAIL-NUL').parsers['rust-zip321'].payments[0].memoText === 'A',
  },
  {
    id: 'F-10',
    cases: ['EDGE-UA-UPPER'],
    target: 'memo-relay-lab',
    note: 'Uppercase Testnet UA (historical 2.2.0: 45/46 -> now RESOLVED: 46/46)',
    verify: (byId) => {
      const mrl = byId.get('EDGE-UA-UPPER').parsers['memo-relay-lab'];
      const ru = byId.get('EDGE-UA-UPPER').parsers['rust-zip321'];
      return mrl.accepted && ru.accepted && compareAllPayments(mrl, ru).diffs.length === 0;
    },
  },
];

const byId = new Map(cases.map((c) => [c.id, c]));

// Dedicated multi-payment check on O02 (payment index 1 carries the Unicode memo).
const o02 = byId.get('O02');
assert.ok(o02, 'Missing O02 vector');
const o02Rust = o02.parsers['rust-zip321'];
const o02Idx1Rust = o02Rust.payments.find((p) => p.index === 1);
assert.ok(o02Idx1Rust && o02Idx1Rust.memoText, 'Expected memo on O02 payment index 1');
for (const name of PARSERS) {
  const cmp = compareAllPayments(o02.parsers[name], o02Rust);
  assert.equal(cmp.diffs.length, 0, `O02 multi-payment mismatch for ${name}: ${cmp.diffs.join(', ')}`);
}

// Print matrix
console.log(`ZIP-321 / ZIP-302 Differential Audit (46 URIs x 5 implementations, all payments by index)`);
console.log(`Rust mode: ${rustMode} | Node: ${process.version}`);
console.log('');
console.log(
  'Parser'.padEnd(24) +
    'Accept'.padStart(8) +
    'Reject'.padStart(8) +
    'Agree/46'.padStart(10) +
    'AccDiff'.padStart(9) +
    'AddrDiff'.padStart(10) +
    'ByteDiff'.padStart(10) +
    'TextDiff'.padStart(12),
);
console.log('-'.repeat(91));
for (const name of PARSERS) {
  const s = summary[name];
  console.log(
    name.padEnd(24) +
      String(s.accepted).padStart(8) +
      String(s.rejected).padStart(8) +
      `${s.agreeRust} / 46`.padStart(10) +
      String(s.acceptDiff).padStart(9) +
      String(s.addrDiff).padStart(10) +
      String(s.byteDiff).padStart(10) +
      `${s.textDiff} / ${s.bothAccepted}`.padStart(12),
  );
}

console.log('');
console.log(
  `Multi-payment check (O02 idx 0 & idx 1): ALL 5 AGREE on count, recipient, amount, 512B padded memo bytes & text (idx 1 len=${o02Idx1Rust.memoLen}B)`,
);
if (multiPaymentDiffs.length > 0) {
  console.log('Multi-payment diffs:', multiPaymentDiffs);
}

console.log('');
console.log('Findings check (F-01 through F-10):');
let allFindingsOk = true;
for (const f of findingsCheck) {
  const ok = f.verify(byId);
  if (!ok) allFindingsOk = false;
  const tag = f.id === 'F-10' ? (ok ? 'RESOLVED' : 'DRIFT') : ok ? 'MATCH' : 'DRIFT';
  console.log(`  ${f.id}  [${tag.padEnd(8)}]  ${f.target.padEnd(22)} ${f.note}`);
}

const out = {
  metadata: {
    schemaVersion: 2,
    counts: vectors.metadata.counts,
    zip321FixtureSha256: vectors.metadata.zip321FixtureSha256,
    comparisonScope: 'All payments compared by normalized numeric index (count, recipient, amount, 512B padded memo bytes, display text).',
    baselineNote:
      'In the baseline memo-relay-lab@2.2.0 audit (docs/findings.md), Lab agreed on 45/46 (rejecting F-10 EDGE-UA-UPPER). Live Memo Relay Lab now resolves F-10 and agrees on 46/46.',
    historicalBaseline: {
      'memo-relay-lab@2.2.0': { accepted: 22, rejected: 24, agreeRust: 45, acceptDiff: 1, diffId: 'EDGE-UA-UPPER' },
    },
    parsers: {
      'rust-zip321': rustMeta,
      'zcash-zip321': { version: zcashZip321Pkg.version },
      'memo-relay-lab': {
        version: mrlPkg.version,
        addressValidator: '@elemental-zcash/zaddr_wasm_parser@0.2.0',
      },
      'shielded-zec-checkout': { commit: SZC_COMMIT, entry: 'vendor/shielded-zec-checkout/zip321.js' },
      '@z-labs/zip321': { version: zlabsZip321Pkg.version },
    },
    summary,
  },
  cases,
};

// Strict assertions: current Lab must be 46/46 across all payments, F-01–F-10 must hold, and all 46 cases must match committed results.json.
assert.equal(cases.length, 46, 'Expected 46 vectors');
assert.equal(summary['memo-relay-lab'].agreeRust, 46, 'Expected current memo-relay-lab to agree 46/46 with rust-zip321');
assert.equal(summary['memo-relay-lab'].addrDiff, 0, 'Expected zero recipient diffs between memo-relay-lab and rust-zip321');
assert.equal(summary['memo-relay-lab'].amountDiff, 0, 'Expected zero amount diffs between memo-relay-lab and rust-zip321');
assert.equal(summary['memo-relay-lab'].byteDiff, 0, 'Expected zero padded-byte diffs between memo-relay-lab and rust-zip321');
assert.equal(summary['memo-relay-lab'].textDiff, 0, 'Expected zero text diffs between memo-relay-lab and rust-zip321');
assert.ok(allFindingsOk, 'One or more F-01–F-10 assertions drifted');

if (writeResults) {
  writeFileSync(RESULTS_PATH, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`\nWrote ${RESULTS_PATH}`);
} else if (baseline) {
  for (const c of cases) {
    const b = baseById.get(c.id);
    for (const name of PARSERS) {
      assert.deepEqual(
        c.parsers[name],
        b.parsers[name],
        `Parser output drifted for ${c.id} / ${name} vs committed results.json`,
      );
    }
  }
  console.log('\nAll 46 vectors x 5 implementations (all payments by index) match committed results.json.');
}
