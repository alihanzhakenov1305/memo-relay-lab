import { useEffect, useState } from 'react';
import {
  downloadText,
  githubIssue,
  matrixMarkdown,
  matrixChain,
  matrixResult,
  matrixRow,
  replayReport,
  type MatrixRow,
} from './exports';
import {
  buildRedactedReport,
  type RedactedReport,
  type Observation,
  type RequestEvidence,
  type Verdict,
} from './reconcile';
import { Icon } from './Icon';

type Props = {
  request: RequestEvidence | null;
  observation: Observation | null;
  verdict: Verdict;
  replay: RedactedReport | null;
  exportBlocked: boolean;
  record: (row: MatrixRow) => void;
};

export function Report({ request, observation, verdict, replay, exportBlocked, record }: Props) {
  const [report, setReport] = useState<RedactedReport | null>(null);
  const [format, setFormat] = useState<'JSON' | 'Markdown'>('JSON');
  const [notice, setNotice] = useState('');
  const [generation, setGeneration] = useState(0);
  const [logged, setLogged] = useState(false);
  // The parent remounts this component for every change to the comparison.
  useEffect(() => {
    let active = true;
    const job = replay ? replayReport(replay) : request && buildRedactedReport(request, observation, verdict);
    if (job)
      void job
        .then((value) => {
          if (active) setReport(value);
        })
        .catch(() => {
          if (active) setNotice('Could not build a local report.');
        });
    return () => {
      active = false;
    };
  }, [generation]);
  const json = report ? JSON.stringify(report, null, 2) + '\n' : '';
  const issue = report ? githubIssue(report) : '';
  async function copy() {
    try {
      await navigator.clipboard.writeText(issue);
      setNotice('Redacted issue copied.');
    } catch {
      setFormat('Markdown');
      setNotice('Open the preview to copy Markdown manually.');
    }
  }
  return (
    <div className="report">
      <div className="micro">REDACTED FIELDS</div>
      <div className="redactions">
        <span>Address</span>
        <span>URI / QR</span>
        <span>Full txid</span>
        <span>Raw memo</span>
        <span>Amounts</span>
      </div>
      <button
        className="button primary"
        disabled={exportBlocked || !report}
        onClick={() => {
          downloadText('memo-relay-redacted.json', json);
          setReport(null);
          setGeneration((n) => n + 1);
          setNotice('JSON downloaded. Fresh fingerprints prepared for the next export.');
        }}
      >
        <Icon name="download" />
        Download Redacted Report (JSON)
      </button>
      <button className="button" disabled={exportBlocked || !report} onClick={() => void copy()}>
        <Icon name="copy" />
        Copy GitHub Issue (Markdown)
      </button>
      {notice && (
        <div role="status" className="field-note">
          {notice}
        </div>
      )}
      <details className="fold">
        <summary>Preview Redacted Output</summary>
        {exportBlocked ? (
          <p className="field-note">Report preview is paused until export is enabled.</p>
        ) : report ? (
          <>
            <div className="actions">
              {(['JSON', 'Markdown'] as const).map((f) => (
                <button key={f} className="choice" aria-pressed={format === f} onClick={() => setFormat(f)}>
                  {f}
                </button>
              ))}
            </div>
            <pre tabIndex={0}>{format === 'JSON' ? json : issue}</pre>
          </>
        ) : (
          <p className="field-note">A valid request is required.</p>
        )}
      </details>
      <button
        type="button"
        className="link-btn record"
        disabled={exportBlocked || !report?.observation || logged}
        onClick={() => {
          if (report?.observation) {
            record(matrixRow(report));
            setLogged(true);
          }
        }}
      >
        <Icon name={logged ? 'check' : 'plus'} />
        {logged ? 'Recorded in Matrix' : 'Record Run to Matrix'}
      </button>
    </div>
  );
}

export function Matrix({ rows, clear }: { rows: MatrixRow[]; clear: () => void }) {
  return (
    <>
      <section className="intro">
        <div className="eyebrow">
          <span /> SESSION ONLY
        </div>
        <h1>Compatibility matrix</h1>
        <p>
          Compare wallet builds across runs. Reloading clears the table. Exports contain only the fields shown
          here.
        </p>
      </section>
      <section className="panel log">
        <div className="actions">
          <strong>
            {rows.length} {rows.length === 1 ? 'run' : 'runs'}
          </strong>
          <button
            className="button primary"
            disabled={!rows.length}
            onClick={() => downloadText('memo-relay-matrix.md', matrixMarkdown(rows))}
          >
            Redacted Markdown Table
          </button>
          <button
            className="button"
            disabled={!rows.length}
            onClick={() => downloadText('memo-relay-matrix.json', JSON.stringify(rows, null, 2) + '\n')}
          >
            Redacted JSON
          </button>
          <button className="link-btn" disabled={!rows.length} onClick={clear}>
            Clear matrix
          </button>
        </div>
        {rows.length ? (
          <div className="scroll" tabIndex={0} role="region" aria-label="Recorded comparisons">
            <table>
              <thead>
                <tr>
                  {['Wallet build', 'Provenance mode', 'Verdict', 'Reasons', 'Chain'].map((h) => (
                    <th scope="col" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <th scope="row">{r.walletBuild ?? 'Withheld'}</th>
                    <td>{r.source}</td>
                    <td className={r.verdict === 'MISMATCH' ? 'error' : ''}>{matrixResult(r)}</td>
                    <td>{[r.mismatchCode, ...r.notices].filter(Boolean).join(', ') || '—'}</td>
                    <td>{matrixChain(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>
            Use “Record Run to Matrix” in the verdict to add a comparison, or review the{' '}
            <a
              className="link-btn"
              href="https://github.com/alihanzhakenov1305/memo-relay-lab/blob/main/docs/nu8-ecosystem-matrix.md"
              target="_blank"
              rel="noopener noreferrer"
            >
              published cross-client results <span aria-hidden="true">↗</span>
            </a>{' '}
            (not auto-imported into this local session).
          </p>
        )}
        <p className="field-note">SIMULATED rows are examples. Other sources are supplied by the observer.</p>
      </section>
    </>
  );
}
