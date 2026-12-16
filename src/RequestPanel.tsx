import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Icon } from './Icon';
import { asFreshDraft, memoBytes, newToken, shorten, summary, type Draft, type Mode } from './lab';
import { ORCHARD_TEST_FIXTURE } from './address';
import type { RequestEvidence } from './reconcile';

type Props = {
  mode: Mode;
  draft: Draft;
  update: (patch: Partial<Draft>) => void;
  evidence: RequestEvidence | null;
  requestError: string;
  uri: string;
  isFixture: boolean;
  qrAllowed: boolean;
  confirmedAddress: boolean;
  confirmAddress: (value: boolean) => void;
  senderBuild: string;
  setSenderBuild: (value: string) => void;
};

/** Renders the request QR locally. The image never leaves the page. */
function useQr(uri: string, allowed: boolean) {
  const [qr, setQr] = useState<{ uri: string; image: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!allowed) {
      setQr(null);
      setFailed(null);
      return;
    }
    let active = true;
    void QRCode.toDataURL(uri, {
      errorCorrectionLevel: 'M',
      margin: 3,
      width: 224,
      color: { dark: '#111316', light: '#FFFFFF' },
    })
      .then((image) => {
        if (active) setQr({ uri, image });
      })
      .catch(() => {
        if (active) setFailed(uri);
      });
    return () => {
      active = false;
    };
  }, [uri, allowed]);
  return { image: allowed && qr?.uri === uri ? qr.image : null, failed: allowed && failed === uri };
}

export function RequestPanel(props: Props) {
  const { mode, draft, update, evidence, requestError, uri, isFixture, qrAllowed } = props;
  const qr = useQr(uri, qrAllowed);
  const [copyNotice, setCopyNotice] = useState('');
  const [uriInput, setUriInput] = useState('');
  const [uriError, setUriError] = useState('');
  useEffect(() => setCopyNotice(''), [uri]);

  async function copyUri() {
    if (!qrAllowed || mode !== 'live') return;
    try {
      await navigator.clipboard.writeText(uri);
      setCopyNotice('Copied the unredacted request to your clipboard.');
    } catch {
      setCopyNotice('Clipboard unavailable. Select the URI text to copy it manually.');
    }
  }

  return (
    <section className="panel" aria-labelledby="request-title">
      <div className="panel-top">
        <span className="step">01</span>
        <div>
          <h2 id="request-title">Request</h2>
          <p>Compare one payment from A with one receipt in B.</p>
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
            onChange={(event) => update({ address: event.target.value })}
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
              onChange={(event) => update({ amount: event.target.value })}
            />
            <small className="mono">
              {evidence ? evidence.amountZatoshi.toString() + ' zatoshi' : 'Up to 8 decimal places'}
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
                onChange={(event) => update({ memo: event.target.value })}
              />
            </div>
            <div className="memo-meta">
              <small className="mono byte-count" aria-live="polite">
                {memoBytes(draft.memo)} / 512 bytes · UTF-8
              </small>
              <button className="link-btn" type="button" onClick={() => update({ memo: newToken() })}>
                Generate code <Icon name="arrow" size={12} />
              </button>
            </div>
          </div>
        </div>
        {mode === 'live' && evidence && !isFixture && (
          <label className="checkline">
            <input
              type="checkbox"
              checked={props.confirmedAddress}
              onChange={(event) => props.confirmAddress(event.target.checked)}
            />
            I verified this address in our own wallet B.
          </label>
        )}
        <div className="payload">
          <div className="qr-box">
            {qr.image ? (
              <img alt="Local ZIP-321 QR code" src={qr.image} width="99" height="99" />
            ) : (
              <span className="micro">NO QR</span>
            )}
          </div>
          <div className="payload-info">
            <div className="micro">ZIP-321 / LOCAL QR</div>
            <div className="payload-main">
              {uri ? '1 recipient · ' + (evidence?.memo.length ?? 0) + ' memo bytes' : 'Waiting for a valid request'}
            </div>
            <div className="payload-note">
              {qr.failed
                ? 'QR could not be rendered locally.'
                : isFixture
                  ? 'Fixture QR only. Do not scan to pay.'
                  : qrAllowed
                    ? 'The QR contains the unredacted request.'
                    : 'Confirm ownership before showing a live QR.'}
            </div>
            <div className="inline-actions">
              {uri && evidence && (
                <details>
                  <summary>Parsed ZIP-321</summary>
                  <dl>
                    <dt>Receiver</dt>
                    <dd>{shorten(evidence.address)}</dd>
                    <dt>zatoshi</dt>
                    <dd>{evidence.amountZatoshi.toString()}</dd>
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
              value={props.senderBuild}
              maxLength={80}
              placeholder="zcash-devtool@8e760fe8"
              onChange={(event) => props.setSenderBuild(event.target.value)}
            />
          </label>
          <p className="field-note">
            Only the public sample can fill this form. One receipt cannot verify a whole batch.
            Use ZIP-321 Inspector to check each recipient.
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
                  throw new Error('Inspection only. Enter a fresh address from wallet B in New Live Test.');
                update(inspected);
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
  );
}
