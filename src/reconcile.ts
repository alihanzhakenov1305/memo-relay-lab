/** The comparison is local and measures the wallet observation supplied by the user.
 * It does not independently verify a node, chain proof, wallet identity, or memo transport. */
export const NU8_HEIGHT = 4_726_000;
/** One limit for observation files in the browser, the promotion script and the parser. */
export const MAX_OBSERVATION_BYTES = 32_768;
export const OBSERVATION_SOURCES = [
  'RECORDED_TESTNET',
  'LOCAL_WATCHER',
  'MANUAL_WALLET',
  'SIMULATED',
] as const;
export const OBSERVATION_STATUSES = ['CONFIRMED', 'PENDING', 'NEEDS_RECHECK'] as const;
export type ObservationSource = (typeof OBSERVATION_SOURCES)[number];
export type ObservationStatus = (typeof OBSERVATION_STATUSES)[number];
export type Observation = {
  schemaVersion: 1;
  source: ObservationSource;
  network: 'TESTNET';
  walletBuild: string;
  status: ObservationStatus;
  amountZatoshi?: string;
  memoText?: string;
  memoBase64url?: string;
  memoEncoding?: 'WALLET_TEXT' | 'RAW_BYTES';
  blockHeight?: number;
  confirmations?: number;
  txid?: string;
  matchCount?: number;
  reason?: string;
};

export type RequestEvidence = {
  address: string;
  amountZatoshi: bigint;
  memo: Uint8Array;
  walletBuild?: string;
};
export type VerdictStatus = 'MATCH' | 'MISMATCH' | 'DUPLICATE' | 'PENDING' | 'NEEDS_RECHECK';
export type VerdictCode =
  | 'REQUEST_INVALID'
  | 'NO_OBSERVATION'
  | 'UNCONFIRMED'
  | 'RECHECK_REQUESTED'
  | 'PRE_NU8'
  | 'NO_CONFIRMATION_METADATA'
  | 'AMOUNT_MISSING'
  | 'MEMO_MISSING'
  | 'CSV_MEMO_UNAVAILABLE'
  | 'AMOUNT_MISMATCH'
  | 'MEMO_MISMATCH'
  | MemoDiagnostic
  | 'DUPLICATE_CANDIDATES'
  | 'DUPLICATE_OBSERVATION'
  | 'CONFIRMATION_REGRESSED'
  | 'ZERO_CONFIRMATIONS'
  | 'NO_MATCHING_OUTPUT'
  | 'BLOCK_CHANGED'
  | 'OBSERVATION_CHANGED';

/**
 * Likely causes of a memo mismatch, in a fixed order. They are categories only: no memo
 * content, length or position is exported.
 */
export const MEMO_DIAGNOSTICS = [
  'MEMO_TRUNCATED',
  'MEMO_TRAILING_ZEROS_STRIPPED',
  'MEMO_WHITESPACE_CHANGED',
  'MEMO_LINE_ENDINGS_CHANGED',
  'MEMO_INVISIBLE_CHARS_CHANGED',
  'MEMO_UNICODE_NORMALIZED',
] as const;
export type MemoDiagnostic = (typeof MEMO_DIAGNOSTICS)[number];
export const MEMO_DIAGNOSTIC_TEXT: Record<MemoDiagnostic, string> = {
  MEMO_TRUNCATED: 'The observed memo is a cut-off prefix of the request.',
  MEMO_TRAILING_ZEROS_STRIPPED: 'Trailing zero bytes were removed, as ZIP-302 text decoding does.',
  MEMO_WHITESPACE_CHANGED: 'Only leading, trailing or repeated whitespace differs.',
  MEMO_LINE_ENDINGS_CHANGED: 'Only line endings differ (CRLF, CR and LF).',
  MEMO_INVISIBLE_CHARS_CHANGED: 'Only invisible format characters differ (zero-width, BOM, bidi marks).',
  MEMO_UNICODE_NORMALIZED: 'The text is equal after Unicode normalization (NFC/NFKC).',
};

