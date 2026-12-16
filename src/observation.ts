import { isHash } from './guard.ts';

export const NU8_HEIGHT = 4_726_000;
export const NU8_BRANCH = '42e13092';
export const MAX_OBSERVATION_BYTES = 32_768;
export const OBSERVATION_SOURCES = ['CSV_HINT', 'MANUAL_WALLET', 'LOCAL_WALLET_DB', 'SIMULATED'] as const;
export type ObservationSource = (typeof OBSERVATION_SOURCES)[number];
export const REASONS = [
  'GET_INFO_FAILED',
  'TESTNET_NU8_NOT_OBSERVED',
  'SYNC_FAILED',
  'ENHANCE_FAILED',
  'LIST_TX_FAILED',
  'CSV_UNSUPPORTED',
  'AMBIGUOUS_CSV_MATCH',
  'CSV_MEMO_UNAVAILABLE',
  'NO_MATCHING_OUTPUT',
  'NO_CONFIRMATION_METADATA',
  'BRANCH_MISMATCH',
  'PRE_NU8',
  'BLOCK_CHANGED',
  'CONFIRMATION_REGRESSED',
  'AMOUNT_ONLY_CANDIDATE',
  'EXACT_CSV_OUTPUT',
  'MEMO_CANDIDATE',
] as const;
export type Reason = (typeof REASONS)[number];
type Output = {
  pool: 'ORCHARD' | 'IRONWOOD';
  output_index: number;
  recipient_account_ref: string;
  direction: 'INCOMING';
  is_change: false;
};
type Chain = {
  proof_source: 'LIGHTWALLETD_ONLY' | 'VALIDATING_NODE';
  consensus_branch_id: string;
  block_height: number | null;
  block_hash: string | null;
  tip_height: number;
  tip_hash: string;
  confirmations: number;
  checked_at_utc: string;
};
type Memo = { encoding: 'ZIP302_FIELD'; base64url: string } | { encoding: 'WALLET_TEXT'; text: string };
export type Observation = {
  schemaVersion: 2;
  network: 'TESTNET';
  source: ObservationSource;
  walletBuild: string;
  txid: string | null;
  output: Output | null;
  amountZatoshi: string | null;
  memo: Memo | null;
  chain: Chain | null;
  // Optional wallet hints can lower confidence, never supply proof.
  status?: 'PENDING' | 'NEEDS_RECHECK';
  reason?: Reason;
  matchCount?: number;
};

export const maxAmount = 2_100_000_000_000_000n;
const utf8 = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function invalid(field: string): never {
  const hints: Record<string, string> = {
    schemaVersion: 'expected version 2',
    network: 'use TESTNET',
    source: 'use ' + OBSERVATION_SOURCES.join(', '),
    walletBuild: 'supply a build label of 1–96 characters',
    amountZatoshi: 'use an unsigned integer string in range, without leading zeros',
    memo: 'use valid wallet text or a 512-byte unpadded Base64URL ZIP-302 field',
    'file size': 'the file exceeds 32 KB',
    JSON: 'the file is not valid JSON',
  };
  throw new Error('Invalid observation: ' + field + ' — ' + (hints[field] ?? 'invalid v2 field'));
}

function object(value: unknown, field: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(field);
  return value as Record<string, unknown>;
}

function label(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 96 || /[\u0000-\u001f\u007f]/.test(value))
    return invalid(field);
  return value;
}

function integer(value: unknown, field: string) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 0xffff_ffff)
    return invalid(field);
  return value;
}

export function readAmount(value: unknown) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,15})$/.test(value) || BigInt(value) > maxAmount)
    return invalid('amountZatoshi');
  return value;
}

function readOutput(value: unknown): Output {
  const row = object(value, 'output');
  if (
    (row.pool !== 'ORCHARD' && row.pool !== 'IRONWOOD') ||
    row.direction !== 'INCOMING' ||
    row.is_change !== false
  )
    return invalid('output');
  return {
    pool: row.pool,
    output_index: integer(row.output_index, 'output_index'),
    recipient_account_ref: label(row.recipient_account_ref, 'recipient_account_ref'),
    direction: row.direction,
    is_change: row.is_change,
  };
}

