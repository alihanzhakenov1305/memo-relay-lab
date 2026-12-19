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

// Check isolated JS dependencies before importing.
if (!existsSync(path.join(AUDIT_DIR, 'node_modules', 'zcash-zip321'))) {
  console.error('Missing isolated audit dependencies. Run: npm --prefix audit/zip321-diff ci');
  process.exit(1);
}

// Instantiate the exact bundled WASM address parser from the repo root.
const wasmDir = path.join(REPO_ROOT, 'node_modules', '@elemental-zcash', 'zaddr_wasm_parser');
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

// Helpers
const toHex = (bytes) => Buffer.from(bytes).toString('hex');
const toCodePoints = (str) =>
  Array.from(str, (ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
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

function runMrl(uri) {
  try {
    const res = parseZip321(uri, validZipAddress);
    const payments = res.payments.map((p, i) => {
      let memoEncoded = null;
      let rawBytesHex = null;
      let rawByteLength = null;
      let displayText = null;
      let codePoints = null;
      let zip302Kind = null;
      if (p.memo !== undefined) {
        memoEncoded = encodeMemo(p.memo);
        rawBytesHex = toHex(p.memo);
        rawByteLength = p.memo.length;
        const cls = classifyMemo(p.memo);
        zip302Kind = cls.kind;
        if (cls.kind === 'TEXT' && cls.text !== undefined) {
          displayText = cls.text;
          codePoints = toCodePoints(cls.text);
        }
      }
      return {
        index: res.parameterIndices[i],
        address: p.address,
        amountZatoshi: p.amount !== undefined ? p.amount.toString() : null,
        memoEncoded,
        rawBytesHex,
        rawByteLength,
        zip302Kind,
        displayText,
        codePoints,
      };
    });
    return {
      accepted: true,
      error: null,
      paymentsCount: payments.length,
      amount: payments[0]?.amountZatoshi ?? null,
      memoEncoded: payments[0]?.memoEncoded ?? null,
      rawBytesHex: payments[0]?.rawBytesHex ?? null,
      rawByteLength: payments[0]?.rawByteLength ?? null,
      zip302Kind: payments[0]?.zip302Kind ?? null,
      displayText: payments[0]?.displayText ?? null,
      codePoints: payments[0]?.codePoints ?? null,
    };
  } catch (err) {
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
    };
  }
}

function runZcashZip321(uri) {
  try {
    const res = zcashZip321.parsePaymentRequest(uri);
    const payments = res.payments.map((p) => {
      let memoEncoded = null;
      let rawBytesHex = null;
      let rawByteLength = null;
      let displayText = null;
      let codePoints = null;
      if (p.memo !== undefined) {
        rawBytesHex = toHex(p.memo);
        rawByteLength = p.memo.length;
        memoEncoded = Buffer.from(p.memo).toString('base64url');
        const txt = zcashZip321.memoText(p.memo);
        if (txt !== undefined) {
          displayText = txt;
          codePoints = toCodePoints(txt);
        }
      }
      return {
        index: p.index,
        address: p.address,
        amountZatoshi: p.amount !== undefined ? p.amount.toString() : null,
        memoEncoded,
        rawBytesHex,
        rawByteLength,
        displayText,
        codePoints,
      };
    });
    return {
      accepted: true,
      error: null,
      paymentsCount: payments.length,
      amount: payments[0]?.amountZatoshi ?? null,
      memoEncoded: payments[0]?.memoEncoded ?? null,
      rawBytesHex: payments[0]?.rawBytesHex ?? null,
      rawByteLength: payments[0]?.rawByteLength ?? null,
      displayText: payments[0]?.displayText ?? null,
      codePoints: payments[0]?.codePoints ?? null,
    };
  } catch (err) {
    return {
      accepted: false,
      error: errStr(err),
      paymentsCount: null,
      amount: null,
      memoEncoded: null,
      rawBytesHex: null,
      rawByteLength: null,
      displayText: null,
      codePoints: null,
    };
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
      return {
        index: p.index,
        address: p.address ?? null,
        amountZatoshi: p.amountZats !== undefined ? p.amountZats.toString() : null,
        memoEncoded: p.memo ?? null,
        rawBytesHex: directDecodeHex ?? decodedRaw?.hex ?? null,
        rawByteLength: directDecodeLen ?? decodedRaw?.byteLength ?? null,
        displayText: p.memoText ?? null,
        codePoints: p.memoText !== undefined ? toCodePoints(p.memoText) : null,
      };
    });
    return {
      accepted: true,
      error: null,
      paymentsCount: payments.length,
      amount: payments[0]?.amountZatoshi ?? null,
      memoEncoded: payments[0]?.memoEncoded ?? null,
      rawBytesHex: payments[0]?.rawBytesHex ?? null,
      rawByteLength: payments[0]?.rawByteLength ?? null,
      displayText: payments[0]?.displayText ?? null,
      codePoints: payments[0]?.codePoints ?? null,
    };
  } catch (err) {
    return {
      accepted: false,
      error: errStr(err),
      paymentsCount: null,
      amount: null,
      memoEncoded: null,
      rawBytesHex: null,
      rawByteLength: null,
      displayText: null,
      codePoints: null,
    };
  }
}

