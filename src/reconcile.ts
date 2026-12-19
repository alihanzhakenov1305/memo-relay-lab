import { classifyMemo } from './zip302.ts';
import {
  REASONS,
  maxAmount,
  NU8_BRANCH,
  NU8_HEIGHT,
  observationMemoBytes,
  parseObservation,
  type Observation,
  type ObservationSource,
} from './observation.ts';
export * from './observation.ts';

const utf8 = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
export type RequestEvidence = {
  address: string;
  amountZatoshi: bigint;
  memo: Uint8Array;
  walletBuild?: string;
};
export type VerdictStatus = 'MATCH' | 'MISMATCH' | 'DUPLICATE' | 'PENDING' | 'NEEDS_RECHECK';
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

const CODES = [
  ...REASONS,
  ...MEMO_DIAGNOSTICS,
  'REQUEST_INVALID',
  'NO_OBSERVATION',
  'UNCONFIRMED',
  'RECHECK_REQUESTED',
  'AMOUNT_MISSING',
  'MEMO_MISSING',
  'AMOUNT_MISMATCH',
  'MEMO_MISMATCH',
  'DUPLICATE_CANDIDATES',
  'ZERO_CONFIRMATIONS',
  'OBSERVATION_CHANGED',
  'INCONSISTENT_CHAIN',
] as const;
export type VerdictCode = (typeof CODES)[number];

export type Verdict = {
  status: VerdictStatus;
  payload: 'PAYLOAD_MATCH' | 'PAYLOAD_MISMATCH' | 'NOT_COMPARED';
  binding: 'UNBOUND' | 'BOUND' | 'AMBIGUOUS';
  inclusion: 'UNKNOWN' | 'PENDING' | 'SERVER_REPORTED' | 'CONFIRMED' | 'REGRESSED';
  rawBytes: 'RAW_BYTES_MATCH' | 'RAW_BYTES_MISMATCH' | 'NOT_COMPARED';
  displayText: 'DISPLAY_TEXT_MATCH' | 'DISPLAY_TEXT_MISMATCH' | 'NOT_COMPARED';
  codes: VerdictCode[];
  notices: 'DUPLICATE_OBSERVATION'[];
  amountDiff: boolean;
  memoDiff: boolean;
};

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

function padded(bytes: Uint8Array) {
  const field = new Uint8Array(512);
  field.set(bytes);
  return field;
}

// Only ZIP-302 fields have padding. Wallet display text is already decoded and stays literal.
// A non-text field (including 0xF6) never becomes an empty string.
function comparable(bytes: Uint8Array, raw: boolean) {
  if (raw) return padded(bytes);
  const { text } = classifyMemo(bytes);
  return text === undefined ? bytes : utf8.encode(text);
}

function initial(code?: VerdictCode): Verdict {
  return {
    status: 'PENDING',
    payload: 'NOT_COMPARED',
    binding: 'UNBOUND',
    inclusion: 'UNKNOWN',
    rawBytes: 'NOT_COMPARED',
    displayText: 'NOT_COMPARED',
    codes: code ? [code] : [],
    notices: [],
    amountDiff: false,
    memoDiff: false,
  };
}

function compareFields(
  request: Pick<RequestEvidence, 'amountZatoshi' | 'memo'>,
  data: Observation,
  v: Verdict,
) {
  const actual = observationMemoBytes(data);
  const raw = data.memo?.encoding === 'ZIP302_FIELD';
  const expected = comparable(request.memo, raw);
  // An amount alone cannot correlate a CSV row to this request.
  if (
    data.source === 'CSV_HINT' &&
    (data.reason === 'AMOUNT_ONLY_CANDIDATE' || (actual && !sameBytes(expected, actual)))
  ) {
    v.codes.push('AMOUNT_ONLY_CANDIDATE');
    return;
  }
  if (data.amountZatoshi === null) v.codes.push('AMOUNT_MISSING');
  else if (BigInt(data.amountZatoshi) !== request.amountZatoshi) {
    v.amountDiff = true;
    v.codes.push('AMOUNT_MISMATCH');
  }
  if (!actual) {
    v.codes.push('MEMO_MISSING');
    return;
  }
  const expectedText = classifyMemo(request.memo).text;
  const actualText = data.memo?.encoding === 'WALLET_TEXT' ? data.memo.text : classifyMemo(actual).text;
  if (expectedText !== undefined && actualText !== undefined)
    v.displayText = expectedText === actualText ? 'DISPLAY_TEXT_MATCH' : 'DISPLAY_TEXT_MISMATCH';
  v.memoDiff = !sameBytes(expected, actual);
  if (raw) v.rawBytes = v.memoDiff ? 'RAW_BYTES_MISMATCH' : 'RAW_BYTES_MATCH';
  if (v.memoDiff)
    v.codes.push(
      'MEMO_MISMATCH',
      ...memoDiagnostics(comparable(request.memo, false), raw ? comparable(actual, false) : actual),
    );
  if (data.amountZatoshi !== null)
    v.payload = v.memoDiff || v.amountDiff ? 'PAYLOAD_MISMATCH' : 'PAYLOAD_MATCH';
}

