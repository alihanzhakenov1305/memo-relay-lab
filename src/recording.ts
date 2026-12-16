import { isHash } from './guard.ts';
import { MEMO_DIAGNOSTICS, walletVersion, type RedactedReport, type VerdictCode } from './reconcile.ts';

// Only the built-in loader can upgrade a promoted DB report to recorded provenance.
export function validateRecording(input: unknown): RedactedReport {
  const fail = (): never => {
    throw new Error('Invalid redacted recording. Run promote-live again.');
  };
  const report = input as RedactedReport;
  const obs = report?.observation,
    fp = report?.fingerprints,
    v = report?.verdict;
  if (
    !obs ||
    !fp ||
    !v ||
    !Array.isArray(v.codes) ||
    !isHash(fp.requestMemo) ||
    !isHash(fp.observationMemo) ||
    !isHash(fp.txid) ||
    (obs.walletBuild !== null &&
      (typeof obs.walletBuild !== 'string' ||
        walletVersion(obs.walletBuild, []) !== obs.walletBuild ||
        /fixture|simulated/i.test(obs.walletBuild))) ||
    (obs.memoEncoding !== 'WALLET_TEXT' && obs.memoEncoding !== 'ZIP302_FIELD')
  )
    return fail();

  const amountDiff = v.amountDiff === true;
  const memoDiff = fp.requestMemo !== fp.observationMemo;
  const codes: VerdictCode[] = [];
  if (amountDiff) codes.push('AMOUNT_MISMATCH');
  if (memoDiff) codes.push('MEMO_MISMATCH', ...MEMO_DIAGNOSTICS.filter((code) => v.codes.includes(code)));
  const raw = obs.memoEncoding === 'ZIP302_FIELD';
  const clean: RedactedReport = {
    schemaVersion: 2,
    kind: 'MEMO_RELAY_REDACTED_REPORT',
    network: 'TESTNET',
    verdict: {
      status: codes.length ? 'MISMATCH' : 'MATCH',
      payload: codes.length ? 'PAYLOAD_MISMATCH' : 'PAYLOAD_MATCH',
      binding: 'BOUND',
      inclusion: 'CONFIRMED',
      rawBytes: raw ? (memoDiff ? 'RAW_BYTES_MISMATCH' : 'RAW_BYTES_MATCH') : 'NOT_COMPARED',
      displayText:
        raw && memoDiff && v.displayText === 'NOT_COMPARED'
          ? 'NOT_COMPARED'
          : memoDiff
            ? 'DISPLAY_TEXT_MISMATCH'
            : 'DISPLAY_TEXT_MATCH',
      codes,
      notices: [],
      amountDiff,
      memoDiff,
    },
    senderWalletBuild: null,
    observation: {
      source: 'LOCAL_WALLET_DB',
      walletBuild: obs.walletBuild,
      epoch: 'NU8',
      branch: 'NU8',
      confirmationTier: 'CONFIRMED',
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
  return { ...clean, observation: { ...clean.observation!, source: 'RECORDED_TESTNET' } };
}
