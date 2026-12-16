import { ORCHARD_TEST_FIXTURE, requireOrchardTestnet, validZipAddress } from './address';
import {
  encodeMemo,
  formatAmount,
  generateZip321,
  memoToText,
  parseAmount,
  parseZip321,
  textToMemo,
} from './zip321';
import {
  MEMO_DIAGNOSTIC_TEXT,
  NU8_BRANCH,
  reconcile,
  type Observation,
  type Verdict,
  type RequestEvidence,
} from './reconcile';

// Pure workbench helpers and copy. No React, no I/O.
export const DEMO = { address: ORCHARD_TEST_FIXTURE, amount: '0.001', memo: 'MRL-20261212-A-B' };
export const BLANK = { address: '', amount: '0.001', memo: '' };
export const SOURCE: Record<Observation['source'], string> = {
  SIMULATED: 'Simulated fixture · not Testnet evidence',
  CSV_HINT: 'Local watcher · wallet CSV',
  MANUAL_WALLET: 'Manual observation · wallet B',
  LOCAL_WALLET_DB: 'Wallet B · local database',
};
export const DETAIL: Record<string, string> = {
  REQUEST_INVALID: 'Enter a valid request first.',
  NO_OBSERVATION: 'Import an observation or enter what wallet B displays.',
  UNCONFIRMED: 'Wallet B has not confirmed this observation.',
  RECHECK_REQUESTED: 'Refresh wallet B before relying on this observation.',
  BRANCH_MISMATCH: 'Consensus branch differs from NU8.',
  INCONSISTENT_CHAIN: 'The block, tip and confirmation count disagree.',
  PRE_NU8: 'The supplied block height predates NU8.',
  NO_CONFIRMATION_METADATA: 'The observation lacks complete chain evidence.',
  DUPLICATE_CANDIDATES: 'More than one received output matches this request.',
  DUPLICATE_OBSERVATION: 'This observation was already applied.',
  CONFIRMATION_REGRESSED: 'Confirmation metadata moved backwards.',
  ZERO_CONFIRMATIONS: 'The observation reports zero confirmations. Wait for a block and check again.',
  NO_MATCHING_OUTPUT: 'Wallet B listed no matching received output.',
  BLOCK_CHANGED: 'Block height or hash changed. Check the wallet again.',
  OBSERVATION_CHANGED: 'This observation changed since it was first applied.',
  AMOUNT_MISMATCH: 'The received amount differs.',
  MEMO_MISMATCH: 'The received memo differs.',
  MEMO_MISSING: 'No memo was supplied by the observer.',
  CSV_MEMO_UNAVAILABLE: 'A blank CSV cell cannot establish what memo arrived.',
  AMOUNT_MISSING: 'No amount was supplied by the observer.',
  ...MEMO_DIAGNOSTIC_TEXT,
};
export type Draft = typeof DEMO;
export const DIAGNOSTICS = [
  {
    id: 'csv',
    name: 'Unbound CSV Match',
    explanation:
      'The CSV amount and display text match. Without a transaction and output binding, confirmation and recorded replay are blocked.',
  },
  {
    id: 'reorg',
    name: 'Same-Height Reorg',
    explanation:
      'The second observation has a different block hash at the same height. The earlier confirmation was withdrawn.',
  },
  {
    id: 'padded',
    name: 'Short ZIP-302 Padded Memo',
    explanation:
      'The five UTF-8 bytes of “Café” and 507 trailing NUL bytes match the full 512-byte memo field.',
  },
] as const;
type Diagnostic = (typeof DIAGNOSTICS)[number]['id'];
export type Mode = 'recorded' | 'pass' | 'mismatch' | 'live' | Diagnostic;
export type Manual = {
  build: string;
  height: string;
  confirmations: string;
  txid: string;
  amount: string;
  memo: string;
  status: 'PENDING' | 'NEEDS_RECHECK' | 'CONFIRMED';
};
export const EMPTY_MANUAL: Manual = {
  build: '',
  height: '',
  confirmations: '',
  txid: '',
  amount: '',
  memo: '',
  status: 'CONFIRMED',
};
export const WATCHER_NOTES: Record<string, string> = {
  CSV_MEMO_UNAVAILABLE: 'Memo unavailable. Run sync and enhance again, then check wallet B.',
  MEMO_CANDIDATE: 'Only the memo correlated. Check the received amount in wallet B.',
  AMOUNT_ONLY_CANDIDATE: 'Only the amount correlated; this could be a different payment.',
  AMBIGUOUS_CSV_MATCH: 'More than one candidate. Check wallet B or use a fresh test code.',
  NO_MATCHING_OUTPUT: 'No matching output yet. Wait for the block, then run the watcher again.',
  GET_INFO_FAILED: 'The watcher could not query the wallet endpoint.',
  TESTNET_NU8_NOT_OBSERVED: 'The endpoint did not report a post-NU8 Testnet tip.',
  SYNC_FAILED: 'Wallet sync failed.',
  ENHANCE_FAILED: 'Wallet memo retrieval failed.',
  LIST_TX_FAILED: 'The watcher could not read the wallet history.',
  CSV_UNSUPPORTED: 'The wallet history layout was unexpected. Try manual entry.',
};
export type ManualCounts = { height?: number; confirmations?: number };
export const EMPTY_STATE = {
  current: null as Observation | null,
  verdict: null as Verdict | null,
  manualCounts: null as ManualCounts | null,
};