function assessChain(data: Observation, v: Verdict) {
  const chain = data.chain;
  if (data.reason === 'BLOCK_CHANGED' || data.reason === 'CONFIRMATION_REGRESSED') {
    v.codes.push(data.reason);
    v.inclusion = 'REGRESSED';
    return;
  }
  if (
    data.reason === 'PRE_NU8' ||
    data.reason === 'BRANCH_MISMATCH' ||
    data.reason === 'NO_CONFIRMATION_METADATA'
  ) {
    v.codes.push(data.reason);
    return;
  }
  if (
    chain &&
    (chain.tip_height < NU8_HEIGHT || (chain.block_height !== null && chain.block_height < NU8_HEIGHT))
  ) {
    v.codes.push('PRE_NU8');
    return;
  }
  if (chain && chain.consensus_branch_id !== NU8_BRANCH) {
    v.codes.push('BRANCH_MISMATCH');
    return;
  }
  if (data.status === 'PENDING' || chain?.confirmations === 0) {
    v.inclusion = 'PENDING';
    v.codes.push(chain?.confirmations === 0 ? 'ZERO_CONFIRMATIONS' : 'UNCONFIRMED');
    return;
  }
  if (
    !chain ||
    chain.block_height === null ||
    !chain.block_hash ||
    !data.txid ||
    data.source === 'CSV_HINT'
  ) {
    v.codes.push('NO_CONFIRMATION_METADATA');
    return;
  }
  if (
    chain.confirmations !== chain.tip_height - chain.block_height + 1 ||
    (chain.block_height === chain.tip_height) !== (chain.block_hash === chain.tip_hash)
  ) {
    v.codes.push('INCONSISTENT_CHAIN');
    return;
  }
  if (data.source !== 'SIMULATED' && !data.status)
    v.inclusion = chain.proof_source === 'VALIDATING_NODE' ? 'CONFIRMED' : 'SERVER_REPORTED';
}

function outputKey(data: Observation) {
  if (!data.txid || !data.output || data.source === 'CSV_HINT' || data.source === 'SIMULATED') return null;
  return [data.network, data.txid, data.output.pool, data.output.output_index].join(':');
}

type Withdrawal = { confirmed: Observation; regressedAt: number };
type Entry = { data: Observation; verdict: Verdict; withdrawn?: Withdrawal };
/** Keep history within a single request session. Unbound hints never replace bound outputs. */
export type ReconciliationHistory = Map<string, Entry>;

// Keep the original block for reorg checks. Replaying an older update must never
// move the recovery boundary backwards, even if a subsequent query has no row.
function withdraw(prior: Entry, data: Observation): Withdrawal | undefined {
  const confirmed = prior.withdrawn?.confirmed ?? prior.data;
  if (!confirmed.chain || (!prior.withdrawn && prior.verdict.inclusion !== 'CONFIRMED')) return;
  const previousTime = prior.withdrawn?.regressedAt ?? Date.parse(confirmed.chain.checked_at_utc);
  return {
    confirmed,
    regressedAt: data.chain ? Math.max(previousTime, Date.parse(data.chain.checked_at_utc)) : previousTime,
  };
}

