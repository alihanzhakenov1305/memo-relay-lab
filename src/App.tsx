import { useRef, useState } from 'react';
import recording from 'virtual:recording';
import { Icon } from './Icon';
import { Matrix } from './Reports';
import { Inspector } from './ProtocolInspector';
import { StressPack } from './StressPack';
import { RequestPanel } from './RequestPanel';
import { ObservationPanel } from './ObservationPanel';
import { VerdictPanel } from './VerdictPanel';
import { APP_VERSION } from './version';
import type { MatrixRow } from './exports';
import { BLOCKED, guardInput, guardJson } from './guard';
import { ORCHARD_TEST_FIXTURE } from './address';
import { parseAmount } from './zip321';
import {
  MAX_OBSERVATION_BYTES,
  NU8_HEIGHT,
  parseObservation,
  reconcile,
  type Observation,
  type ReconciliationHistory,
} from './reconcile';
import {
  BLANK,
  DEMO,
  DIAGNOSTICS,
  diagnosticReplay,
  EMPTY_STATE,
  newToken,
  shapeRequest,
  simulated,
  summary,
  type Draft,
  type Manual,
  type ManualCounts,
  type Mode,
} from './lab';

const PAGES = ['Workbench', 'ZIP-321 Inspector', 'Stress Pack', 'Matrix'] as const;
type Page = (typeof PAGES)[number];

