import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AUDIT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(AUDIT_DIR, '..', '..');
const VECTORS_PATH = path.join(AUDIT_DIR, 'vectors.json');
const RESULTS_PATH = path.join(AUDIT_DIR, 'results.json');
const RUST_MANIFEST = path.join(AUDIT_DIR, 'rust-harness', 'Cargo.toml');
const SZC_PATH = path.join(AUDIT_DIR, 'vendor', 'shielded-zec-checkout', 'zip321.js');
const SZC_COMMIT = '887c6fb2441801351d3709fdcc6206e2fac9a06d';

const args = new Set(process.argv.slice(2));
const jsOnly = args.has('--js-only');
const writeResults = args.has('--write-results');

// Clean-clone preflight: check both root and isolated audit node_modules before importing.
const wasmDir = path.join(REPO_ROOT, 'node_modules', '@elemental-zcash', 'zaddr_wasm_parser');
if (
  !existsSync(wasmDir) ||
  !existsSync(path.join(AUDIT_DIR, 'node_modules', 'zcash-zip321')) ||
  !existsSync(path.join(AUDIT_DIR, 'node_modules', '@z-labs', 'zip321'))
) {
  console.error('Missing dependencies. Run: npm ci && npm --prefix audit/zip321-diff ci');
  process.exit(1);
}

// Instantiate the exact bundled WASM address parser from the repo root.
const wasmBg = await import(pathToFileURL(path.join(wasmDir, 'zaddr_wasm_parser_bg.js')).href);
const wasmBytes = readFileSync(path.join(wasmDir, 'zaddr_wasm_parser_bg.wasm'));
const wasmModule = new WebAssembly.Module(wasmBytes);
const wasmInstance = new WebAssembly.Instance(wasmModule, {
  './zaddr_wasm_parser_bg.js': wasmBg,
});
wasmBg.__wbg_set_wasm(wasmInstance.exports);
if (typeof wasmInstance.exports.__wbindgen_start === 'function') {
  wasmInstance.exports.__wbindgen_start();
}
globalThis.__mrlZaddrWasm = wasmBg;

// Allow Node 24 native TS stripping to load live src/*.ts (including extensionless imports + WASM shim).
const WASM_SHIM_URL = 'mrl-wasm-shim:zaddr_wasm_parser';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@elemental-zcash/zaddr_wasm_parser') {
      return { url: WASM_SHIM_URL, shortCircuit: true };
    }
    if (
      context.parentURL &&
      context.parentURL.includes('/src/') &&
      specifier.startsWith('./') &&
      !specifier.endsWith('.ts') &&
      !specifier.endsWith('.js')
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === WASM_SHIM_URL) {
      return {
        format: 'module',
        shortCircuit: true,
        source: [
          'const w = globalThis.__mrlZaddrWasm;',
          'export const normalize_zcash_address = w.normalize_zcash_address;',
          'export const is_valid_zcash_address = w.is_valid_zcash_address;',
          'export const get_zcash_address_type = w.get_zcash_address_type;',
          'export const get_address_receivers = w.get_address_receivers;',
        ].join('\n'),
      };
    }
    return nextLoad(url, context);
  },
});

// 1. Live Memo Relay Lab parser (exact src/zip321.ts + src/zip302.ts + src/address.ts).
const { parseZip321, encodeMemo } = await import(
  pathToFileURL(path.join(REPO_ROOT, 'src', 'zip321.ts')).href
);
const { classifyMemo } = await import(pathToFileURL(path.join(REPO_ROOT, 'src', 'zip302.ts')).href);
const { validZipAddress } = await import(pathToFileURL(path.join(REPO_ROOT, 'src', 'address.ts')).href);

// 2. Isolated pinned JS comparison packages (resolved directly from audit/zip321-diff/node_modules).
const requireFromAudit = createRequire(path.join(AUDIT_DIR, 'package.json'));
const zcashZip321 = await import('zcash-zip321');
const zlabsZip321 = await import('@z-labs/zip321');
const zcashZip321Pkg = JSON.parse(
  readFileSync(path.join(AUDIT_DIR, 'node_modules', 'zcash-zip321', 'package.json'), 'utf8'),
);
const zlabsZip321Pkg = JSON.parse(
  readFileSync(path.join(AUDIT_DIR, 'node_modules', '@z-labs', 'zip321', 'package.json'), 'utf8'),
);

