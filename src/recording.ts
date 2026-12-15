import {
  MEMO_DIAGNOSTICS,
  NU8_HEIGHT,
  outcome,
  walletVersion,
  type RedactedReport,
  type VerdictCode,
} from './reconcile.ts';

// Enforce a closed schema before Vite can embed a recording in the public bundle.
export function validateRecording(input: unknown): RedactedReport {
  const fail = (): never => {
    throw new Error('Invalid redacted recording. Run promote-live again.');
  };
  const report = input as RedactedReport;
  const obs = report?.observation,
    fp = report?.fingerprints;
  if (
    !obs ||
    !fp ||
    obs.source !== 'RECORDED_TESTNET' ||
    obs.status !== 'CONFIRMED' ||
    obs.memoEncoding !== 'WALLET_TEXT' ||
    !report.verdict ||
    (obs.walletBuild !== null &&
      (typeof obs.walletBuild !== 'string' || walletVersion(obs.walletBuild, []) !== obs.walletBuild))
  )
    return fail();
  for (const [value, min] of [
    [obs.blockHeight, NU8_HEIGHT],
    [obs.confirmations, 1],
  ] as const) {
    if (value !== null && (!Number.isSafeInteger(value) || value < min || value > 0xffffffff)) return fail();
  }
  for (const value of [fp.requestMemo, fp.observationMemo, ...(fp.txid === null ? [] : [fp.txid])]) {
    if (typeof value !== 'string' || !/^[\da-f]{64}$/.test(value)) return fail();
  }
  const codes: VerdictCode[] = [];
  if (report.verdict.amountDiff === true) codes.push('AMOUNT_MISMATCH');
  if (fp.requestMemo !== fp.observationMemo) codes.push('MEMO_MISMATCH');
  if (codes.length > 1) return fail();
  // Diagnostics are recomputed in canonical order and only accompany a memo mismatch.
  const claimed: unknown[] = Array.isArray(report.verdict.codes) ? report.verdict.codes : [];
  const diagnostics = MEMO_DIAGNOSTICS.filter((code) => claimed.includes(code));
  if (diagnostics.length && !codes.includes('MEMO_MISMATCH')) return fail();
  codes.push(...diagnostics);
  const status = codes.length ? 'MISMATCH' : 'MATCH';
  if (obs.blockHeight === null || obs.confirmations === null) codes.push('NO_CONFIRMATION_METADATA');
  const clean: RedactedReport = {
    schemaVersion: 1,
    kind: 'MEMO_RELAY_REDACTED_REPORT',
    network: 'TESTNET',
    verdict: outcome(status, codes),
    senderWalletBuild: null,
    observation: {
      source: obs.source,
      walletBuild: obs.walletBuild,
      status: obs.status,
      blockHeight: obs.blockHeight,
      confirmations: obs.confirmations,
      memoEncoding: obs.memoEncoding,
    },
    fingerprints: {
      receiver: null,
      requestMemo: fp.requestMemo,
      observationMemo: fp.observationMemo,
      txid: fp.txid,
    },
    fingerprintScope: 'PER_EXPORT_SALTED_SHA256',
  };
  if (JSON.stringify(clean) !== JSON.stringify(input)) return fail();
  return clean;
}