export type Verdict = {
  status: VerdictStatus;
  codes: VerdictCode[];
  amountDiff: boolean;
  memoDiff: boolean;
};

const maxAmount = 2_100_000_000_000_000n;
const utf8 = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const isSource = (value: unknown): value is ObservationSource =>
  OBSERVATION_SOURCES.some((entry) => value === entry);
const isStatus = (value: unknown): value is ObservationStatus =>
  OBSERVATION_STATUSES.some((entry) => value === entry);

function invalid(field: string): never {
  // Fixed field identifiers only: never echo wallet text, user file data, or keys.
  const hints: Record<string, string> = {
    schemaVersion: 'expected version 1',
    network: 'use TESTNET',
    source: 'use ' + OBSERVATION_SOURCES.join(', '),
    status: 'use ' + OBSERVATION_STATUSES.join(', '),
    walletBuild: 'supply a build label of 1–96 characters',
    amountZatoshi: 'use an unsigned integer string in range, without leading zeros',
    txid: 'expected 64 hexadecimal characters',
    memoText: 'expected valid UTF-8 up to 512 bytes',
    memoBase64url: 'use unpadded Base64URL up to 512 decoded bytes',
    'memo representation': 'supply either memoText (WALLET_TEXT) or memoBase64url (RAW_BYTES)',
    memoEncoding: 'use WALLET_TEXT or RAW_BYTES',
    object: 'expected one JSON object',
    'file size': 'the file exceeds 32 KB',
    JSON: 'the file is not valid JSON',
  };
  throw new Error(
    'Invalid observation: ' + field + ' — ' + (hints[field] ?? 'expected an unsigned 32-bit integer'),
  );
}

function readText(value: unknown, field: string, limit: number, allowEmpty = true): string {
  if (typeof value !== 'string' || value.length > limit || (!allowEmpty && value.trim() === ''))
    return invalid(field);
  return value;
}

function readInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 0xffff_ffff)
    return invalid(field);
  return value;
}

function rawMemo(encoded: string): Uint8Array {
  if (encoded.length > 683 || !/^[A-Za-z0-9_-]*$/.test(encoded) || encoded.length % 4 === 1)
    return invalid('memoBase64url');
  let decoded: string;
  try {
    decoded = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return invalid('memoBase64url');
  }
  if (
    decoded.length > 512 ||
    btoa(decoded).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== encoded
  ) {
    return invalid('memoBase64url');
  }
  return Uint8Array.from(decoded, (c) => c.charCodeAt(0));
}

function walletMemo(text: string): Uint8Array {
  const bytes = utf8.encode(text);
  if (bytes.length > 512 || decoder.decode(bytes) !== text) return invalid('memoText');
  return bytes;
}

