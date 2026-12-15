import { fingerprint, MEMO_DIAGNOSTIC_TEXT, MEMO_DIAGNOSTICS, type RedactedReport } from './reconcile';

export function matrixRow(report: RedactedReport) {
  const obs = report.observation;
  if (!obs) throw new Error('Observation required');
  const { status, codes } = report.verdict;
  const reasons = codes.filter((c) => c !== 'NO_CONFIRMATION_METADATA');
  return {
    walletBuild: obs.walletBuild,
    source: obs.source,
    verdict: status,
    mismatchCode: reasons.join(', ') || null,
    blockHeight: obs.blockHeight,
  };
}
export type MatrixRow = ReturnType<typeof matrixRow>;
export function matrixMarkdown(rows: MatrixRow[]) {
  return [
    '## Memo Relay Lab · Testnet compatibility',
    '',
    '| Wallet build | Provenance | Verdict | Mismatch code | Block height |',
    '| --- | --- | --- | --- | ---: |',
    ...rows.map(
      (r) =>
        '| ' +
        [
          r.walletBuild ?? 'Withheld',
          r.source,
          r.verdict,
          r.mismatchCode ?? '—',
          r.blockHeight ?? 'Unknown',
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
  const { status, codes } = report.verdict;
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
    '- Observation — ' + (obs?.status ?? 'None') + ' / ' + (obs?.memoEncoding ?? 'No memo format'),
    '- Height — ' +
      (obs?.blockHeight ?? 'Unknown') +
      ' · Confirmations — ' +
      (obs?.confirmations ?? 'Unknown'),
    '',
    '### Reproduction',
    '1. Create a single-recipient Orchard-only Testnet request with a fresh memo code.',
    '2. Compare wallet B’s observation against the original zatoshi amount and exact memo bytes.',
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
    ...report,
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
