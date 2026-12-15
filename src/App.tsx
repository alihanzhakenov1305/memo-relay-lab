import { Icon } from './Icon';
import { Matrix, Report } from './Reports';
import { Inspector } from './ProtocolInspector';
import { Handoff } from './Handoff';
import { StressPack } from './StressPack';
import { APP_VERSION } from './version';
import { MemoComparison } from './MemoComparison';
import type { MatrixRow } from './exports';
import { BLOCKED, guardInput, guardJson } from './guard';
import recording from 'virtual:recording';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { ORCHARD_TEST_FIXTURE, requireOrchardTestnet, validZipAddress } from './address';
import { formatAmount, generateZip321, memoToText, parseAmount, parseZip321, textToMemo } from './zip321';
import {
  MAX_OBSERVATION_BYTES,
  MEMO_DIAGNOSTIC_TEXT,
  parseObservation,
  reconcile,
  type Observation,
  type RequestEvidence,
} from './reconcile';

const DEMO = { address: ORCHARD_TEST_FIXTURE, amount: '0.001', memo: 'MRL-20261212-A-B' };
const BLANK = { address: '', amount: '0.001', memo: '' };
const SOURCE: Record<Observation['source'], string> = {
  SIMULATED: 'Simulated fixture · not Testnet evidence',
  LOCAL_WATCHER: 'Local watcher · wallet CSV',
  MANUAL_WALLET: 'Manual observation · wallet B',
  RECORDED_TESTNET: 'Imported as recorded · provenance not independently verified',
};
const DETAIL: Record<string, string> = {
  REQUEST_INVALID: 'Enter a valid request first.',
  NO_OBSERVATION: 'Import an observation or enter what wallet B displays.',
  UNCONFIRMED: 'Wallet B has not confirmed this observation.',
  RECHECK_REQUESTED: 'Refresh wallet B before relying on this observation.',
  PRE_NU8: 'The supplied block height predates NU8.',
  NO_CONFIRMATION_METADATA: 'Block height or confirmation count was not supplied.',
  DUPLICATE_CANDIDATES: 'More than one received output matches this request.',
  DUPLICATE_OBSERVATION: 'This observation was already applied.',
  CONFIRMATION_REGRESSED: 'Confirmation metadata moved backwards.',
  ZERO_CONFIRMATIONS: 'The observation reports zero confirmations. Wait for a block and check again.',
  NO_MATCHING_OUTPUT: 'Wallet B listed no matching received output.',
  BLOCK_CHANGED: 'Block height changed. Check the wallet again.',
  OBSERVATION_CHANGED: 'This observation changed since it was first applied.',
  AMOUNT_MISMATCH: 'The received amount differs.',
  MEMO_MISMATCH: 'The received memo differs.',
  MEMO_MISSING: 'No memo was supplied by the observer.',
  CSV_MEMO_UNAVAILABLE: 'A blank CSV cell cannot establish what memo arrived.',
  AMOUNT_MISSING: 'No amount was supplied by the observer.',
  ...MEMO_DIAGNOSTIC_TEXT,
};
type Draft = typeof DEMO;
type Mode = 'recorded' | 'pass' | 'mismatch' | 'live';
type Manual = {
  build: string;
  height: string;
  confirmations: string;
  txid: string;
  amount: string;
  memo: string;
  status: Observation['status'];
};
const EMPTY_MANUAL: Manual = {
  build: '',
  height: '',
  confirmations: '',
  txid: '',
  amount: '',
  memo: '',
  status: 'CONFIRMED',
};
const WATCHER_NOTES: Record<string, string> = {
  CSV_MEMO_UNAVAILABLE: 'Memo unavailable. Run sync and enhance again, then check wallet B.',
  MEMO_CANDIDATE: 'Only the memo correlated. Check the received amount in wallet B.',
  AMOUNT_ONLY_CANDIDATE: 'Only the amount correlated; this could be a different payment.',
  AMBIGUOUS_CSV_CANDIDATES: 'More than one candidate. Check wallet B or use a fresh test code.',
  NO_CSV_CANDIDATE: 'No matching output yet. Wait for the block, then run the watcher again.',
  GET_INFO_FAILED: 'The watcher could not query the wallet endpoint.',
  TESTNET_NU8_NOT_OBSERVED: 'The endpoint did not report a post-NU8 Testnet tip.',
  SYNC_FAILED: 'Wallet sync failed.',
  ENHANCE_FAILED: 'Wallet memo retrieval failed.',
  LIST_TX_FAILED: 'The watcher could not read the wallet history.',
  CSV_UNSUPPORTED: 'The wallet history layout was unexpected. Try manual entry.',
};
const EMPTY_STATE = { current: null as Observation | null, previous: null as Observation | null };
const MAX_FILE = MAX_OBSERVATION_BYTES;