function runShieldedZecCheckout(uri) {
  try {
    const res = szc.parsePaymentURI(uri);
    const payments = res.payments.map((p) => {
      const decodedRaw = p.memoEncoded !== undefined ? tryB64urlDecode(p.memoEncoded) : null;
      return {
        index: p.index,
        address: p.address ?? null,
        amountZatoshi: p.amountZatoshi !== undefined ? p.amountZatoshi.toString() : null,
        memoEncoded: p.memoEncoded ?? null,
        rawBytesHex: decodedRaw?.hex ?? null,
        rawByteLength: decodedRaw?.byteLength ?? null,
        displayText: p.memo ?? null,
        codePoints: p.memo !== undefined ? toCodePoints(p.memo) : null,
      };
    });
    return {
      accepted: true,
      error: null,
      paymentsCount: payments.length,
      amount: payments[0]?.amountZatoshi ?? null,
      memoEncoded: payments[0]?.memoEncoded ?? null,
      rawBytesHex: payments[0]?.rawBytesHex ?? null,
      rawByteLength: payments[0]?.rawByteLength ?? null,
      displayText: payments[0]?.displayText ?? null,
      codePoints: payments[0]?.codePoints ?? null,
    };
  } catch (err) {
    return {
      accepted: false,
      error: errStr(err),
      paymentsCount: null,
      amount: null,
      memoEncoded: null,
      rawBytesHex: null,
      rawByteLength: null,
      displayText: null,
      codePoints: null,
    };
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
    };
  }
  const first = r.payments?.[0] ?? null;
  return {
    accepted: true,
    error: null,
    paymentsCount: r.paymentsCount,
    amount: r.amount,
    memoEncoded: first?.memoEncoded ?? null,
    rawBytesHex: first?.memoTrimmedHex ?? null,
    rawByteLength: first?.memoTrimmedByteLength ?? null,
    zip302Kind: first?.zip302Kind ?? null,
    displayText: first?.displayText ?? null,
    codePoints: first?.codePoints ?? null,
  };
}

function runRustHarness() {
  const tmpDir = mkdtempSync(joinSafe(tmpdir(), 'mrl-rust-zip321-'));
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

function joinSafe(a, b) {
  return path.join(a, b);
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
      'memo-relay-lab': runMrl(c.uri),
      'shielded-zec-checkout': runShieldedZecCheckout(c.uri),
      '@z-labs/zip321': runZlabsZip321(c.uri),
    },
  };
});

