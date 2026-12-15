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
  record: (row: MatrixRow) => void;
};

export function VerdictPanel({ verdict, evidence, observation, replay, memo, revision, record }: Props) {
  const amount = evidence ? formatAmount(evidence.amountZatoshi) : null;
  const seenAmount =
    observation?.amountZatoshi !== undefined ? formatAmount(BigInt(observation.amountZatoshi)) : null;
  const source = replay?.observation?.source ?? observation?.source;
  return (
    <section className="panel verdict" aria-labelledby="verdict-title">
      <div className="panel-top verdict-heading">
        <span className="step">03</span>
        <div>
          <h2 id="verdict-title">Verdict &amp; Redacted Report</h2>
          <p>Compare the request and the recipient’s observation.</p>
        </div>
        <div className={'verdict-chip ' + verdict.status.toLowerCase()} data-testid="verdict" aria-live="polite">
          <Icon name={verdict.status === 'MATCH' ? 'check' : 'minus'} />
          {verdict.status}
        </div>
      </div>
      <div className="verdict-body">
        <div className="comparison">
          {replay ? (
            <table>
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Recorded comparison</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th>Amount</th>
                  <td>{verdict.amountDiff ? 'Different' : 'Equal'}</td>
                </tr>
                <tr>
                  <th>Memo</th>
                  <td>{verdict.memoDiff ? 'Different' : 'Equal'}</td>
                </tr>
              </tbody>
            </table>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">Field</th>
                  <th scope="col">Expected</th>
                  <th scope="col">Observed</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Amount</th>
                  <td className="mono">{amount ? amount + ' TAZ' : '—'}</td>
                  <td className={'mono' + (verdict.amountDiff ? ' value-mismatch' : '')}>
                    {seenAmount ? seenAmount + ' TAZ' : '—'}
                  </td>
                </tr>
                <tr>
                  <th scope="row">Memo</th>
                  <td className="mono">{evidence ? memo : '—'}</td>
                  <td>
                    <MemoComparison expected={memo} observation={observation} bad={verdict.memoDiff} />
                  </td>
                </tr>
              </tbody>
            </table>
          )}
          {verdict.memoDiff && !replay && (
            <p className="privacy-note">
              Strikethrough = removed · Highlight = added · ␠ space · ↵ newline · ⇥ tab
            </p>
          )}
          {verdict.codes.length > 0 && (
            <ul className="codes">
              {verdict.codes.map((code) => (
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