/** Validate the import; rebuild a closed shape. Unknown properties are never stored. */
export function parseObservation(input: unknown): Observation {
  if (typeof input === 'string') {
    if (input.length > MAX_OBSERVATION_BYTES) return invalid('file size');
    try {
      input = JSON.parse(input);
    } catch {
      return invalid('JSON');
    }
  }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return invalid('object');
  const row = input as Record<string, unknown>;
  const defined = (key: string): boolean => Object.hasOwn(row, key) && row[key] !== undefined;
  if (!defined('schemaVersion') || row.schemaVersion !== 1) return invalid('schemaVersion');
  if (!defined('source') || !isSource(row.source)) return invalid('source');
  if (!defined('network') || row.network !== 'TESTNET') return invalid('network');
  if (!defined('walletBuild')) return invalid('walletBuild');
  if (!defined('status') || !isStatus(row.status)) return invalid('status');
  const walletBuild = readText(row.walletBuild, 'walletBuild', 96, false);
  if (/[\u0000-\u001f\u007f]/.test(walletBuild)) return invalid('walletBuild');
  const result: Observation = {
    schemaVersion: 1,
    source: row.source,
    network: 'TESTNET',
    walletBuild,
    status: row.status,
  };
  if (defined('amountZatoshi')) {
    const amount = readText(row.amountZatoshi, 'amountZatoshi', 16);
    if (!/^(0|[1-9][0-9]{0,15})$/.test(amount) || BigInt(amount) > maxAmount) return invalid('amountZatoshi');
    result.amountZatoshi = amount;
  }
  if (defined('blockHeight')) result.blockHeight = readInteger(row.blockHeight, 'blockHeight');
  if (defined('confirmations')) result.confirmations = readInteger(row.confirmations, 'confirmations');
  if (defined('matchCount')) result.matchCount = readInteger(row.matchCount, 'matchCount');
  if (defined('txid')) {
    const txid = readText(row.txid, 'txid', 64);
    if (!/^[\da-fA-F]{64}$/.test(txid)) return invalid('txid');
    result.txid = txid.toLowerCase();
  }
  if (defined('reason')) result.reason = readText(row.reason, 'reason', 256);
  if (defined('memoText') && defined('memoBase64url')) return invalid('memo representation');
  if (defined('memoEncoding') && row.memoEncoding !== 'WALLET_TEXT' && row.memoEncoding !== 'RAW_BYTES') {
    return invalid('memoEncoding');
  }
  if (defined('memoText')) {
    if (row.memoEncoding === 'RAW_BYTES') return invalid('memo representation');
    const memo = readText(row.memoText, 'memoText', 512);
    walletMemo(memo);
    result.memoText = memo;
    result.memoEncoding = 'WALLET_TEXT';
  } else if (defined('memoBase64url')) {
    if (row.memoEncoding === 'WALLET_TEXT') return invalid('memo representation');
    const memo = readText(row.memoBase64url, 'memoBase64url', 683);
    rawMemo(memo);
    result.memoBase64url = memo;
    result.memoEncoding = 'RAW_BYTES';
  } else if (defined('memoEncoding')) {
    // No plaintext or byte representation was supplied; this tag is not evidence.
    result.memoEncoding = row.memoEncoding as Observation['memoEncoding'];
  }
  // Pre-2.1 amount-only watcher exports could label a blank CSV tail as
  // confirmed text. Only CSV evidence has this ambiguity.
  if (
    result.source === 'LOCAL_WATCHER' &&
    (result.reason === 'CSV_MEMO_UNAVAILABLE' ||
      (result.reason === 'AMOUNT_ONLY_CANDIDATE' && result.memoText === ''))
  ) {
    if (result.memoBase64url !== undefined || result.memoText) return invalid('memo representation');
    delete result.memoText;
    delete result.memoEncoding;
    result.reason = 'CSV_MEMO_UNAVAILABLE';
    if (result.status !== 'PENDING') result.status = 'NEEDS_RECHECK';
  }
  return result;
}

export function observationMemoBytes(data: Observation): Uint8Array | undefined {
  if (data.memoEncoding === 'RAW_BYTES' && data.memoBase64url !== undefined)
    return rawMemo(data.memoBase64url);
  if (data.memoText !== undefined && data.memoEncoding !== 'RAW_BYTES') return walletMemo(data.memoText);
  return undefined;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((octet, index) => octet === b[index]);
}

