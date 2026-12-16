import { useRef, useState, type FormEvent } from 'react';
import { Icon } from './Icon';
import { Handoff } from './Handoff';
import { EMPTY_MANUAL, SOURCE, WATCHER_NOTES, type Manual, type ManualCounts } from './lab';
import type { Observation, RequestEvidence, Verdict } from './reconcile';

type Props = {
  observation: Observation | null;
  inclusion: Verdict['inclusion'];
  manualCounts: ManualCounts | null;
  evidence: RequestEvidence | null;
  memo: string;
  imported: string;
  error: string;
  /** Changes whenever the request or scenario changes; resets the manual form. */
  formKey: string;
  importFile: (file?: File) => void;
  rejectDrop: () => void;
  applyManual: (manual: Manual, emptyMemo: boolean) => void;
};

function ManualEntry({ apply }: { apply: Props['applyManual'] }) {
  const [manual, setManual] = useState<Manual>(EMPTY_MANUAL);
  const [emptyMemo, setEmptyMemo] = useState(false);
  const set = (patch: Partial<Manual>) => setManual((old) => ({ ...old, ...patch }));
  return (
    <form
      autoComplete="off"
      className="manual"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        apply(manual, emptyMemo);
      }}
    >
      <div className="manual-grid">
        <label className="field">
          Wallet build
          <input
            className="mono"
            value={manual.build}
            maxLength={80}
            placeholder="zcash-devtool@8e760fe8"
            onChange={(event) => set({ build: event.target.value })}
          />
        </label>
        <label className="field">
          Block height
          <input
            className="mono"
            inputMode="numeric"
            value={manual.height}
            maxLength={9}
            onChange={(event) => set({ height: event.target.value })}
          />
        </label>
        <label className="field">
          Wallet status
          <select
            value={manual.status}
            onChange={(event) => set({ status: event.target.value as Manual['status'] })}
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
            onChange={(event) => set({ confirmations: event.target.value })}
          />
        </label>
        <label className="field">
          Observed amount (TAZ)
          <input
            className="mono"
            inputMode="decimal"
            value={manual.amount}
            maxLength={32}
            onChange={(event) => set({ amount: event.target.value })}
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
            onChange={(event) => set({ txid: event.target.value })}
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
            set({ memo: event.target.value });
          }}
        />
      </label>
      {!manual.memo && (
        <label className="checkline">
          <input type="checkbox" checked={emptyMemo} onChange={(e) => setEmptyMemo(e.target.checked)} />
          Wallet explicitly shows an empty memo
        </label>
      )}
      <button className="button" type="submit">
        Apply observation
      </button>
    </form>
  );
}

export function ObservationPanel(props: Props) {
  const { observation, evidence } = props;
  const picker = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  return (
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
            if (e.dataTransfer.files.length === 1) props.importFile(e.dataTransfer.files[0]);
            else props.rejectDrop();
          }}
        >
          <button type="button" className="button import-btn" onClick={() => picker.current?.click()}>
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
              props.importFile(event.currentTarget.files?.[0]);
              event.currentTarget.value = '';
            }}
          />
          <span className="field-note">or drop a file here</span>
          {props.imported && (
            <span className="field-note" role="status">
              {props.imported}
            </span>
          )}
        </div>
        {observation ? (
          <div className="observation-data">
            <div className="obs-source">
              <span className="tag">{observation.source}</span>
              <span>{SOURCE[observation.source]}</span>
            </div>
            <dl className="metadata">
              <div className="metadata-wide">
                <dt>Wallet build</dt>
                <dd>{observation.walletBuild}</dd>
              </div>
              <div className="metadata-wide">
                <dt>Inclusion</dt>
                <dd>{props.inclusion}</dd>
              </div>
              <div>
                <dt>Block height</dt>
                <dd>
                  {(observation.chain?.block_height ?? props.manualCounts?.height)?.toLocaleString('en-US') ??
                    'Not supplied'}
                </dd>
              </div>
              <div>
                <dt>Confirmations</dt>
                <dd>
                  {(observation.chain?.confirmations ?? props.manualCounts?.confirmations)?.toString() ??
                    'Not supplied'}
                </dd>
              </div>
            </dl>
            {observation.output && (
              <div className="payload-note">Reported output pool: {observation.output.pool}</div>
            )}
            {observation.source === 'CSV_HINT' &&
              observation.reason &&
              Object.hasOwn(WATCHER_NOTES, observation.reason) && (
                <div role="status" className="payload-note">
                  {WATCHER_NOTES[observation.reason]}
                </div>
              )}
            <div className="payload-note">
              Memo evidence:{' '}
              {observation.memo?.encoding === 'ZIP302_FIELD'
                ? 'raw bytes'
                : observation.memo?.encoding === 'WALLET_TEXT'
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
        {evidence && <Handoff key={props.formKey} amount={evidence.amountZatoshi} memo={props.memo} />}
        <details className="fold">
          <summary>Enter wallet B data manually</summary>
          <ManualEntry key={props.formKey} apply={props.applyManual} />
        </details>
        {props.error && (
          <p className="error" role="alert">
            {props.error}
          </p>
        )}
      </div>
    </section>
  );
}