function readChain(value: unknown): Chain {
  const row = object(value, 'chain');
  if (row.proof_source !== 'LIGHTWALLETD_ONLY' && row.proof_source !== 'VALIDATING_NODE')
    return invalid('proof_source');
  if (typeof row.consensus_branch_id !== 'string' || !/^[\da-f]{8}$/i.test(row.consensus_branch_id))
    return invalid('consensus_branch_id');
  if (row.block_hash !== null && !isHash(row.block_hash)) return invalid('block_hash');
  if (!isHash(row.tip_hash)) return invalid('tip_hash');
  if (
    typeof row.checked_at_utc !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(row.checked_at_utc) ||
    !Number.isFinite(Date.parse(row.checked_at_utc)) ||
    new Date(row.checked_at_utc).toISOString().slice(0, 19) !== row.checked_at_utc.slice(0, 19)
  )
    return invalid('checked_at_utc');
  return {
    proof_source: row.proof_source,
    consensus_branch_id: row.consensus_branch_id.toLowerCase(),
    block_height: row.block_height === null ? null : integer(row.block_height, 'block_height'),
    block_hash: row.block_hash,
    tip_height: integer(row.tip_height, 'tip_height'),
    tip_hash: row.tip_hash,
    confirmations: integer(row.confirmations, 'confirmations'),
    checked_at_utc: row.checked_at_utc,
  };
}

function rawMemo(encoded: string) {
  // 512 bytes encode to 683 symbols, with two unused bits in the last symbol.
  if (!/^[A-Za-z0-9_-]{682}[AEIMQUYcgkosw048]$/.test(encoded)) return invalid('memo');
  const decoded = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(decoded, (c) => c.charCodeAt(0));
}

function readMemo(value: unknown): Memo {
  const row = object(value, 'memo');
  if (row.encoding === 'WALLET_TEXT' && typeof row.text === 'string' && !('base64url' in row)) {
    const bytes = utf8.encode(row.text);
    if (bytes.length > 512 || decoder.decode(bytes) !== row.text) return invalid('memo');
    return { encoding: row.encoding, text: row.text };
  }
  if (row.encoding === 'ZIP302_FIELD' && typeof row.base64url === 'string' && !('text' in row)) {
    rawMemo(row.base64url);
    return { encoding: row.encoding, base64url: row.base64url };
  }
  return invalid('memo');
}

export function observationMemoBytes({ memo }: Observation) {
  if (!memo) return undefined;
  return memo.encoding === 'ZIP302_FIELD' ? rawMemo(memo.base64url) : utf8.encode(memo.text);
}

/** Rebuild the evidence only. In particular, discard any supplied verdict fields. */
export function parseObservation(input: unknown): Observation {
  if (typeof input === 'string') {
    if (input.length > MAX_OBSERVATION_BYTES || utf8.encode(input).length > MAX_OBSERVATION_BYTES)
      return invalid('file size');
    try {
      input = JSON.parse(input);
    } catch {
      return invalid('JSON');
    }
  }
  const row = object(input, 'object');
  if (row.schemaVersion !== 2) return invalid('schemaVersion');
  if (row.network !== 'TESTNET') return invalid('network');
  const source = OBSERVATION_SOURCES.find((s) => s === row.source);
  if (!source) return invalid('source');
  if (row.txid !== null && !isHash(row.txid)) return invalid('txid');
  const data: Observation = {
    schemaVersion: 2,
    network: 'TESTNET',
    source,
    walletBuild: label(row.walletBuild, 'walletBuild'),
    txid: row.txid,
    output: row.output === null ? null : readOutput(row.output),
    amountZatoshi: row.amountZatoshi === null ? null : readAmount(row.amountZatoshi),
    memo: row.memo === null ? null : readMemo(row.memo),
    chain: row.chain === null ? null : readChain(row.chain),
  };
  if (row.status === 'PENDING' || row.status === 'NEEDS_RECHECK') data.status = row.status;
  else if (row.status !== undefined && row.status !== 'CONFIRMED') return invalid('status');
  if (row.matchCount !== undefined) data.matchCount = integer(row.matchCount, 'matchCount');
  const reason = REASONS.find((r) => r === row.reason);
  if (reason) data.reason = reason;
  if (source === 'CSV_HINT' && data.memo?.encoding === 'WALLET_TEXT' && !data.memo.text) {
    data.memo = null;
    data.reason = 'CSV_MEMO_UNAVAILABLE';
  }
  return data;
}