// A zero-row wallet query has a txid but no output index. Invalidate existing slots
// within this request only. Keep the last confirmed snapshot as a freshness boundary.
function missingOutput(
  data: Observation,
  previous: Observation | ReconciliationHistory | null | undefined,
): Verdict {
  const v = initial('NO_MATCHING_OUTPUT');
  v.inclusion = 'PENDING';
  if (!previous || !data.txid || data.source === 'CSV_HINT' || data.source === 'SIMULATED') return v;
  const entries: Iterable<Entry> =
    previous instanceof Map ? previous.values() : [{ data: previous, verdict: comparePayload(null, previous) }];
  for (const entry of entries) {
    const withdrawn = withdraw(entry, data);
    if (!withdrawn) continue;
    const old = withdrawn.confirmed;
    if (!old.output || old.network !== data.network || old.txid !== data.txid) continue;
    if (
      data.output &&
      (outputKey(data) !== outputKey(old) ||
        data.output.recipient_account_ref !== old.output.recipient_account_ref)
    )
      continue;
    if (JSON.stringify(entry.data) === JSON.stringify(data)) v.notices = ['DUPLICATE_OBSERVATION'];
    v.status = 'NEEDS_RECHECK';
    v.inclusion = 'REGRESSED';
    v.codes = ['CONFIRMATION_REGRESSED', 'NO_MATCHING_OUTPUT'];
    entry.withdrawn = withdrawn;
    entry.data = data;
    entry.verdict = v;
  }
  return v;
}

function compareHistory(data: Observation, v: Verdict, prior: Entry) {
  if (JSON.stringify(data) === JSON.stringify(prior.data)) {
    v.notices.push('DUPLICATE_OBSERVATION');
    if (prior.verdict.inclusion === 'REGRESSED') {
      v.inclusion = 'REGRESSED';
      v.codes = [...prior.verdict.codes];
      v.status = 'NEEDS_RECHECK';
    } else if (v.status === 'MATCH' || v.status === 'MISMATCH') v.status = 'DUPLICATE';
    return;
  }
  // A missing row has no block to compare. Keep checking against the withdrawn
  // block until another observation supplies a block for this output.
  const old = prior.data.chain?.block_hash ? prior.data : prior.withdrawn?.confirmed ?? prior.data;
  if (!outputKey(data) || outputKey(data) !== outputKey(old)) return;
  const a = old.chain,
    b = data.chain;
  const changed =
    a?.block_hash && b?.block_hash && (a.block_hash !== b.block_hash || a.block_height !== b.block_height);
  if (v.inclusion === 'REGRESSED') return;
  if (changed) {
    v.codes.unshift('BLOCK_CHANGED');
  } else if (old.output?.recipient_account_ref !== data.output?.recipient_account_ref) {
    v.codes.unshift('OBSERVATION_CHANGED');
  } else if (
    (prior.verdict.inclusion === 'CONFIRMED' &&
      (v.inclusion !== 'CONFIRMED' || (a && b && b.confirmations < a.confirmations))) ||
    (prior.verdict.inclusion === 'REGRESSED' && v.inclusion === 'PENDING')
  ) {
    v.codes.unshift('CONFIRMATION_REGRESSED');
  } else if (
    prior.verdict.inclusion === 'CONFIRMED' &&
    ((old.amountZatoshi !== null &&
      data.amountZatoshi !== null &&
      old.amountZatoshi !== data.amountZatoshi) ||
      (old.memo &&
        data.memo &&
        old.memo.encoding === data.memo.encoding &&
        JSON.stringify(old.memo) !== JSON.stringify(data.memo)))
  ) {
    v.codes.unshift('OBSERVATION_CHANGED');
  } else return;
  v.inclusion = 'REGRESSED';
  v.status = 'NEEDS_RECHECK';
}

export function reconcile(
  request: RequestEvidence | null,
  observation: Observation | null,
  previous?: Observation | ReconciliationHistory | null,
): Verdict {
  if (
    !request?.address ||
    typeof request.amountZatoshi !== 'bigint' ||
    request.amountZatoshi <= 0n ||
    request.amountZatoshi > maxAmount ||
    !(request.memo instanceof Uint8Array) ||
    request.memo.length > 512
  )
    return initial('REQUEST_INVALID');
  return comparePayload(request, observation, previous);
}