// Summary computation
const summary = {};
for (const name of PARSERS) {
  let accepted = 0;
  let rejected = 0;
  let agreeRust = 0;
  let acceptDiff = 0;
  let bothAccepted = 0;
  let textDiff = 0;
  for (const c of cases) {
    const r = c.parsers[name];
    const ru = c.parsers['rust-zip321'];
    if (r.accepted) accepted++;
    else rejected++;
    if (r.accepted === ru.accepted) agreeRust++;
    else acceptDiff++;
    if (r.accepted && ru.accepted) {
      bothAccepted++;
      if (r.displayText !== ru.displayText) textDiff++;
    }
  }
  summary[name] = { accepted, rejected, agreeRust, acceptDiff, bothAccepted, textDiff };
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
      byId.get('EDGE-NON-UTF8').parsers['@z-labs/zip321'].displayText === '\uFFFD' &&
      byId.get('EDGE-NON-UTF8').parsers['rust-zip321'].displayText === null,
  },
  {
    id: 'F-08',
    cases: ['EDGE-BOM'],
    target: 'checkout, @z-labs',
    note: 'Drops leading UTF-8 BOM (U+FEFF)',
    verify: (byId) =>
      byId.get('EDGE-BOM').parsers['shielded-zec-checkout'].displayText === 'A' &&
      byId.get('EDGE-BOM').parsers['@z-labs/zip321'].displayText === 'A' &&
      byId.get('EDGE-BOM').parsers['rust-zip321'].displayText === '\uFEFFA',
  },
  {
    id: 'F-09',
    cases: ['EDGE-TRAIL-NUL'],
    target: 'checkout, @z-labs',
    note: 'Retains trailing NULs in display text',
    verify: (byId) =>
      byId.get('EDGE-TRAIL-NUL').parsers['shielded-zec-checkout'].displayText === 'A\u0000\u0000' &&
      byId.get('EDGE-TRAIL-NUL').parsers['@z-labs/zip321'].displayText === 'A\u0000\u0000' &&
      byId.get('EDGE-TRAIL-NUL').parsers['rust-zip321'].displayText === 'A',
  },
  {
    id: 'F-10',
    cases: ['EDGE-UA-UPPER'],
    target: 'memo-relay-lab',
    note: 'Uppercase Testnet UA (historical 2.2.0: 45/46 -> now RESOLVED: 46/46)',
    verify: (byId) => {
      const mrl = byId.get('EDGE-UA-UPPER').parsers['memo-relay-lab'];
      const ru = byId.get('EDGE-UA-UPPER').parsers['rust-zip321'];
      return mrl.accepted && ru.accepted && mrl.displayText === ru.displayText;
    },
  },
];

const byId = new Map(cases.map((c) => [c.id, c]));

// Print matrix
console.log(`ZIP-321 / ZIP-302 Differential Audit (46 URIs x 5 implementations)`);
console.log(`Rust mode: ${rustMode} | Node: ${process.version}`);
console.log('');
console.log(
  'Parser'.padEnd(24) +
    'Accept'.padStart(8) +
    'Reject'.padStart(8) +
    'Agree/46'.padStart(10) +
    'AccDiff'.padStart(9) +
    'TextDiff'.padStart(12),
);
console.log('-'.repeat(71));
for (const name of PARSERS) {
  const s = summary[name];
  console.log(
    name.padEnd(24) +
      String(s.accepted).padStart(8) +
      String(s.rejected).padStart(8) +
      `${s.agreeRust} / 46`.padStart(10) +
      String(s.acceptDiff).padStart(9) +
      `${s.textDiff} / ${s.bothAccepted}`.padStart(12),
  );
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
    schemaVersion: 1,
    counts: vectors.metadata.counts,
    zip321FixtureSha256: vectors.metadata.zip321FixtureSha256,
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

if (writeResults) {
  writeFileSync(RESULTS_PATH, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`\nWrote ${RESULTS_PATH}`);
}

// Strict assertions: current Lab must be 46/46, F-01–F-10 must hold, and all 46 cases must match committed results.json.
assert.equal(cases.length, 46, 'Expected 46 vectors');
assert.equal(summary['memo-relay-lab'].agreeRust, 46, 'Expected current memo-relay-lab to agree 46/46 with rust-zip321');
assert.equal(summary['memo-relay-lab'].textDiff, 0, 'Expected zero text diffs between memo-relay-lab and rust-zip321');
assert.ok(allFindingsOk, 'One or more F-01–F-10 assertions drifted');

if (baseline && !writeResults) {
  assert.equal(baseline.cases.length, cases.length, 'Case count drifted vs committed results.json');
  const baseById = new Map(baseline.cases.map((c) => [c.id, c]));
  for (const c of cases) {
    const b = baseById.get(c.id);
    assert.ok(b, `New case ${c.id} missing from committed results.json`);
    for (const name of PARSERS) {
      assert.deepEqual(
        c.parsers[name],
        b.parsers[name],
        `Parser output drifted for ${c.id} / ${name} vs committed results.json`,
      );
    }
  }
  console.log('\nAll 46 vectors x 5 implementations match committed results.json case-for-case.');
}
