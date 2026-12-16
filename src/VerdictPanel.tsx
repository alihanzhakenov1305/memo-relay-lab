import type { ReactNode } from 'react';
import { Icon } from './Icon';
import { MemoComparison } from './MemoComparison';
import { Report } from './Reports';
import { DETAIL } from './lab';
import { formatAmount } from './zip321';
import type { MatrixRow } from './exports';
import type { Observation, RedactedReport, RequestEvidence, Verdict } from './reconcile';

type Props = {
  verdict: Verdict;
  evidence: RequestEvidence | null;
  observation: Observation | null;
  replay: RedactedReport | null;
  memo: string;
  /** Remounts the report so fingerprints are rebuilt whenever the comparison changes. */
  revision: number;
  diagnostic?: string;
  exportBlocked: boolean;
  importNotice: ReactNode;
  record: (row: MatrixRow) => void;
};

/** One sentence under the status, so the verdict reads without the field list. */
function headline({ status, amountDiff, memoDiff, rawBytes, binding }: Verdict) {
  if (binding === 'AMBIGUOUS') return 'Several outputs could belong to this request.';
  if (status === 'MATCH')
    return rawBytes === 'RAW_BYTES_MATCH'
      ? 'Amount and padded memo bytes match.'
      : 'Amount and memo display text match.';
  if (status === 'DUPLICATE') return 'This observation was already applied.';
  if (status === 'NEEDS_RECHECK') return 'Check wallet B again before relying on this result.';
  if (status === 'PENDING') return 'Waiting for a confirmed observation from wallet B.';
  if (amountDiff && memoDiff) return 'Both the amount and the memo differ from the request.';
  if (memoDiff) return 'The memo wallet B shows differs from the request.';
  if (amountDiff) return 'The amount wallet B received differs from the request.';
  return 'The observation does not match the request.';
}

function Pair({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="cmp-pair">
      <span className="cmp-key">{label}</span>
      {children}
    </div>
  );
}

export function VerdictPanel({
  verdict,
  evidence,
  observation,
  replay,
  memo,
  revision,
  diagnostic,
  exportBlocked,
  importNotice,
  record,
}: Props) {
  const amount = evidence ? formatAmount(evidence.amountZatoshi) : null;
  const seenAmount =
    observation?.amountZatoshi != null ? formatAmount(BigInt(observation.amountZatoshi)) : null;
  const source = replay?.observation?.source ?? observation?.source;
  const tone = verdict.status.toLowerCase();
  return (
    <section className="panel verdict" aria-labelledby="verdict-title">
      <div className="panel-top">
        <span className="step">03</span>
        <div>
          <h2 id="verdict-title">Verdict</h2>
          <p>The request against the recipient’s observation.</p>
        </div>
      </div>
      <div className="verdict-body">
        <div className="comparison">
          {importNotice}
          <div className={'status-card ' + tone}>
            <div className={'verdict-chip ' + tone} data-testid="verdict" aria-live="polite">
              <span className="status-icon" aria-hidden="true">
                <Icon name={verdict.status === 'MATCH' ? 'check' : 'minus'} size={14} />
              </span>
              {verdict.status}
            </div>
            <p>{diagnostic ?? headline(verdict)}</p>
            {(observation || replay) && (
              <div className="verdict-details">
                <div className="verdict-axes">
                  <span>{verdict.payload}</span>
                  <span> · {verdict.binding}</span>
                  <span>
                    <span aria-hidden="true"> · </span>
                    {verdict.inclusion}
                  </span>
                </div>
                {verdict.rawBytes !== 'NOT_COMPARED' && <div>{verdict.rawBytes}</div>}
                {verdict.displayText !== 'NOT_COMPARED' && <div>{verdict.displayText}</div>}
              </div>
            )}
          </div>
          <details className="verdict-key">
            <summary>How to read the three checks</summary>
            <dl>
              <dt>Payload</dt>
              <dd>Compare the amount and memo. Raw ZIP-302 bytes and display text are checked separately.</dd>
              <dt>Binding</dt>
              <dd>
                BOUND links a txid to one incoming wallet output by pool and index in the supplied record.
              </dd>
              <dt>Inclusion</dt>
              <dd>
                <code>SERVER_REPORTED</code> from lightwalletd means <code>NEEDS_RECHECK</code>.{' '}
                <code>CONFIRMED</code> means the file supplies internally consistent <code>VALIDATING_NODE</code>{' '}
                metadata. The offline browser cannot authenticate its source or query a node.
              </dd>
            </dl>
          </details>
          {replay ? (
            <div className="cmp">
              <div className="cmp-field">
                <span className="cmp-name">Amount</span>
                <Pair label="Recorded">
                  <span className="mono">{verdict.amountDiff ? 'Different' : 'Equal'}</span>
                </Pair>
              </div>
              <div className="cmp-field">
                <span className="cmp-name">Memo</span>
                <Pair label="Recorded">
                  <span className="mono">{verdict.memoDiff ? 'Different' : 'Equal'}</span>
                </Pair>
              </div>
            </div>
          ) : (
            <div className="cmp">
              <div className="cmp-field">
                <span className="cmp-name">Amount</span>
                <Pair label="Expected">
                  <span className="mono">{amount ? amount + ' TAZ' : '—'}</span>
                </Pair>
                <Pair label="Observed">
                  <span className={'mono' + (verdict.amountDiff ? ' value-mismatch' : '')}>
                    {seenAmount ? seenAmount + ' TAZ' : '—'}
                  </span>
                </Pair>
              </div>
              <div className="cmp-field">
                <span className="cmp-name">Memo</span>
                <Pair label="Expected">
                  <span className="mono">{evidence ? memo : '—'}</span>
                </Pair>
                <Pair label="Observed">
                  <MemoComparison expected={memo} observation={observation} bad={verdict.memoDiff} />
                </Pair>
              </div>
            </div>
          )}
          {verdict.memoDiff && !replay && (
            <p className="privacy-note">
              Strikethrough = removed · Highlight = added · ␠ space · ↵ newline · ⇥ tab
            </p>
          )}
          {(verdict.codes.length > 0 || verdict.notices.length > 0) && (
            <ul className="codes">
              {[...verdict.codes, ...verdict.notices].map((code) => (
                <li key={code}>
                  <code>{code}</code>
                  {DETAIL[code] ? <span>{DETAIL[code]}</span> : null}
                </li>
              ))}
            </ul>
          )}
          {source === 'SIMULATED' && (
            <p className="privacy-note">Simulated outcome. No transaction or compatibility claim.</p>
          )}
        </div>
        <Report
          key={revision}
          exportBlocked={exportBlocked}
          request={evidence}
          observation={observation}
          verdict={verdict}
          replay={replay}
          record={record}
        />
      </div>
    </section>
  );
}