export function comparePayload(
  request: Pick<RequestEvidence, 'amountZatoshi' | 'memo'> | null,
  observation: Observation | null,
  previous?: Observation | ReconciliationHistory | null,
): Verdict {
  if (!observation) return initial('NO_OBSERVATION');
  const data = parseObservation(observation);
  const v = initial();
  const key = outputKey(data);
  if (data.reason === 'AMBIGUOUS_CSV_MATCH' || (data.matchCount ?? 1) > 1) {
    v.binding = 'AMBIGUOUS';
    v.status = 'DUPLICATE';
    v.codes.push(data.source === 'CSV_HINT' ? 'AMBIGUOUS_CSV_MATCH' : 'DUPLICATE_CANDIDATES');
    return v;
  }
  if (
    data.reason &&
    [
      'GET_INFO_FAILED',
      'TESTNET_NU8_NOT_OBSERVED',
      'SYNC_FAILED',
      'ENHANCE_FAILED',
      'LIST_TX_FAILED',
      'CSV_UNSUPPORTED',
      'CSV_MEMO_UNAVAILABLE',
    ].includes(data.reason)
  ) {
    v.codes.push(data.reason);
    v.status = data.status === 'PENDING' ? 'PENDING' : 'NEEDS_RECHECK';
    if (v.status === 'PENDING') v.inclusion = 'PENDING';
    return v;
  }
  if (data.matchCount === 0 || data.reason === 'NO_MATCHING_OUTPUT') return missingOutput(data, previous);
  if (key) v.binding = 'BOUND';
  if (request) compareFields(request, data, v);
  assessChain(data, v);
  if (data.status === 'NEEDS_RECHECK' && !data.reason && !v.codes.length) v.codes.push('RECHECK_REQUESTED');
  if (v.inclusion === 'PENDING') v.status = 'PENDING';
  else if (
    v.payload === 'NOT_COMPARED' ||
    v.inclusion === 'REGRESSED' ||
    data.status === 'NEEDS_RECHECK' ||
    (data.source !== 'SIMULATED' && (v.binding !== 'BOUND' || v.inclusion !== 'CONFIRMED'))
  )
    v.status = 'NEEDS_RECHECK';
  else v.status = v.payload === 'PAYLOAD_MATCH' ? 'MATCH' : 'MISMATCH';

  const slot = key ?? 'unbound';
  if (previous instanceof Map) {
    const prior = previous.get(slot);
    let withdrawn = prior?.withdrawn;
    if (prior) compareHistory(data, v, prior);
    if (
      withdrawn &&
      v.inclusion === 'CONFIRMED' &&
      data.chain &&
      Date.parse(data.chain.checked_at_utc) <= withdrawn.regressedAt
    ) {
      v.status = 'NEEDS_RECHECK';
      v.inclusion = 'REGRESSED';
      v.codes.unshift('CONFIRMATION_REGRESSED');
      return v;
    }
    if (key && prior && v.inclusion === 'REGRESSED') withdrawn = withdraw(prior, data);
    if (v.inclusion === 'CONFIRMED') withdrawn = undefined;
    previous.set(slot, { data, verdict: v, withdrawn });
  } else if (previous) {
    const prior = parseObservation(previous);
    compareHistory(data, v, { data: prior, verdict: comparePayload(request, prior) });
  }
  return v;
}

// Public wallet and tool names. "zingo-pc", "Zingo PC" and "zingo pc" are the same product.
const knownName =
  '(?:zcash-devtool|zingo(?:[ -]?(?:pc|mobile|cli))?|zingolib|zodl|zashi|ywallet|unstoppable(?:[ -]wallet)?|edge|nighthawk|zkool|zcashd|zcash|manual|fixture|memo relay lab)';
const version =
  '(?:v?\\d{1,4}\\.\\d{1,4}\\.\\d{1,4}(?:[-+][0-9A-Za-z]{1,12})?(?:[.-][0-9A-Za-z]{1,12})?|[a-f0-9]{7,40}|SIMULATED)';
const validBuild = new RegExp('^(?:' + knownName + '(?:[@ /]|[ ]+build[ ]+))?' + version + '$', 'i');
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

/**
 * Reconstructions only: no spreads from imported data. Free-form build labels are
 * withheld because a malicious import could put an identifying value there.
 * Salt stays in memory and the digest cannot be compared across exported files.
 */
export function walletVersion(label: string | undefined, sensitive: string[]): string | null {
  if (!label) return null;
  const safe = label.trim();
  if (!validBuild.test(safe)) return null;
  const lower = safe.toLowerCase();
  for (const value of sensitive) {
    if (value.length < 3) continue;
    const identifier = value.toLowerCase();
    if (lower.includes(identifier) || (uuid.test(identifier) && lower.includes(identifier.replaceAll('-', ''))))
      return null;
  }
  return safe;
}

export const REDACTED_FIELDS = [
  'Full receiver address',
  'Raw ZIP-321 URI / QR',
  'Full transaction ID',
  'Raw memo / wallet text',
  'Exact amounts',
  'Chain coordinates',
  'Free-text watcher notes',
] as const;