export function simulated(mode: 'pass' | 'mismatch'): Observation {
  return {
    schemaVersion: 2,
    source: 'SIMULATED',
    network: 'TESTNET',
    walletBuild: 'fixture 1.0.0',
    txid: null,
    output: null,
    chain: null,
    amountZatoshi: '100000',
    memo: { encoding: 'WALLET_TEXT', text: mode === 'pass' ? DEMO.memo : 'MRL-20261212-A-X' },
  };
}
/** Exercise the real evidence paths privately. Only simulated observations leave this replay. */
export function diagnosticReplay(id: Diagnostic) {
  const draft = id === 'padded' ? { ...DEMO, memo: 'Café' } : DEMO;
  const { evidence } = shapeRequest(draft);
  const sample = simulated('pass');
  let current: Observation = sample;
  let verdict: Verdict;
  if (id === 'csv') {
    verdict = reconcile(evidence, { ...sample, source: 'CSV_HINT', matchCount: 1 });
  } else if (id === 'padded') {
    const field = new Uint8Array(512);
    field.set(evidence.memo);
    current = { ...sample, memo: { encoding: 'ZIP302_FIELD', base64url: encodeMemo(field) } };
    verdict = reconcile(evidence, current);
  } else {
    const chain = {
      proof_source: 'VALIDATING_NODE',
      consensus_branch_id: NU8_BRANCH,
      block_height: 4737005,
      block_hash: 'ab'.repeat(32),
      tip_height: 4737007,
      tip_hash: 'cd'.repeat(32),
      confirmations: 3,
      checked_at_utc: '2026-12-16T01:00:00Z',
    } as const;
    const first: Observation = {
      ...sample,
      source: 'LOCAL_WALLET_DB',
      txid: '12'.repeat(32),
      chain,
      output: {
        pool: 'ORCHARD',
        output_index: 0,
        recipient_account_ref: 'demo-B',
        direction: 'INCOMING',
        is_change: false,
      },
    };
    const second: Observation = {
      ...first,
      chain: {
        ...chain,
        block_hash: 'ef'.repeat(32),
        tip_hash: '89'.repeat(32),
        checked_at_utc: '2026-12-16T01:01:00Z',
      },
    };
    const history = new Map();
    reconcile(evidence, first, history);
    verdict = reconcile(evidence, second, history);
    current = { ...second, source: 'SIMULATED' };
  }
  return { draft, current, verdict };
}

export function newToken() {
  return (
    'MRL-' +
    Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}
export function summary(error: unknown) {
  if (error instanceof Error) return error.message.slice(0, 160);
  return 'Invalid input.';
}
export function shapeRequest(draft: Draft): { evidence: RequestEvidence; uri: string } {
  const address = requireOrchardTestnet(draft.address);
  const amount = parseAmount(draft.amount);
  if (amount <= 0n) throw new Error('Enter a positive Testnet amount.');
  const memo = textToMemo(draft.memo);
  if (memo.length === 0) throw new Error('Enter or generate a memo code.');
  const uri = generateZip321({ address, amount, memo }, validZipAddress);
  const parsed = parseZip321(uri, validZipAddress).payments[0];
  if (!parsed || parsed.amount === undefined || parsed.memo === undefined)
    throw new Error('Could not verify the generated request.');
  return { evidence: { address: parsed.address, amountZatoshi: parsed.amount, memo: parsed.memo }, uri };
}
export function asFreshDraft(uri: string): Draft {
  const { payments } = parseZip321(uri, validZipAddress);
  if (payments.length !== 1)
    throw new Error('One wallet B receipt cannot verify a batch. Review all recipients in ZIP-321 Inspector.');
  const p = payments[0];
  if (p.amount === undefined || p.amount <= 0n || !p.memo?.length)
    throw new Error('This lab requires a positive amount and a memo.');
  const memo = memoToText(p.memo);
  return { address: requireOrchardTestnet(p.address), amount: formatAmount(p.amount), memo };
}
export function memoBytes(text: string) {
  return new TextEncoder().encode(text).length;
}
export function shorten(s: string) {
  return s.length > 32 ? s.slice(0, 14) + '…' + s.slice(-8) : s;
}