function simulated(mode: 'pass' | 'mismatch'): Observation {
  return {
    schemaVersion: 1,
    source: 'SIMULATED',
    network: 'TESTNET',
    walletBuild: 'fixture 1.0.0',
    status: 'CONFIRMED',
    blockHeight: 4_737_005,
    confirmations: 2,
    amountZatoshi: '100000',
    memoEncoding: 'WALLET_TEXT',
    memoText: mode === 'pass' ? DEMO.memo : 'MRL-20261212-A-X',
  };
}
function newToken() {
  return (
    'MRL-' +
    Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}
function summary(error: unknown) {
  if (error instanceof Error) return error.message.slice(0, 160);
  return 'Invalid input.';
}
function shapeRequest(draft: Draft): { evidence: RequestEvidence; uri: string } {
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
function asFreshDraft(uri: string): Draft {
  const { payments } = parseZip321(uri, validZipAddress);
  if (payments.length !== 1) throw new Error('Valid ZIP-321, but this lab accepts one payment only.');
  const p = payments[0];
  if (p.amount === undefined || p.amount <= 0n || !p.memo?.length)
    throw new Error('This lab requires a positive amount and a memo.');
  const memo = memoToText(p.memo);
  return { address: requireOrchardTestnet(p.address), amount: formatAmount(p.amount), memo };
}
function memoBytes(text: string) {
  return new TextEncoder().encode(text).length;
}
function shorten(s: string) {
  return s.length > 32 ? s.slice(0, 14) + '…' + s.slice(-8) : s;
}

export function App() {
  const [mode, setMode] = useState<Mode>(recording ? 'recorded' : 'pass');
  const [draft, setDraft] = useState<Draft>(recording ? BLANK : DEMO);
  const [confirmedAddress, setConfirmedAddress] = useState(false);
  const [obs, setObs] = useState<typeof EMPTY_STATE>({
    ...EMPTY_STATE,
    current: recording ? null : simulated('pass'),
  });
  const [senderBuild, setSenderBuild] = useState('');
  const [manual, setManual] = useState<Manual>(EMPTY_MANUAL);
  const [obsError, setObsError] = useState('');
  const [imported, setImported] = useState('');
  const [uriInput, setUriInput] = useState('');
  const [uriError, setUriError] = useState('');
  const [qr, setQr] = useState<{ uri: string; image: string } | null>(null);
  const [qrError, setQrError] = useState<{ uri: string; message: string } | null>(null);
  const [copyNotice, setCopyNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState('Workbench');
  const [warning, setWarning] = useState('');
  const [rows, setRows] = useState<MatrixRow[]>([]);
  const [drag, setDrag] = useState(false);
  const [emptyMemo, setEmptyMemo] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const replay = mode === 'recorded' ? recording : null;
  const obsEpoch = useRef(0);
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
  const verdict = replay?.verdict ?? reconcile(evidence, observation, obs.previous);

  useEffect(() => {
    if (!qrAllowed) {
      setQr(null);
      setQrError(null);
      return;
    }
    let active = true;
    void QRCode.toDataURL(uri, {
      errorCorrectionLevel: 'M',
      margin: 3,
      width: 224,
      color: { dark: '#17201D', light: '#FFFFFF' },
    })
      .then((image) => {
        if (active) setQr({ uri, image });
      })
      .catch(() => {
        if (active) setQrError({ uri, message: 'QR could not be rendered locally.' });
      });
    return () => {
      active = false;
    };
  }, [uri, qrAllowed]);

  function invalidateReport() {
    setRevision((v) => v + 1);
  }
  function demo(next: Mode) {
    obsEpoch.current++;
    invalidateReport();
    setMode(next);
    setEmptyMemo(false);
    setWarning('');
    setDraft(next === 'recorded' ? BLANK : next === 'live' ? { ...BLANK, memo: newToken() } : DEMO);
    setConfirmedAddress(false);
    setObs({ ...EMPTY_STATE, current: next === 'live' || next === 'recorded' ? null : simulated(next) });
    setManual(EMPTY_MANUAL);
    setSenderBuild('');
    setObsError('');
    setImported('');
    setUriInput('');
    setUriError('');
    setCopyNotice('');
  }
  function updateDraft(patch: Partial<Draft>) {
    obsEpoch.current++;
    invalidateReport();
    setDraft((old) => ({ ...old, ...patch }));
    if (patch.address !== undefined) setConfirmedAddress(false);
    if (mode !== 'live') {
      setMode('live');
      setConfirmedAddress(false);
    }
    setObs(EMPTY_STATE);
    setManual(EMPTY_MANUAL);
    setEmptyMemo(false);
    setImported('');
    setObsError('');
    setCopyNotice('');
  }
  /** Start (or continue) a live test with a stress-pack memo, keeping a live recipient address. */
  function loadStressMemo(memo: string) {
    obsEpoch.current++;
    invalidateReport();
    if (mode === 'live') setDraft((old) => ({ ...old, memo }));
    else {
      setMode('live');
      setDraft({ ...BLANK, memo });
      setConfirmedAddress(false);
    }
    setObs(EMPTY_STATE);
    setManual(EMPTY_MANUAL);
    setEmptyMemo(false);
    setImported('');
    setObsError('');
    setCopyNotice('');
    setWarning('');
    setPage('Workbench');
    window.scrollTo({ top: 0 });
  }
  function observe(value: Observation) {
    invalidateReport();
    setObs((old) => ({ current: value, previous: old.current }));
  }
  async function importObservation(file?: File) {
    if (!file) return;
    const stamp = ++obsEpoch.current;
    setWarning('');
    setImported('');
    setObsError('');
    try {
      if (file.size > MAX_FILE) throw new Error('Observation file exceeds 32 KB.');
      const bytes = await file.arrayBuffer();
      let raw: string;
      try {
        raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        throw new Error('Use a UTF-8 JSON file.');
      }
      const value = parseObservation(guardJson(raw));
      if (stamp !== obsEpoch.current) return;
      if (mode === 'live' && isFixture && value.source !== 'SIMULATED')
        throw new Error('The public fixture is for simulation only.');
      if (mode !== 'live' && value.source !== 'SIMULATED')
        throw new Error('Start a New Live Test before importing wallet evidence.');
      if (!evidence && value.source !== 'SIMULATED')
        throw new Error('Prepare the request before importing wallet evidence.');
      observe(value);
      setImported('Observation JSON imported locally.');
    } catch (error) {
      if (stamp === obsEpoch.current)
        setObsError(
          error instanceof DOMException
            ? 'Could not read this file. Choose a local JSON file.'
            : summary(error),
        );
    }
  }
  function applyManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    obsEpoch.current++;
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
      const value = parseObservation({
        schemaVersion: 1,
        network: 'TESTNET',
        source: 'MANUAL_WALLET',
        status: manual.status,
        walletBuild: manual.build,
        ...(manual.amount ? { amountZatoshi: parseAmount(manual.amount).toString() } : {}),
        ...(manual.memo || emptyMemo ? { memoText: manual.memo, memoEncoding: 'WALLET_TEXT' } : {}),
        ...(manual.txid ? { txid: manual.txid } : {}),
        blockHeight: count(manual.height, 'Block height'),
        confirmations: count(manual.confirmations, 'Confirmations'),
      });
      observe(value);
    } catch (error) {
      setObsError(summary(error));
    }
  }
  async function copyUri() {
    if (!qrAllowed || mode !== 'live') return;
    try {
      await navigator.clipboard.writeText(uri);
      setCopyNotice('Copied the unredacted request to your clipboard.');
    } catch {
      setCopyNotice('Clipboard unavailable. Select the URI text to copy it manually.');
    }
  }
  const amount = evidence ? formatAmount(evidence.amountZatoshi) : null;
  const seenAmount =
    observation?.amountZatoshi !== undefined ? formatAmount(BigInt(observation.amountZatoshi)) : null;
  const obsSource = replay?.observation?.source ?? observation?.source;
  const icon = verdict.status === 'MATCH' ? 'check' : 'minus';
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
            {['Workbench', 'ZIP-321 Inspector', 'Stress Pack', 'Matrix'].map((name) => (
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
      <main className="shell">
        {warning && (
          <div className="warning" role="alert">
            {warning}
          </div>
        )}
        <div hidden={page !== 'ZIP-321 Inspector'}>
          <Inspector />
        </div>
        {page === 'Stress Pack' && <StressPack use={loadStressMemo} />}
        {page === 'Matrix' && (
          <Matrix
            rows={rows}
            clear={() => {
              setRows([]);
              invalidateReport();
            }}
          />
        )}
        <div hidden={page !== 'Workbench'}>
          <section className="intro" aria-labelledby="title">
            <div className="eyebrow">
              <span /> ZCASH / WALLET QA
            </div>
            <h1 id="title">Did the memo arrive?</h1>
            <p>Compare a shielded request with wallet B’s receipt, then share a redacted report.</p>
          </section>
          <nav className="scenario" aria-label="Quick scenarios">
            <span className="micro scenario-label">SCENARIO</span>
            {recording && (
              <button className="choice" aria-pressed={!!replay} onClick={() => demo('recorded')}>
                Recorded Testnet
              </button>
            )}
            <button
              type="button"
              className="choice"
              aria-pressed={mode === 'pass'}
              onClick={() => demo('pass')}
            >
              <Icon name="check" />
              Demo Pass
            </button>
            <button
              type="button"
              className="choice mismatch-choice"
              aria-pressed={mode === 'mismatch'}
              onClick={() => demo('mismatch')}
            >
              <Icon name="minus" />
              Simulated Mismatch <span className="choice-note">(Memo Corrupted)</span>
            </button>
            <button
              type="button"
              className="choice"
              aria-pressed={mode === 'live'}
              onClick={() => demo('live')}
            >
              <Icon name="plus" />
              New Live Test
            </button>
            <span className="scenario-note">
              {replay
                ? 'RECORDED_TESTNET · redacted replay'
                : mode === 'pass'
                  ? 'Simulated Placeholder · no transfer'
                  : mode === 'mismatch'
                    ? 'Simulated · one altered character'
                    : 'Use only your own funded Testnet wallets'}
            </span>
          </nav>
          <nav className="jump" aria-label="Comparison steps">
            {['Request', 'Observation', 'Verdict'].map((label, index) => (
              <button
                key={label}
                onClick={() => {
                  const step = document.querySelectorAll<HTMLElement>('.work-grid h2, .verdict h2')[index];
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
                    <p>Local watcher · wallet display text · self-reported</p>
                  </div>
                </div>
                <div className="panel-content">
                  <strong>{replay.observation.walletBuild ?? 'Build withheld'}</strong>
                  <p>
                    Height {replay.observation.blockHeight ?? 'unavailable'} · Confirmations{' '}
                    {replay.observation.confirmations ?? 'unavailable'}
                  </p>
                </div>
              </section>
            </div>
          ) : (
            <div className="work-grid">
              <section className="panel" aria-labelledby="request-title">
                <div className="panel-top">
                  <span className="step">01</span>
                  <div>
                    <h2 id="request-title">Request</h2>
                    <p>Build the payment you expect wallet B to receive.</p>
                  </div>
                </div>
                <div className="panel-content">
                  <label className="field">
                    Orchard-only Testnet address
                    <input
                      className="mono"
                      value={draft.address}
                      maxLength={1024}
                      placeholder="utest1…"
                      spellCheck={false}
                      autoComplete="off"
                      onChange={(event) => updateDraft({ address: event.target.value })}
                    />
                  </label>
                  <div className="field-note" aria-live="polite">
                    {requestError ? (
                      <span className="error">{requestError}</span>
                    ) : evidence ? (
                      <span className="address-ok">
                        <Icon name="check" size={13} /> Orchard-only · checksum valid
                        {isFixture ? ' · public fixture, do not send' : ''}
                      </span>
                    ) : (
                      'Use an address freshly verified in wallet B.'
                    )}
                  </div>
                  <div className="request-row">
                    <label className="field">
                      Amount <span className="unit">TAZ</span>
                      <input
                        className="mono"
                        autoComplete="off"
                        value={draft.amount}
                        maxLength={32}
                        inputMode="decimal"
                        onChange={(event) => updateDraft({ amount: event.target.value })}
                      />
                      <small className="mono">
                        {evidence
                          ? evidence.amountZatoshi.toString() + ' zatoshi'
                          : 'Up to 8 decimal places'}
                      </small>
                    </label>
                    <div className="memo-field">
                      <div className="field">
                        <label htmlFor="request-memo">Memo code</label>
                        <textarea
                          id="request-memo"
                          className="mono memo-input"
                          rows={1}
                          value={draft.memo}
                          maxLength={512}
                          spellCheck={false}
                          autoComplete="off"
                          onChange={(event) => updateDraft({ memo: event.target.value })}
                        />
                      </div>
                      <small className="mono byte-count" aria-live="polite">
                        {memoBytes(draft.memo)} / 512 bytes · UTF-8
                      </small>
                      <button
                        className="link-btn"
                        type="button"
                        onClick={() => updateDraft({ memo: newToken() })}
                      >
                        Generate code <Icon name="arrow" size={12} />
                      </button>
                    </div>
                  </div>
                  {mode === 'live' && evidence && !isFixture && (
                    <label className="checkline">
                      <input
                        type="checkbox"
                        checked={confirmedAddress}
                        onChange={(event) => setConfirmedAddress(event.target.checked)}
                      />
                      I verified this address in our own wallet B.
                    </label>
                  )}
                  <div className="payload">
                    <div className="qr-box">
                      {qrAllowed && qr?.uri === uri ? (
                        <img alt="Local ZIP-321 QR code" src={qr.image} width="99" height="99" />
                      ) : (
                        <span className="micro">NO QR</span>
                      )}
                    </div>
                    <div className="payload-info">
                      <div className="micro">ZIP-321 / LOCAL QR</div>
                      <div className="payload-main">
                        {uri
                          ? '1 recipient · ' + (evidence?.memo.length ?? 0) + ' memo bytes'
                          : 'Waiting for a valid request'}
                      </div>
                      <div className="payload-note">
                        {qrAllowed && qrError?.uri === uri
                          ? qrError.message
                          : isFixture
                            ? 'Fixture QR only. Do not scan to pay.'
                            : qrAllowed
                              ? 'The QR contains the unredacted request.'
                              : 'Confirm ownership before showing a live QR.'}
                      </div>
                      <div className="inline-actions">
                        {uri && (
                          <details>
                            <summary>Parsed ZIP-321</summary>
                            <dl>
                              <dt>Receiver</dt>
                              <dd>{shorten(evidence!.address)}</dd>
                              <dt>zatoshi</dt>
                              <dd>{evidence!.amountZatoshi.toString()}</dd>
                              <dt>Memo</dt>
                              <dd>{draft.memo}</dd>
                            </dl>
                            {qrAllowed && <code className="uri">{uri}</code>}
                          </details>
                        )}
                        {qrAllowed && mode === 'live' && (
                          <button className="link-btn" type="button" onClick={() => void copyUri()}>
                            <Icon name="copy" size={13} />
                            Copy URI
                          </button>
                        )}
                      </div>
                      {copyNotice && (
                        <span role="status" className="payload-note">
                          {copyNotice}
                        </span>
                      )}
                    </div>
                  </div>
                  <details className="fold">
                    <summary>Request details &amp; URI inspector</summary>
                    <label className="field">
                      Sender wallet build (optional)
                      <input
                        autoComplete="off"
                        className="mono"
                        value={senderBuild}
                        maxLength={80}
                        placeholder="zcash-devtool@8e760fe8"
                        onChange={(event) => {
                          invalidateReport();
                          setSenderBuild(event.target.value);
                        }}
                      />
                    </label>
                    <p className="field-note">
                      Only the public sample can fill this form. Use ZIP-321 Inspector for other URIs.
                    </p>
                    <label className="field">
                      ZIP-321 URI
                      <textarea
                        autoComplete="off"
                        className="mono"
                        rows={2}
                        value={uriInput}
                        maxLength={16384}
                        spellCheck={false}
                        onChange={(event) => setUriInput(event.target.value)}
                      />
                    </label>
                    <button
                      type="button"
                      className="button"
                      onClick={() => {
                        setUriError('');
                        try {
                          const inspected = asFreshDraft(uriInput);
                          if (inspected.address !== ORCHARD_TEST_FIXTURE)
                            throw new Error(
                              'Inspection only. Enter a fresh address from wallet B in New Live Test.',
                            );
                          updateDraft(inspected);
                        } catch (e) {
                          setUriError(summary(e));
                        }
                      }}
                    >
                      Validate and use request
                    </button>
                    {uriError && (
                      <p className="error" role="alert">
                        {uriError}
                      </p>
                    )}
                  </details>
                </div>
              </section>
              <section className="panel" aria-labelledby="observation-title">
                <div className="panel-top">
                  <span className="step">02</span>
                  <div>
                    <h2 id="observation-title">Observation</h2>
                    <p>Bring back what the recipient actually saw.</p>
                  </div>
                </div>
                <div className="panel-content observation">
                  <div
                    className={'obs-top' + (drag ? ' dragging' : '')}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDrag(true);
                    }}
                    onDragLeave={() => setDrag(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDrag(false);
                      obsEpoch.current++;
                      if (e.dataTransfer.files.length === 1) void importObservation(e.dataTransfer.files[0]);
                      else setObsError('Drop one JSON file at a time.');
                    }}
                  >
                    <button
                      type="button"
                      className="button import-btn"
                      onClick={() => picker.current?.click()}
                    >
                      <Icon name="upload" />
                      Import Observation JSON
                    </button>
                    <input
                      ref={picker}
                      id="observation-file"
                      type="file"
                      accept=".json,application/json"
                      hidden
                      onChange={(event) => {
                        void importObservation(event.currentTarget.files?.[0]);
                        event.currentTarget.value = '';
                      }}
                    />
                    <span className="field-note">or drop a file here</span>
                    {imported && (
                      <span className="field-note" role="status">
                        {imported}
                      </span>
                    )}
                  </div>
                  {observation ? (
                    <div className="observation-data">
                      <div className="obs-source">
                        <span className="tag">{obsSource}</span>
                        <span>{SOURCE[observation.source]}</span>
                      </div>
                      <dl className="metadata">
                        <div>
                          <dt>Wallet build</dt>
                          <dd>{observation.walletBuild}</dd>
                        </div>
                        <div>
                          <dt>Block height</dt>
                          <dd>{observation.blockHeight?.toLocaleString('en-US') ?? 'Not supplied'}</dd>
                        </div>
                        <div>
                          <dt>Wallet status</dt>
                          <dd>{observation.status}</dd>
                        </div>
                        <div>
                          <dt>Confirmations</dt>
                          <dd>{observation.confirmations?.toString() ?? 'Not supplied'}</dd>
                        </div>
                      </dl>
                      {observation.source === 'LOCAL_WATCHER' &&
                        observation.reason &&
                        Object.hasOwn(WATCHER_NOTES, observation.reason) && (
                          <div role="status" className="payload-note">
                            {WATCHER_NOTES[observation.reason]}
                          </div>
                        )}
                      <div className="payload-note">
                        Memo evidence:{' '}
                        {observation.memoEncoding === 'RAW_BYTES'
                          ? 'raw bytes'
                          : observation.memoEncoding === 'WALLET_TEXT'
                            ? 'wallet display text'
                            : 'not supplied'}
                      </div>
                    </div>
                  ) : (
                    <div className="empty-observation">
                      <Icon name="minus" />
                      <p>No observation yet.</p>
                      <small>Use a watcher file or record wallet B below.</small>
                    </div>
                  )}
                  {evidence && <Handoff key={uri} amount={evidence.amountZatoshi} memo={draft.memo} />}
                  <details className="fold">
                    <summary>Enter wallet B data manually</summary>
                    <form autoComplete="off" className="manual" onSubmit={applyManual}>
                      <div className="manual-grid">
                        <label className="field">
                          Wallet build
                          <input
                            className="mono"
                            value={manual.build}
                            maxLength={80}
                            placeholder="zcash-devtool@8e760fe8"
                            onChange={(event) => setManual({ ...manual, build: event.target.value })}
                          />
                        </label>
                        <label className="field">
                          Block height
                          <input
                            className="mono"
                            inputMode="numeric"
                            value={manual.height}
                            maxLength={9}
                            onChange={(event) => setManual({ ...manual, height: event.target.value })}
                          />
                        </label>
                        <label className="field">
                          Wallet status
                          <select
                            value={manual.status}
                            onChange={(event) =>
                              setManual({ ...manual, status: event.target.value as Manual['status'] })
                            }
                          >
                            <option>CONFIRMED</option>
                            <option>PENDING</option>
                            <option>NEEDS_RECHECK</option>
                          </select>
                        </label>
                        <label className="field">
                          Confirmations
                          <input
                            className="mono"
                            inputMode="numeric"
                            value={manual.confirmations}
                            maxLength={9}
                            onChange={(event) => setManual({ ...manual, confirmations: event.target.value })}
                          />
                        </label>
                        <label className="field">
                          Observed amount (TAZ)
                          <input
                            className="mono"
                            inputMode="decimal"
                            value={manual.amount}
                            maxLength={32}
                            onChange={(event) => setManual({ ...manual, amount: event.target.value })}
                          />
                        </label>
                        <label className="field">
                          Optional txid
                          <input
                            id="transaction"
                            className="mono"
                            value={manual.txid}
                            maxLength={64}
                            spellCheck={false}
                            onChange={(event) => setManual({ ...manual, txid: event.target.value })}
                          />
                        </label>
                      </div>
                      <label className="field">
                        Observed memo
                        <textarea
                          autoComplete="off"
                          className="mono"
                          value={manual.memo}
                          maxLength={512}
                          rows={2}
                          spellCheck={false}
                          onChange={(event) => {
                            setEmptyMemo(false);
                            setManual({ ...manual, memo: event.target.value });
                          }}
                        />
                      </label>
                      {!manual.memo && (
                        <label className="checkline">
                          <input
                            type="checkbox"
                            checked={emptyMemo}
                            onChange={(e) => setEmptyMemo(e.target.checked)}
                          />
                          Wallet explicitly shows an empty memo
                        </label>
                      )}
                      <button className="button" type="submit">
                        Apply observation
                      </button>
                    </form>
                  </details>
                  {obsError && (
                    <p className="error" role="alert">
                      {obsError}
                    </p>
                  )}
                </div>
              </section>
            </div>
          )}
          <section className="panel verdict" aria-labelledby="verdict-title">
            <div className="panel-top verdict-heading">
              <span className="step">03</span>
              <div>
                <h2 id="verdict-title">Verdict &amp; Redacted Report</h2>
                <p>Compare the request and the recipient’s observation.</p>
              </div>
              <div
                className={'verdict-chip ' + verdict.status.toLowerCase()}
                data-testid="verdict"
                aria-live="polite"
              >
                <Icon name={icon} />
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
                        <td className="mono">{evidence ? draft.memo : '—'}</td>
                        <td>
                          <MemoComparison
                            expected={draft.memo}
                            observation={observation}
                            bad={verdict.memoDiff}
                          />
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
                {obsSource === 'SIMULATED' && (
                  <p className="privacy-note">Simulated outcome. No transaction or compatibility claim.</p>
                )}
              </div>
              <Report
                key={revision}
                request={evidence}
                observation={observation}
                verdict={verdict}
                replay={replay}
                record={(row) => setRows((old) => [...old, row])}
              />
            </div>
          </section>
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