export type RedactedReport = {
  schemaVersion: 2;
  kind: 'MEMO_RELAY_REDACTED_REPORT';
  network: 'TESTNET';
  verdict: Verdict;
  senderWalletBuild: string | null;
  observation: {
    source: ObservationSource | 'RECORDED_TESTNET';
    walletBuild: string | null;
    epoch: 'NU8' | 'PRE_NU8' | 'UNKNOWN';
    branch: 'NU8' | 'OTHER' | 'UNKNOWN';
    confirmationTier: Verdict['inclusion'];
    memoEncoding: NonNullable<Observation['memo']>['encoding'] | null;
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
  const raw = data?.memo?.encoding === 'ZIP302_FIELD';
  const chain = data?.chain;
  const height = chain?.block_height ?? chain?.tip_height;
  const sensitive = [
    request.address ?? '',
    decoderText(request.memo),
    observedMemo ? decoderText(observedMemo) : '',
    data?.memo?.encoding === 'ZIP302_FIELD' ? data.memo.base64url : '',
    data?.txid ?? '',
    data?.output?.recipient_account_ref ?? '',
    request.amountZatoshi.toString(),
    data?.amountZatoshi ?? '',
    String(chain?.block_height ?? ''),
    String(chain?.tip_height ?? ''),
    String(chain?.confirmations ?? ''),
  ];
  const [receiver, requestMemo, observationMemo, txid] = await Promise.all([
    request.address ? fingerprint(salt, 'receiver', utf8.encode(request.address)) : null,
    fingerprint(salt, 'memo', comparable(request.memo, raw)),
    observedMemo ? fingerprint(salt, 'memo', observedMemo) : null,
    data?.txid ? fingerprint(salt, 'txid', utf8.encode(data.txid)) : null,
  ]);
  return {
    schemaVersion: 2,
    kind: 'MEMO_RELAY_REDACTED_REPORT',
    network: 'TESTNET',
    verdict: publicVerdict(verdict),
    senderWalletBuild: walletVersion(request.walletBuild, sensitive),
    observation: data
      ? {
          source: data.source,
          walletBuild: walletVersion(data.walletBuild, sensitive),
          epoch: height === undefined ? 'UNKNOWN' : height < NU8_HEIGHT ? 'PRE_NU8' : 'NU8',
          branch: !chain ? 'UNKNOWN' : chain.consensus_branch_id === NU8_BRANCH ? 'NU8' : 'OTHER',
          confirmationTier: verdict.inclusion,
          memoEncoding: data.memo?.encoding ?? null,
        }
      : null,
    fingerprints: { receiver, requestMemo, observationMemo, txid },
    fingerprintScope: 'PER_EXPORT_SALTED_SHA256',
  };
}

function decoderText(bytes: Uint8Array) {
  return new TextDecoder().decode(bytes).replace(/\0+$/, '');
}

export function publicVerdict(v: Verdict): Verdict {
  const { status, payload, binding, inclusion, rawBytes, displayText } = v;
  if (
    !['MATCH', 'MISMATCH', 'DUPLICATE', 'PENDING', 'NEEDS_RECHECK'].includes(status) ||
    !['PAYLOAD_MATCH', 'PAYLOAD_MISMATCH', 'NOT_COMPARED'].includes(payload) ||
    !['UNBOUND', 'BOUND', 'AMBIGUOUS'].includes(binding) ||
    !['UNKNOWN', 'PENDING', 'SERVER_REPORTED', 'CONFIRMED', 'REGRESSED'].includes(inclusion) ||
    !['RAW_BYTES_MATCH', 'RAW_BYTES_MISMATCH', 'NOT_COMPARED'].includes(rawBytes) ||
    !['DISPLAY_TEXT_MATCH', 'DISPLAY_TEXT_MISMATCH', 'NOT_COMPARED'].includes(displayText)
  )
    throw new Error('Invalid verdict');
  const codes = v.codes.filter((code) => CODES.includes(code));
  return {
    status,
    payload,
    binding,
    inclusion,
    rawBytes,
    displayText,
    codes,
    notices: v.notices.filter((notice) => notice === 'DUPLICATE_OBSERVATION'),
    amountDiff: codes.includes('AMOUNT_MISMATCH'),
    memoDiff: codes.includes('MEMO_MISMATCH'),
  };
}