// 3. Vendored dependency-free shielded-zec-checkout@887c6fb.
const szc = requireFromAudit(SZC_PATH);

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

// Helpers
const toHex = (bytes) => Buffer.from(bytes).toString('hex');
const toCodePoints = (str) =>
  Array.from(str, (ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
const normIndex = (idx) => (idx === '' || idx === undefined || idx === null ? 0 : Number(idx));
const pad512Hex = (hex) => {
  if (hex === null || hex === undefined) return null;
  const bytes = Buffer.from(hex, 'hex');
  if (bytes.length > 512) return hex;
  const out = Buffer.alloc(512, 0);
  bytes.copy(out);
  return out.toString('hex');
};
const tryB64urlDecode = (s) => {
  try {
    if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) return null;
    const bytes = Buffer.from(s, 'base64url');
    return { hex: toHex(bytes), byteLength: bytes.length };
  } catch {
    return null;
  }
};
const errStr = (err) => {
  if (!err) return 'Unknown error';
  const code = err.code ? `[${err.code}] ` : '';
  const name = err.name ? `${err.name}: ` : '';
  return `${code}${name}${err.message || String(err)}`;
};

function rejectedResult(err) {
  return {
    accepted: false,
    error: errStr(err),
    paymentsCount: null,
    amount: null,
    memoEncoded: null,
    rawBytesHex: null,
    rawByteLength: null,
    zip302Kind: null,
    displayText: null,
    codePoints: null,
    payments: null,
  };
}

function summarizePayments(payments) {
  const first = payments[0] ?? null;
  return {
    accepted: true,
    error: null,
    paymentsCount: payments.length,
    amount: first?.amount ?? null,
    memoEncoded: first?.memoEncoded ?? null,
    rawBytesHex: first?.memoBytesHex ?? null,
    rawByteLength: first?.memoLen ?? null,
    zip302Kind: first?.memoKind ?? null,
    displayText: first?.memoText ?? null,
    codePoints: first?.codePoints ?? null,
    payments,
  };
}

function runMrl(uri) {
  try {
    const res = parseZip321(uri, validZipAddress);
    const payments = res.payments.map((p, i) => {
      let memoEncoded = null;
      let memoBytesHex = null;
      let memoLen = null;
      let memoPaddedHex = null;
      let memoText = null;
      let codePoints = null;
      let memoKind = null;
      if (p.memo !== undefined) {
        memoEncoded = encodeMemo(p.memo);
        memoBytesHex = toHex(p.memo);
        memoLen = p.memo.length;
        memoPaddedHex = pad512Hex(memoBytesHex);
        const cls = classifyMemo(p.memo);
        memoKind = cls.kind;
        if (cls.kind === 'TEXT' && cls.text !== undefined) {
          memoText = cls.text;
          codePoints = toCodePoints(cls.text);
        }
      }
      return {
        index: normIndex(res.parameterIndices[i]),
        rawIndex: res.parameterIndices[i],
        recipient: p.address,
        amount: p.amount !== undefined ? p.amount.toString() : null,
        memoEncoded,
        memoBytesHex,
        memoPaddedHex,
        memoLen,
        memoKind,
        memoText,
        codePoints,
      };
    });
    return summarizePayments(payments);
  } catch (err) {
    return rejectedResult(err);
  }
}

function runZcashZip321(uri) {
  try {
    const res = zcashZip321.parsePaymentRequest(uri);
    const payments = res.payments.map((p) => {
      let memoEncoded = null;
      let memoBytesHex = null;
      let memoLen = null;
      let memoPaddedHex = null;
      let memoText = null;
      let codePoints = null;
      if (p.memo !== undefined) {
        memoBytesHex = toHex(p.memo);
        memoLen = p.memo.length;
        memoPaddedHex = pad512Hex(memoBytesHex);
        memoEncoded = Buffer.from(p.memo).toString('base64url');
        const txt = zcashZip321.memoText(p.memo);
        if (txt !== undefined) {
          memoText = txt;
          codePoints = toCodePoints(txt);
        }
      }
      return {
        index: normIndex(p.index),
        rawIndex: p.index,
        recipient: p.address,
        amount: p.amount !== undefined ? p.amount.toString() : null,
        memoEncoded,
        memoBytesHex,
        memoPaddedHex,
        memoLen,
        memoKind: null,
        memoText,
        codePoints,
      };
    });
    return summarizePayments(payments);
  } catch (err) {
    return rejectedResult(err);
  }
}

function runZlabsZip321(uri) {
  try {
    const res = zlabsZip321.parsePaymentUri(uri);
    const payments = res.payments.map((p) => {
      const decodedRaw = p.memo !== undefined ? tryB64urlDecode(p.memo) : null;
      let directDecodeHex = null;
      let directDecodeLen = null;
      if (p.memo !== undefined) {
        try {
          const b = zlabsZip321.base64UrlDecode(p.memo);
          directDecodeHex = toHex(b);
          directDecodeLen = b.length;
        } catch {
          directDecodeHex = null;
        }
      }
      const memoBytesHex = directDecodeHex ?? decodedRaw?.hex ?? null;
      const memoLen = directDecodeLen ?? decodedRaw?.byteLength ?? null;
      return {
        index: normIndex(p.index),
        rawIndex: p.index,
        recipient: p.address ?? null,
        amount: p.amountZats !== undefined ? p.amountZats.toString() : null,
        memoEncoded: p.memo ?? null,
        memoBytesHex,
        memoPaddedHex: pad512Hex(memoBytesHex),
        memoLen,
        memoKind: null,
        memoText: p.memoText ?? null,
        codePoints: p.memoText !== undefined ? toCodePoints(p.memoText) : null,
      };
    });
    return summarizePayments(payments);
  } catch (err) {
    return rejectedResult(err);
  }
}

function runShieldedZecCheckout(uri) {
  try {
    const res = szc.parsePaymentURI(uri);
    const payments = res.payments.map((p) => {
      const decodedRaw = p.memoEncoded !== undefined ? tryB64urlDecode(p.memoEncoded) : null;
      const memoBytesHex = decodedRaw?.hex ?? null;
      return {
        index: normIndex(p.index),
        rawIndex: p.index,
        recipient: p.address ?? null,
        amount: p.amountZatoshi !== undefined ? p.amountZatoshi.toString() : null,
        memoEncoded: p.memoEncoded ?? null,
        memoBytesHex,
        memoPaddedHex: pad512Hex(memoBytesHex),
        memoLen: decodedRaw?.byteLength ?? null,
        memoKind: null,
        memoText: p.memo ?? null,
        codePoints: p.memo !== undefined ? toCodePoints(p.memo) : null,
      };
    });
    return summarizePayments(payments);
  } catch (err) {
    return rejectedResult(err);
  }
}

function normalizeRust(r) {
  if (!r.accepted) {
    return {
      accepted: false,
      error: r.error,
      paymentsCount: null,
      amount: null,
      memoEncoded: null,
      rawBytesHex: null,
      rawByteLength: null,
      zip302Kind: null,
      displayText: null,
      codePoints: null,
      payments: null,
    };
  }
  const payments = (r.payments ?? []).map((p) => ({
    index: normIndex(p.index),
    rawIndex: p.index,
    recipient: p.address ?? p.recipient ?? null,
    amount: p.amountZatoshi ?? p.amount ?? null,
    memoEncoded: p.memoEncoded ?? null,
    memoBytesHex: p.memoTrimmedHex ?? p.memoBytesHex ?? null,
    memoPaddedHex: p.memoPaddedHex ?? null,
    memoLen: p.memoTrimmedByteLength ?? p.memoLen ?? null,
    memoKind: p.zip302Kind ?? p.memoKind ?? null,
    memoText: p.displayText ?? p.memoText ?? null,
    codePoints: p.codePoints ?? null,
  }));
  return summarizePayments(payments);
}

function runRustHarness() {
  const tmpDir = mkdtempSync(path.join(tmpdir(), 'mrl-rust-zip321-'));
  const outPath = path.join(tmpDir, 'rust-results.json');
  try {
    const hasNativeCargo = spawnSync('cargo', ['--version'], { stdio: 'ignore' }).status === 0;
    if (hasNativeCargo) {
      execFileSync(
        'cargo',
        ['run', '--release', '--locked', '--quiet', '--manifest-path', RUST_MANIFEST, '--', VECTORS_PATH, outPath],
        { stdio: ['ignore', 'ignore', 'inherit'] },
      );
      return {
        mode: 'LIVE_NATIVE_CARGO',
        data: JSON.parse(readFileSync(outPath, 'utf8')),
      };
    }

    if (process.platform === 'win32') {
      const hasWsl = spawnSync('wsl', ['-e', 'bash', '-lc', 'PATH="$HOME/.cargo/bin:$PATH" command -v cargo'], {
        stdio: 'ignore',
      }).status === 0;
      if (hasWsl) {
        const toWslPath = (p) =>
          execFileSync('wsl', ['-e', 'wslpath', '-a', p], { encoding: 'utf8' }).trim();
        const wslManifest = toWslPath(RUST_MANIFEST);
        const wslVectors = toWslPath(VECTORS_PATH);
        const wslOut = toWslPath(outPath);
        execFileSync(
          'wsl',
          [
            '-e',
            'bash',
            '-lc',
            'export PATH="$HOME/.cargo/bin:$PATH"; cargo run --release --locked --quiet --manifest-path "$1" -- "$2" "$3"',
            '--',
            wslManifest,
            wslVectors,
            wslOut,
          ],
          { stdio: ['ignore', 'ignore', 'inherit'] },
        );
        return {
          mode: 'LIVE_WSL_CARGO',
          data: JSON.parse(readFileSync(outPath, 'utf8')),
        };
      }
    }

    throw new Error(
      'Rust toolchain (cargo) not found natively or in WSL. Install Rust or re-run with --js-only.',
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

// Execute all 5 parsers (or 4 JS + committed Rust baseline with --js-only).
let rustMode = 'COMMITTED_BASELINE';
let rustById = new Map();
let rustMeta = { version: '0.11.0', zcashProtocolVersion: '0.12.1', zcashAddressVersion: '0.15.1' };

if (jsOnly) {
  if (!baseline) {
    console.error('--js-only requires committed audit/zip321-diff/results.json.');
    process.exit(1);
  }
  for (const c of baseline.cases) {
    rustById.set(c.id, c.parsers['rust-zip321']);
  }
  rustMeta = baseline.metadata.parsers['rust-zip321'];
} else {
  const res = runRustHarness();
  rustMode = res.mode;
  rustMeta = {
    version: res.data.version,
    zcashProtocolVersion: res.data.zcashProtocolVersion,
    zcashAddressVersion: res.data.zcashAddressVersion,
  };
  for (const r of res.data.results) {
    rustById.set(r.id, normalizeRust(r));
  }
}

const PARSERS = [
  'rust-zip321',
  'zcash-zip321',
  'memo-relay-lab',
  'shielded-zec-checkout',
  '@z-labs/zip321',
];

const cases = vectors.cases.map((c) => {
  const rustResult = rustById.get(c.id);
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

// Use the Lab's checksum and address-type checks before folding uppercase Bech32(m).
// Invalid, mixed-case and Base58 recipients retain their exact spelling.
function comparableRecipient(address) {
  if (typeof address !== 'string' || !/^(?:U(?:TEST)?|ZS|ZTESTSAPLING)1[0-9A-Z]+$/.test(address))
    return address;
  try {
    return validZipAddress(address).normalized;
  } catch {
    return address;
  }
}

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
