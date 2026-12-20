import { existsSync, readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AUDIT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(AUDIT_DIR, '..', '..');
const SZC_PATH = path.join(AUDIT_DIR, 'vendor', 'shielded-zec-checkout', 'zip321.js');
const SZC_COMMIT = '887c6fb2441801351d3709fdcc6206e2fac9a06d';

// These APIs return a single component object. "accepted" records a return
// without throwing, even for an empty address or an unvalidated amount.
const sdkEntries = {
  '@siwz/core': 'parseZip321',
  '@cicero-zcash/core': 'parseZip321Uri',
  'zcashname-sdk': 'parseZip321Uri',
};

// Clean-clone preflight: check both root and isolated audit node_modules before importing.
const wasmDir = path.join(REPO_ROOT, 'node_modules', '@elemental-zcash', 'zaddr_wasm_parser');
if (
  !existsSync(wasmDir) ||
  Object.keys(sdkEntries).some(name => !existsSync(path.join(AUDIT_DIR, 'node_modules', name))) ||
  !existsSync(path.join(AUDIT_DIR, 'node_modules', 'zcash-zip321')) ||
  !existsSync(path.join(AUDIT_DIR, 'node_modules', '@z-labs', 'zip321'))
) {
  console.error('Missing dependencies. Run: npm ci && npm --prefix audit/zip321-diff ci --ignore-scripts');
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
    ...(err instanceof URIError || err instanceof TypeError || err instanceof RangeError ||
        err instanceof WebAssembly.RuntimeError ? { exception: err.name } : {}),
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
      const memoBytesHex = directDecodeHex;
      const memoLen = directDecodeLen;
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

export { runMrl, runZcashZip321, runZlabsZip321, runShieldedZecCheckout, comparableRecipient,
  zcashZip321Pkg, zlabsZip321Pkg, SZC_COMMIT };

export async function loadOracle() {
  const { initSync, parse_zip321 } = await import('../../wasm/zip321-oracle/pkg/zip321_oracle.js');
  const bytes = readFileSync(new URL('../../wasm/zip321-oracle/pkg/zip321_oracle_bg.wasm', import.meta.url));
  initSync({ module: bytes });
  return (uri, network = 'testnet') => JSON.parse(parse_zip321(uri, network));
}

// The historical native harness stores MemoBytes::as_slice() without trailing
// zeros. Conformance uses the full wire bytes instead.
export function normalizeRust(r, historical = false) {
  if (!r.accepted) return { ...rejectedResult(null), error: r.error };
  return summarizePayments(r.payments.map((p) => {
    const hex = historical ? p.memoHex?.replace(/(?:00)+$/, '') ?? null : p.memoHex;
    return {
      index: p.index, rawIndex: p.index, recipient: p.address, amount: p.amountZatoshi,
      memoEncoded: hex === null ? null : Buffer.from(hex, 'hex').toString('base64url'),
      memoBytesHex: hex, memoPaddedHex: pad512Hex(hex),
      memoLen: hex === null ? null : hex.length / 2, memoKind: p.zip302Kind,
      memoText: p.displayText, codePoints: p.displayText === null ? null : toCodePoints(p.displayText),
    };
  }));
}

export const sdkParsers = {};
export const sdkMetadata = {};
const pins = JSON.parse(readFileSync(path.join(AUDIT_DIR, 'package.json'), 'utf8')).dependencies;
for (const [name, entry] of Object.entries(sdkEntries)) {
  const manifest = JSON.parse(readFileSync(path.join(AUDIT_DIR, 'node_modules', name, 'package.json'), 'utf8'));
  const parse = (await import(name))[entry];
  if (manifest.version !== pins[name] || typeof parse !== 'function')
    throw new Error('Unexpected SDK version or entry point: ' + name);
  sdkMetadata[name] = { version: manifest.version, entry, scope: 'single payment' };
  sdkParsers[name] = uri => {
    let result;
    try {
      result = parse(uri);
    } catch (error) {
      return rejectedResult(error);
    }
    return sdkResult(name, result);
  };
}

function sdkResult(name, result) {
  // Never infer a missing index, recipient or memo from the input URI.
  // Keep the literal ZEC string, including malformed or out-of-range values.
  const decimal = /^(\d+)(?:\.(\d{1,8}))?$/.exec(result.amount ?? '');
  const amount = decimal ? BigInt(decimal[1] + (decimal[2] ?? '').padEnd(8, '0')).toString() : null;
  const hasRaw = name === 'zcashname-sdk';
  const memoEncoded = hasRaw && result.memoRaw ? result.memoRaw : null;
  const memoText = hasRaw ? (memoEncoded === null ? null : result.memoDecoded) : result.memo ?? null;
  // Only ZNS exposes an encoded memo. Never re-encode replacement text as raw bytes.
  const bytes = tryB64urlDecode(memoEncoded);
  const payment = {
    index: 0, recipient: result.address, amount, memoEncoded,
    memoBytesHex: bytes?.hex ?? null, memoLen: bytes?.byteLength ?? null,
    memoPaddedHex: pad512Hex(bytes?.hex), memoKind: null, memoText,
    codePoints: memoText === null ? null : toCodePoints(memoText),
  };
  return { ...summarizePayments([payment]), sdkFields: result, exposesMemoBytes: hasRaw };
}

export function differences(ref, actual, historical = false) {
  if (actual.exception) return ['exception/' + actual.exception];
  if (ref.accepted !== actual.accepted) return [ref.accepted ? 'rejected' : 'accepted'];
  if (!ref.accepted) return [];
  if (actual.sdkFields && !actual.sdkFields.address) return ['empty-address'];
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
    if (actual.exposesMemoBytes !== false) {
      if (!historical && other.memoBytesHex !== p.memoBytesHex) diffs.add('raw-bytes');
      if (other.memoPaddedHex !== p.memoPaddedHex) diffs.add('padded-bytes');
    }
    if (other.memoText !== p.memoText) diffs.add('text');
    if (other.memoKind !== null && other.memoKind !== p.memoKind) diffs.add('classification');
  }
  return [...diffs];
}