function asText(bytes: Uint8Array): string | null {
  try {
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}

/** Explain how an observed memo differs from the requested one, when a single rule accounts for it. */
export function memoDiagnostics(expected: Uint8Array, observed: Uint8Array): MemoDiagnostic[] {
  if (sameBytes(expected, observed)) return [];
  const found = new Set<MemoDiagnostic>();
  if (observed.length < expected.length && sameBytes(expected.subarray(0, observed.length), observed)) {
    const rest = expected.subarray(observed.length);
    found.add(rest.every((octet) => octet === 0) ? 'MEMO_TRAILING_ZEROS_STRIPPED' : 'MEMO_TRUNCATED');
  }
  const a = asText(expected),
    b = asText(observed);
  if (a !== null && b !== null) {
    const same = (f: (s: string) => string) => f(a) === f(b);
    if (same((s) => s.replace(/\r\n?/g, '\n'))) found.add('MEMO_LINE_ENDINGS_CHANGED');
    else if (same((s) => s.trim()) || same((s) => s.replace(/\s+/gu, ' ').trim()))
      found.add('MEMO_WHITESPACE_CHANGED');
    if (same((s) => s.replace(/\p{Cf}/gu, ''))) found.add('MEMO_INVISIBLE_CHARS_CHANGED');
    if (same((s) => s.normalize('NFC')) || same((s) => s.normalize('NFKC')))
      found.add('MEMO_UNICODE_NORMALIZED');
  }
  // A text-level rule is the more specific explanation for a shorter memo.
  if (found.size > 1) found.delete('MEMO_TRUNCATED');
  return MEMO_DIAGNOSTICS.filter((code) => found.has(code));
}

function evidenceKey(data: Observation): string {
  return JSON.stringify([
    data.source,
    data.network,
    data.walletBuild,
    data.status,
    data.amountZatoshi ?? null,
    data.memoText ?? null,
    data.memoBase64url ?? null,
    data.memoEncoding ?? null,
    data.blockHeight ?? null,
    data.confirmations ?? null,
    data.txid ?? null,
    data.matchCount ?? null,
  ]);
}

export function outcome(status: VerdictStatus, codes: VerdictCode[]): Verdict {
  return {
    status,
    codes,
    amountDiff: codes.includes('AMOUNT_MISMATCH'),
    memoDiff: codes.includes('MEMO_MISMATCH'),
  };
}

export function reconcile(
  request: RequestEvidence | null,
  observation: Observation | null,
  previous?: Observation | null,
): Verdict {
  if (
    !request ||
    !request.address ||
    typeof request.amountZatoshi !== 'bigint' ||
    request.amountZatoshi <= 0n ||
    request.amountZatoshi > maxAmount ||
    !(request.memo instanceof Uint8Array) ||
    request.memo.length > 512
  )
    return outcome('PENDING', ['REQUEST_INVALID']);
  return comparePayload(request, observation, previous);
}

export function comparePayload(
  request: Pick<RequestEvidence, 'amountZatoshi' | 'memo'>,
  observation: Observation | null,
  previous?: Observation | null,
): Verdict {
  if (!observation) return outcome('PENDING', ['NO_OBSERVATION']);
  const data = parseObservation(observation);
  if (data.blockHeight !== undefined && data.blockHeight < NU8_HEIGHT)
    return outcome('NEEDS_RECHECK', ['PRE_NU8']);
  const prior = previous ? parseObservation(previous) : null;
  const sameTx = prior?.txid !== undefined && data.txid === prior.txid;
  if (sameTx && prior?.status === 'CONFIRMED') {
    if (
      data.status !== 'CONFIRMED' ||
      data.confirmations === 0 ||
      (prior.confirmations !== undefined &&
        data.confirmations !== undefined &&
        data.confirmations < prior.confirmations)
    ) {
      return outcome('NEEDS_RECHECK', ['CONFIRMATION_REGRESSED']);
    }
    if (
      prior.blockHeight !== undefined &&
      data.blockHeight !== undefined &&
      data.blockHeight !== prior.blockHeight
    ) {
      return outcome('NEEDS_RECHECK', ['BLOCK_CHANGED']);
    }
    if (
      prior.amountZatoshi !== undefined &&
      data.amountZatoshi !== undefined &&
      data.amountZatoshi !== prior.amountZatoshi
    ) {
      return outcome('NEEDS_RECHECK', ['OBSERVATION_CHANGED']);
    }
    const oldMemo = observationMemoBytes(prior);
    const newMemo = observationMemoBytes(data);
    if (oldMemo && newMemo && !sameBytes(oldMemo, newMemo))
      return outcome('NEEDS_RECHECK', ['OBSERVATION_CHANGED']);
  }
  // Some watcher exports set NEEDS_RECHECK when their candidate selection is ambiguous.
  if ((data.matchCount ?? 0) > 1) return outcome('DUPLICATE', ['DUPLICATE_CANDIDATES']);
  if (data.source === 'LOCAL_WATCHER' && data.reason === 'CSV_MEMO_UNAVAILABLE') {
    return outcome(data.status === 'PENDING' ? 'PENDING' : 'NEEDS_RECHECK', ['CSV_MEMO_UNAVAILABLE']);
  }
  if (data.status === 'NEEDS_RECHECK') return outcome('NEEDS_RECHECK', ['RECHECK_REQUESTED']);
  if (prior && evidenceKey(data) === evidenceKey(prior))
    return outcome('DUPLICATE', ['DUPLICATE_OBSERVATION']);
  if (data.status === 'PENDING') return outcome('PENDING', ['UNCONFIRMED']);
  if (data.confirmations === 0) return outcome('NEEDS_RECHECK', ['ZERO_CONFIRMATIONS']);
  if (data.matchCount === 0) return outcome('NEEDS_RECHECK', ['NO_MATCHING_OUTPUT']);

  const codes: VerdictCode[] = [];
  if (data.amountZatoshi === undefined) codes.push('AMOUNT_MISSING');
  else if (BigInt(data.amountZatoshi) !== request.amountZatoshi) codes.push('AMOUNT_MISMATCH');
  const memo = observationMemoBytes(data);
  if (memo === undefined) codes.push('MEMO_MISSING');
  else if (!sameBytes(request.memo, memo)) codes.push('MEMO_MISMATCH', ...memoDiagnostics(request.memo, memo));
  if (data.blockHeight === undefined || data.confirmations === undefined)
    codes.push('NO_CONFIRMATION_METADATA');
  if (codes.includes('AMOUNT_MISSING') || codes.includes('MEMO_MISSING'))
    return outcome('NEEDS_RECHECK', codes);
  if (codes.includes('AMOUNT_MISMATCH') || codes.includes('MEMO_MISMATCH')) return outcome('MISMATCH', codes);
  return outcome('MATCH', codes);
}

// Public wallet and tool names. "zingo-pc", "Zingo PC" and "zingo pc" are the same product.
const knownName =
  '(?:zcash-devtool|zingo(?:[ -]?(?:pc|mobile|cli))?|zingolib|zodl|zashi|ywallet|unstoppable(?:[ -]wallet)?|edge|nighthawk|zkool|zcashd|zcash|manual|fixture|memo relay lab)';
const version =
  '(?:v?\\d{1,4}\\.\\d{1,4}\\.\\d{1,4}(?:[-+][0-9A-Za-z]{1,12})?(?:[.-][0-9A-Za-z]{1,12})?|[a-f0-9]{7,40}|SIMULATED)';
const validBuild = new RegExp('^(?:' + knownName + '(?:[@ /]|[ ]+build[ ]+))?' + version + '$', 'i');

/**
 * Reconstructions only: no spreads from imported data. Free-form build labels are
 * withheld because a malicious import could put an identifying value there.
 * Salt stays in memory and the digest cannot be compared across exported files.
 */
export function walletVersion(label: string | undefined, sensitive: string[]): string | null {
  if (!label) return null;
  const safe = label.trim();
  if (!validBuild.test(safe)) return null;
  if (sensitive.some((value) => value.length >= 3 && safe.toLowerCase().includes(value.toLowerCase())))
    return null;
  return safe;
}

export const REDACTED_FIELDS = [
  'Full receiver address',
  'Raw ZIP-321 URI / QR',
  'Full transaction ID',
  'Raw memo / wallet text',
  'Exact amounts',
  'Free-text watcher notes',
] as const;

export type RedactedReport = {
  schemaVersion: 1;
  kind: 'MEMO_RELAY_REDACTED_REPORT';
  network: 'TESTNET';
  verdict: Verdict;
  senderWalletBuild: string | null;
  observation: {
    source: ObservationSource;
    walletBuild: string | null;
    status: ObservationStatus;
    blockHeight: number | null;
    confirmations: number | null;
    memoEncoding: Observation['memoEncoding'] | null;
  } | null;
  fingerprints: {
    receiver: string | null;
    requestMemo: string;
    observationMemo: string | null;
    txid: string | null;
  };
  fingerprintScope: 'PER_EXPORT_SALTED_SHA256';
};

export async function fingerprint(salt: Uint8Array, kind: string, bytes: Uint8Array): Promise<string> {
  const prefix = utf8.encode('MEMO-RELAY-LAB/v1/' + kind + '\0');
  const data = new Uint8Array(prefix.length + salt.length + bytes.length);
  data.set(prefix);
  data.set(salt, prefix.length);
  data.set(bytes, prefix.length + salt.length);
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', data));
  return Array.from(digest, (octet) => octet.toString(16).padStart(2, '0')).join('');
}

export async function buildRedactedReport(
  request: RequestEvidence,
  observation: Observation | null,
  verdict: Verdict,
): Promise<RedactedReport> {
  if (!request.address || !request.memo || request.memo.length > 512)
    throw new Error('Valid request required');
  return redactComparison(request, observation, verdict);
}

export async function redactComparison(
  request: Omit<RequestEvidence, 'address'> & { address?: string },
  observation: Observation | null,
  verdict: Verdict,
): Promise<RedactedReport> {
  const data = observation ? parseObservation(observation) : null;
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const observedMemo = data ? observationMemoBytes(data) : undefined;
  const sensitive = [
    request.address ?? '',
    new TextDecoder().decode(request.memo),
    observedMemo ? new TextDecoder().decode(observedMemo) : '',
    data?.memoText ?? '',
    data?.memoBase64url ?? '',
    data?.txid ?? '',
    request.amountZatoshi.toString(),
    data?.amountZatoshi ?? '',
  ];
  const [receiver, requestMemo, observationMemo, txid] = await Promise.all([
    request.address ? fingerprint(salt, 'receiver', utf8.encode(request.address)) : null,
    fingerprint(salt, 'memo', request.memo),
    observedMemo ? fingerprint(salt, 'memo', observedMemo) : Promise.resolve(null),
    data?.txid ? fingerprint(salt, 'txid', utf8.encode(data.txid)) : Promise.resolve(null),
  ]);
  const verdictCodes: readonly VerdictCode[] = [
    'REQUEST_INVALID',
    'NO_OBSERVATION',
    'UNCONFIRMED',
    'RECHECK_REQUESTED',
    'PRE_NU8',
    'NO_CONFIRMATION_METADATA',
    'AMOUNT_MISSING',
    'MEMO_MISSING',
    'CSV_MEMO_UNAVAILABLE',
    'AMOUNT_MISMATCH',
    'MEMO_MISMATCH',
    ...MEMO_DIAGNOSTICS,
    'DUPLICATE_CANDIDATES',
    'DUPLICATE_OBSERVATION',
    'CONFIRMATION_REGRESSED',
    'ZERO_CONFIRMATIONS',
    'NO_MATCHING_OUTPUT',
    'BLOCK_CHANGED',
    'OBSERVATION_CHANGED',
  ];
  const verdictStatuses: readonly VerdictStatus[] = [
    'MATCH',
    'MISMATCH',
    'DUPLICATE',
    'PENDING',
    'NEEDS_RECHECK',
  ];
  if (!verdictStatuses.includes(verdict.status)) throw new Error('Invalid verdict');
  return {
    schemaVersion: 1,
    kind: 'MEMO_RELAY_REDACTED_REPORT',
    network: 'TESTNET',
    verdict: outcome(
      verdict.status,
      verdict.codes.filter((value) => verdictCodes.includes(value)),
    ),
    senderWalletBuild: walletVersion(request.walletBuild, sensitive),
    observation: data
      ? {
          source: data.source,
          walletBuild: walletVersion(data.walletBuild, sensitive),
          status: data.status,
          blockHeight: data.blockHeight ?? null,
          confirmations: data.confirmations ?? null,
          memoEncoding: data.memoEncoding ?? null,
        }
      : null,
    fingerprints: { receiver, requestMemo, observationMemo, txid },
    fingerprintScope: 'PER_EXPORT_SALTED_SHA256',
  };
}
