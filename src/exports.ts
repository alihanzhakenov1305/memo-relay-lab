import {
  publicVerdict,
  fingerprint,
  MEMO_DIAGNOSTIC_TEXT,
  MEMO_DIAGNOSTICS,
  type RedactedReport,
} from './reconcile';

export function matrixRow(report: RedactedReport) {
  const obs = report.observation;
  if (!obs) throw new Error('Observation required');
  const { status, codes, notices, payload, binding, rawBytes, displayText } = publicVerdict(report.verdict);
  return {
    walletBuild: obs.walletBuild,
    source: obs.source,
    verdict: status,
    payload,
    binding,
    rawBytes,
    displayText,
    mismatchCode: codes.join(', ') || null,
    notices,
    network: report.network,
    epoch: obs.epoch,
    branch: obs.branch,
    confirmationTier: obs.confirmationTier,
  };
}
export type MatrixRow = ReturnType<typeof matrixRow>;
export function matrixResult(row: MatrixRow) {
  return [row.verdict, row.payload, row.binding, row.rawBytes, row.displayText]
    .filter((value) => value !== 'NOT_COMPARED')
    .join(' · ');
}
export function matrixChain(row: MatrixRow) {
  return [row.network, row.epoch, 'branch ' + row.branch, row.confirmationTier].join(' · ');
}
export function matrixMarkdown(rows: MatrixRow[]) {
  return [
    '## Memo Relay Lab · Testnet compatibility',
    '',
    '| Wallet build | Provenance | Verdict | Reasons | Chain |',
    '| --- | --- | --- | --- | ---: |',
    ...rows.map(
      (r) =>
        '| ' +
        [
          r.walletBuild ?? 'Withheld',
          r.source,
          matrixResult(r),
          [r.mismatchCode, ...r.notices].filter(Boolean).join(', ') || '—',
          matrixChain(r),
        ].join(' | ') +
        ' |',
    ),
    '',
    'SIMULATED rows are examples. Wallet observations are self-reported.',
    '',
  ].join('\n');
}

export function githubIssue(report: RedactedReport) {
  const obs = report.observation;
  const { status, codes, notices, payload, binding, inclusion, rawBytes, displayText } = publicVerdict(
    report.verdict,
  );
  return [
    '## ZIP-321 · Testnet · ' + status + ' · ' + (obs?.source ?? 'No observation'),
    '',
    obs?.source === 'SIMULATED'
      ? '**SIMULATED** — example only. No transfer or wallet compatibility claim.'
      : 'Local comparison of supplied evidence. Network inclusion and wallet identity are unverified.',
    '',
    '### Environment',
    '- Sender build — ' + (report.senderWalletBuild ?? 'Withheld or unavailable'),
    '- Recipient build — ' + (obs?.walletBuild ?? 'Withheld or unavailable'),
    '- Comparison — ' + [payload, binding, inclusion].join(' / '),
    '- Memo — ' + [obs?.memoEncoding ?? 'No memo format', rawBytes, displayText].join(' / '),
    '- Epoch — ' + (obs?.epoch ?? 'UNKNOWN') + ' · Branch — ' + (obs?.branch ?? 'UNKNOWN'),
    ...notices.map((notice) => '- Notice — ' + notice),
    '',
    '### Reproduction',
    '1. Create a single-recipient Orchard-only Testnet request with a fresh memo code.',
    '2. Compare wallet B’s observation against the original zatoshi amount and the available ZIP-302 field or display text.',
    '',
    '**Expected** — Both fields match after confirmation.',
    '**Observed** — ' + status + (codes.length ? ' (' + codes.join(', ') + ')' : ''),
    ...MEMO_DIAGNOSTICS.filter((code) => codes.includes(code)).map(
      (code) => '**Likely cause** — ' + MEMO_DIAGNOSTIC_TEXT[code],
    ),
    '',
    'Addresses, payment URI, QR, txid, amounts, notes and memo contents were omitted.',
    '',
  ].join('\n');
}

export async function replayReport(report: RedactedReport): Promise<RedactedReport> {
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const hash = (kind: string, s: string) => fingerprint(salt, kind, new TextEncoder().encode(s));
  const fp = report.fingerprints;
  return {
    schemaVersion: 2,
    kind: 'MEMO_RELAY_REDACTED_REPORT',
    network: 'TESTNET',
    verdict: publicVerdict(report.verdict),
    senderWalletBuild: report.senderWalletBuild,
    observation: report.observation && {
      source: report.observation.source,
      walletBuild: report.observation.walletBuild,
      epoch: report.observation.epoch,
      branch: report.observation.branch,
      confirmationTier: report.observation.confirmationTier,
      memoEncoding: report.observation.memoEncoding,
    },
    fingerprintScope: 'PER_EXPORT_SALTED_SHA256',
    fingerprints: {
      receiver: null,
      requestMemo: await hash('memo', fp.requestMemo),
      observationMemo: fp.observationMemo ? await hash('memo', fp.observationMemo) : null,
      txid: fp.txid ? await hash('txid', fp.txid) : null,
    },
  };
}

export function downloadText(name: string, body: string) {
  const type = name.endsWith('.json') ? 'application/json' : 'text/markdown;charset=utf-8';
  const url = URL.createObjectURL(new Blob([body], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}