export function App() {
  const [mode, setMode] = useState<Mode>(recording ? 'recorded' : 'pass');
  const [draft, setDraft] = useState<Draft>(recording ? BLANK : DEMO);
  const [confirmedAddress, setConfirmedAddress] = useState(false);
  const [obs, setObs] = useState<typeof EMPTY_STATE>({
    ...EMPTY_STATE,
    current: recording ? null : simulated('pass'),
  });
  const [senderBuild, setSenderBuild] = useState('');
  const [obsError, setObsError] = useState('');
  const [importState, setImportState] = useState<'idle' | 'reading' | 'rejected' | 'confirmed'>('idle');
  const [imported, setImported] = useState('');
  const [revision, setRevision] = useState(0);
  const [session, setSession] = useState(0);
  const [page, setPage] = useState<Page>('Workbench');
  const [warning, setWarning] = useState('');
  const [rows, setRows] = useState<MatrixRow[]>([]);
  const history = useRef<ReconciliationHistory>(new Map());
  const obsEpoch = useRef(0);

  const diagnostic = DIAGNOSTICS.find(({ id }) => id === mode);
  const replay = mode === 'recorded' ? recording : null;
  let request: ReturnType<typeof shapeRequest> | null = null;
  let requestError = '';
  try {
    request = shapeRequest(draft);
  } catch (error) {
    requestError = draft.address ? summary(error) : '';
  }
  const evidence = request
    ? { ...request.evidence, ...(senderBuild ? { walletBuild: senderBuild } : {}) }
    : null;
  const isFixture = evidence?.address === ORCHARD_TEST_FIXTURE;
  const uri = request?.uri ?? '';
  const qrAllowed = !!uri && (mode !== 'live' || (confirmedAddress && !isFixture));
  const observation = obs.current;
  const verdict = replay?.verdict ?? obs.verdict ?? reconcile(evidence, observation);

  /** Any change to the request or observation invalidates pending imports and the report. */
  function resetObservation() {
    obsEpoch.current++;
    setRevision((v) => v + 1);
    history.current.clear();
    setImportState('idle');
    setObs(EMPTY_STATE);
    setImported('');
    setObsError('');
  }
  function demo(next: Mode) {
    resetObservation();
    setSession((v) => v + 1);
    setMode(next);
    setWarning('');
    setConfirmedAddress(false);
    setSenderBuild('');
    if (next === 'recorded' || next === 'live') {
      setDraft(next === 'recorded' ? BLANK : { ...BLANK, memo: newToken() });
    } else if (next === 'pass' || next === 'mismatch') {
      setDraft(DEMO);
      setObs({ ...EMPTY_STATE, current: simulated(next) });
    } else {
      const { draft, current, verdict } = diagnosticReplay(next);
      setDraft(draft);
      setObs({ ...EMPTY_STATE, current, verdict });
    }
  }
  function updateDraft(patch: Partial<Draft>) {
    resetObservation();
    setDraft((old) => ({ ...old, ...patch }));
    if (patch.address !== undefined || mode !== 'live') setConfirmedAddress(false);
    if (mode !== 'live') setMode('live');
  }
  /** Start (or continue) a live test with a stress-pack memo, keeping a live recipient address. */
  function loadStressMemo(memo: string) {
    resetObservation();
    if (mode === 'live') setDraft((old) => ({ ...old, memo }));
    else {
      setSession((v) => v + 1);
      setMode('live');
      setDraft({ ...BLANK, memo });
      setConfirmedAddress(false);
    }
    setWarning('');
    setPage('Workbench');
    window.scrollTo({ top: 0 });
  }
  function observe(value: Observation, manualCounts: ManualCounts | null = null) {
    setRevision((v) => v + 1);
    setImportState('idle');
    setObs({ current: value, manualCounts, verdict: reconcile(evidence, value, history.current) });
  }
  async function importObservation(file?: File) {
    if (!file) return;
    const stamp = ++obsEpoch.current;
    setImportState('reading');
    setWarning('');
    setImported('');
    setObsError('');
    try {
      if (file.size > MAX_OBSERVATION_BYTES) throw new Error('Observation file exceeds 32 KB.');
      const bytes = await file.arrayBuffer();
      let raw: string;
      try {
        raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        throw new Error('Use a UTF-8 JSON file.');
      }
      const input = guardJson(raw);
      if (input && typeof input === 'object' && 'source' in input && input.source === 'RECORDED_TESTNET')
        throw new Error('Invalid observation: RECORDED_TESTNET is reserved for the built-in replay loader.');
      const value = parseObservation(input);
      if (stamp !== obsEpoch.current) return;
      if (mode === 'live' && isFixture && value.source !== 'SIMULATED')
        throw new Error('The public fixture is for simulation only.');
      if (mode !== 'live' && value.source !== 'SIMULATED')
        throw new Error('Start a New Live Test before importing wallet evidence.');
      if (!evidence && value.source !== 'SIMULATED')
        throw new Error('Prepare the request before importing wallet evidence.');
      if (diagnostic) setMode('pass');
      observe(value);
      setImported('Observation JSON imported locally.');
    } catch (error) {
      if (stamp !== obsEpoch.current) return;
      setImportState('rejected');
      setObsError(
        error instanceof DOMException
          ? 'Could not read this file. Choose a local JSON file.'
          : summary(error),
      );
    }
  }
  function applyManual(manual: Manual, emptyMemo: boolean) {
    obsEpoch.current++;
    if (importState === 'reading') setImportState('rejected');
    setObsError('');
    setImported('');
    try {
      if (mode !== 'live' || !evidence || isFixture)
        throw new Error('Start a New Live Test with your own recipient address.');
      const count = (s: string, label: string) => {
        if (!s) return undefined;
        if (!/^\d{1,9}$/.test(s)) throw new Error(label + ' must be an unsigned integer.');
        return parseInt(s, 10);
      };
      const height = count(manual.height, 'Block height');
      const confirmations = count(manual.confirmations, 'Confirmations');
      // Manual counts can flag a problem but cannot supply the missing hashes or node proof.
      observe(
        parseObservation({
          schemaVersion: 2,
          network: 'TESTNET',
          source: 'MANUAL_WALLET',
          status: confirmations === 0 ? 'PENDING' : manual.status,
          reason: height !== undefined && height < NU8_HEIGHT ? 'PRE_NU8' : undefined,
          walletBuild: manual.build,
          amountZatoshi: manual.amount ? parseAmount(manual.amount).toString() : null,
          memo: manual.memo || emptyMemo ? { encoding: 'WALLET_TEXT', text: manual.memo } : null,
          txid: manual.txid || null,
          output: null,
          chain: null,
        }),
        { height, confirmations },
      );
    } catch (error) {
      // Drop the displayed report without losing this request's recheck history.
      setObs(EMPTY_STATE);
      setRevision((v) => v + 1);
      setImportState('rejected');
      setObsError(summary(error));
    }
  }
  const verdictPanel = (
    <VerdictPanel
      verdict={verdict}
      evidence={evidence}
      observation={observation}
      replay={replay}
      memo={draft.memo}
      diagnostic={diagnostic?.explanation}
      revision={revision}
      exportBlocked={importState === 'reading' || importState === 'rejected'}
      importNotice={
        observation &&
        (importState === 'rejected' || importState === 'confirmed') && (
          <div className="warning" role="status">
            The latest import was rejected. The displayed result is from the{' '}
            {obs.manualCounts
              ? 'previous manual entry'
              : obs.verdict && !diagnostic
                ? 'previous file'
                : 'simulated demo'}
            .
            {importState === 'rejected' ? (
              <button type="button" className="link-btn" onClick={() => setImportState('confirmed')}>
                Allow export of previous result
              </button>
            ) : (
              ' Export of the previous result is enabled.'
            )}
          </div>
        )
      }
      record={(row) => setRows((old) => [...old, row])}
    />
  );
  function checkText(value: string, isTxid = false) {
    try {
      guardInput(value, isTxid);
      setWarning('');
      return true;
    } catch {
      setWarning(BLOCKED);
      return false;
    }
  }

  return (
    <div
      onPasteCapture={(e) => {
        const el = e.target;
        const value = e.clipboardData.getData('text/plain');
        if (!checkText(value, el instanceof HTMLInputElement && el.id === 'transaction')) e.preventDefault();
      }}
      onChangeCapture={(e) => {
        const el = e.target;
        if ((el instanceof HTMLInputElement && el.type === 'text') || el instanceof HTMLTextAreaElement) {
          if (!checkText(el.value, el.id === 'transaction')) e.stopPropagation();
        }
      }}
      onDrop={(e) => e.preventDefault()}
      onDragOver={(e) => e.preventDefault()}
      spellCheck={false}
    >
      <header className="top">
        <div className="top-inner">
          <div className="brand">
            <span className="brand-icon">
              <Icon name="logo" size={23} />
            </span>
            Memo Relay Lab<span className="version">V{APP_VERSION}</span>
          </div>
          <nav className="tabs" aria-label="Lab tools">
            {PAGES.map((name) => (
              <button
                key={name}
                aria-pressed={page === name}
                onClick={() => {
                  setPage(name);
                  setWarning('');
                }}
              >
                {name}
                {name === 'Matrix' && <span>{rows.length}</span>}
              </button>
            ))}
          </nav>
          <div className="environment">
            <span className="dot" aria-hidden="true" />
            <span>ZCASH TESTNET</span>
            <span className="top-divider" />
            <span>LOCAL ONLY</span>
          </div>
        </div>
      </header>
      <div className="ribbon">
        Runs entirely in your browser. No server, no tracking, and it never asks for keys.
      </div>
      <main className="shell">
        {warning && (
          <div className="warning" role="alert">
            {warning}
          </div>
        )}
        <div hidden={page !== 'ZIP-321 Inspector'}>
          <Inspector active={page === 'ZIP-321 Inspector'} />
        </div>
        {page === 'Stress Pack' && <StressPack use={loadStressMemo} />}
        {page === 'Matrix' && (
          <Matrix
            rows={rows}
            clear={() => {
              setRows([]);
              setRevision((v) => v + 1);
            }}
          />
        )}
        <div hidden={page !== 'Workbench'}>
          <div className="page-head">
            <section className="intro" aria-labelledby="title">
              <h1 id="title">Did the memo arrive?</h1>
            </section>
            <div className="hero-aside">
              <p className="tagline">
                Compare a shielded request with wallet B’s receipt, then share a redacted report.
              </p>
              <button type="button" className="link-btn" onClick={() => setPage('ZIP-321 Inspector')}>
                Inspect a payment URI <span aria-hidden="true">›</span>
              </button>
              <button type="button" className="link-btn" onClick={() => setPage('Stress Pack')}>
                Browse memos that break wallets <span aria-hidden="true">›</span>
              </button>
              <div className="hero-ext-links">
                <a
                  className="link-btn"
                  href="https://github.com/alihanzhakenov1305/memo-relay-lab/blob/main/docs/nu8-ecosystem-matrix.md"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Cross-client evidence <span aria-hidden="true">↗</span>
                </a>
                <span aria-hidden="true">·</span>
                <a
                  className="link-btn"
                  href="https://github.com/alihanzhakenov1305/memo-relay-lab/blob/main/docs/findings.md"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Reproduce parser findings <span aria-hidden="true">↗</span>
                </a>
              </div>
            </div>
          </div>
          <nav className="scenario" aria-label="Quick scenarios">
            {recording && (
              <button className="choice" aria-pressed={!!replay} onClick={() => demo('recorded')}>
                <span className="tile-icon" aria-hidden="true">
                  <Icon name="shield" size={22} />
                </span>
                <span className="tile-label">Recorded Testnet</span>
              </button>
            )}
            <button
              type="button"
              className="choice"
              aria-pressed={mode === 'pass'}
              onClick={() => demo('pass')}
            >
              <span className="tile-icon" aria-hidden="true">
                <Icon name="check" size={22} />
              </span>
              <span className="tile-label">Demo Pass</span>
            </button>
            <button
              type="button"
              className="choice mismatch-choice"
              aria-pressed={mode === 'mismatch'}
              onClick={() => demo('mismatch')}
            >
              <span className="tile-icon" aria-hidden="true">
                <Icon name="minus" size={22} />
              </span>
              <span className="tile-label">
                Simulated Mismatch <span className="choice-note">(Memo Corrupted)</span>
              </span>
            </button>
            <button
              type="button"
              className="choice"
              aria-pressed={mode === 'live'}
              onClick={() => demo('live')}
            >
              <span className="tile-icon" aria-hidden="true">
                <Icon name="plus" size={22} />
              </span>
              <span className="tile-label">New Live Test</span>
            </button>
          </nav>
          <nav className="diagnostics" aria-label="Judge diagnostic replays">
            <span className="micro">Judge diagnostics · simulated</span>
            {DIAGNOSTICS.map(({ id, name }) => (
              <button
                type="button"
                className="choice"
                key={id}
                aria-pressed={mode === id}
                onClick={() => demo(id)}
              >
                {name}
              </button>
            ))}
          </nav>
          <h2 className="section-title">
            The workbench.{' '}
            <span>
              {diagnostic
                ? 'Simulated · ' + diagnostic.name
                : replay
                  ? 'RECORDED_TESTNET · redacted replay'
                  : mode === 'pass'
                    ? 'Simulated Placeholder · no transfer'
                    : mode === 'mismatch'
                      ? 'Simulated · one altered character'
                      : 'Use only your own funded Testnet wallets'}
            </span>
          </h2>
          <nav className="jump" aria-label="Comparison steps">
            {['Request', 'Observation', 'Verdict'].map((label, index) => (
              <button
                key={label}
                onClick={() => {
                  const step = document.querySelectorAll<HTMLElement>('.work-grid h2')[index];
                  if (!step) return;
                  step.tabIndex = -1;
                  step.focus();
                  step.scrollIntoView({ block: 'start' });
                }}
              >
                0{index + 1} {label}
              </button>
            ))}
          </nav>
          {replay && replay.observation ? (
            <div className="work-grid">
              <section className="panel">
                <div className="panel-top">
                  <span className="step">01</span>
                  <div>
                    <h2>Recorded request</h2>
                    <p>Private request criteria were compared during promotion.</p>
                  </div>
                </div>
                <div className="panel-content">
                  <span className="tag">RECORDED_TESTNET</span>
                  <p>Redacted replay · no payment payload stored.</p>
                </div>
              </section>
              <section className="panel">
                <div className="panel-top">
                  <span className="step">02</span>
                  <div>
                    <h2>Observation</h2>
                    <p>Wallet B · {replay.observation.memoEncoding} · self-reported</p>
                  </div>
                </div>
                <div className="panel-content">
                  <strong>{replay.observation.walletBuild ?? 'Build withheld'}</strong>
                  <p>
                    {replay.observation.epoch} · {replay.observation.confirmationTier}
                  </p>
                </div>
              </section>
              {verdictPanel}
            </div>
          ) : (
            <div className="work-grid">
              <RequestPanel
                key={session}
                mode={mode}
                draft={draft}
                update={updateDraft}
                evidence={evidence}
                requestError={requestError}
                uri={uri}
                isFixture={isFixture}
                qrAllowed={qrAllowed}
                confirmedAddress={confirmedAddress}
                confirmAddress={setConfirmedAddress}
                senderBuild={senderBuild}
                setSenderBuild={(value) => {
                  setRevision((v) => v + 1);
                  setSenderBuild(value);
                }}
              />
              <ObservationPanel
                observation={observation}
                inclusion={verdict.inclusion}
                manualCounts={obs.manualCounts}
                evidence={evidence}
                memo={draft.memo}
                imported={imported}
                error={obsError}
                formKey={session + ':' + uri}
                importFile={(file) => void importObservation(file)}
                rejectDrop={() => {
                  obsEpoch.current++;
                  setImported('');
                  setImportState('rejected');
                  setObsError('Drop one JSON file at a time.');
                }}
                applyManual={applyManual}
              />
              {verdictPanel}
            </div>
          )}
        </div>
        <footer>
          <span>
            <Icon name="shield" size={14} /> Session memory only. Nothing is sent by this page.
          </span>
          <span className="mono">TESTNET / NU8 &nbsp; 42E13092</span>
        </footer>
      </main>
    </div>
  );
}
