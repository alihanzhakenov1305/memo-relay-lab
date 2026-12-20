import { OracleCheck } from './OracleCheck';
import { useMemo, useState } from 'react';
import { requireOrchardTestnet, validZipAddress, receiverSummary } from './address';
import { inspect, oraclePresets, presets } from './inspector';
import { memoToText, type Payment, type Zip321Warning } from './zip321';
import { visible } from './diff';
import { classifyMemo, MEMO_KIND_LABEL } from './zip302';

const hints: Record<string, string> = {
  INVALID_ADDRESS: 'WASM could not validate the address or checksum.',
  MEMO_TOO_LONG: 'Decoded memo exceeds the 512-byte limit.',
  ZERO_TRANSPARENT_AMOUNT: 'A transparent payment cannot specify a zero amount.',
  TRANSPARENT_MEMO: 'A transparent address cannot receive a shielded memo.',
  UNKNOWN_REQUIRED_PARAMETER: 'An unrecognized req- field invalidates the request.',
  DUPLICATE_PARAMETER: 'Each parameter may appear once per recipient index.',
  INVALID_MEMO_BASE64URL: 'Use canonical Base64URL without = padding.',
  NOT_ORCHARD_TESTNET: 'Use an Orchard-only Testnet Unified Address.',
  UNSUPPORTED_ASSET: 'This decoder does not implement custom assets.',
  AMBIGUOUS_PARAMETER_CASE: 'A known parameter is not lowercase; wallets may ignore or honour it.',
};
const warningText: Record<Zip321Warning, string> = {
  NON_LOWERCASE_SCHEME:
    'Valid per RFC 3986, but some wallet parsers match the "zcash:" scheme case-sensitively.',
  MULTIPLE_RECIPIENTS:
    'Some Zcash wallets may process only the first recipient without warning. Check every recipient in the wallet before sending. The Workbench checks one A-to-B receipt and cannot verify a whole batch.',
};
function Recipient({ p, index, param }: { p: Payment; index: number; param: string }) {
  const { type, receivers, orchardOnly } = receiverSummary(p.address);
  let memo = 'Absent';
  const zip302 = p.memo ? classifyMemo(p.memo) : null;
  if (p.memo) {
    try {
      memo = memoToText(p.memo) || '(empty)';
    } catch {
      memo = 'Binary · invalid UTF-8';
    }
  }
  return (
    <section className="recipient">
      <div className="micro">
        Recipient {String(index + 1).padStart(2, '0')} · {type}
        <code>{param ? 'address.' + param : 'address'}</code>
      </div>
      <dl>
        <dt>Address</dt>
        <dd>{p.address}</dd>
        <dt>WASM receivers</dt>
        <dd>
          {receivers.join(' + ') || 'Unknown'}
          {orchardOnly && ' · Orchard-only'}
          {type === 'unified' && !orchardOnly && ' · known types only'}
        </dd>
        <dt>Amount</dt>
        <dd>{p.amount !== undefined ? p.amount.toString() + ' zatoshi' : 'Unspecified'}</dd>
        <dt>Memo · UTF-8</dt>
        <dd>{memo}</dd>
        <dt>Memo length</dt>
        <dd>{p.memo ? p.memo.length + ' bytes' : '—'}</dd>
        {zip302 && (
          <>
            <dt>ZIP-302 type</dt>
            <dd data-testid="zip302">
              {MEMO_KIND_LABEL[zip302.kind]}
              {zip302.strippedZeros ? ' · wallets drop ' + zip302.strippedZeros + ' trailing zero bytes' : ''}
            </dd>
          </>
        )}
        {p.memo && visible(memo) !== memo && (
          <>
            <dt>Whitespace</dt>
            <dd>{visible(memo)}</dd>
          </>
        )}
        {p.label !== undefined && (
          <>
            <dt>Label</dt>
            <dd>{p.label}</dd>
          </>
        )}
        {p.message !== undefined && (
          <>
            <dt>Message</dt>
            <dd>{p.message}</dd>
          </>
        )}
      </dl>
    </section>
  );
}
export function Inspector({ active }: { active: boolean }) {
  const [uri, setUri] = useState<string>(presets[0][1]);
  const [network, setNetwork] = useState<'testnet' | 'mainnet'>('testnet');
  function sampleButton([name, value]: readonly [string, string]) {
    return (
      <button key={name} className="choice" aria-pressed={value === uri} onClick={() => {
        setNetwork('testnet');
        setUri(value);
      }}>
        {name}
      </button>
    );
  }
  const result = useMemo(() => uri && inspect(uri, validZipAddress, requireOrchardTestnet), [uri]);
  const batch = result && result.policy === 'MULTIPLE_RECIPIENTS';
  const issue = result && !batch && (result.error ?? result.policy);
  return (
    <>
      <section className="intro">
        <div className="eyebrow">
          READ-ONLY · LOCAL
        </div>
        <h1>ZIP-321 inspector</h1>
        <p>Compare a sample or paste a URI. Your Workbench run stays unchanged.</p>
      </section>
      <div className="inspector panel">
        <nav className="oracle-presets" aria-label="Live comparisons">
          <div className="micro">LIVE COMPARISONS</div>
          {oraclePresets.map(sampleButton)}
        </nav>
        <nav aria-label="Simulated cases">
          <div className="micro">SIMULATED CASES</div>
          {presets.map(sampleButton)}
        </nav>
        <div className="inspection">
          {active && result && (
            <OracleCheck uri={uri} lab={result} network={network} setNetwork={setNetwork} />
          )}
          <label className="field">
            ZIP-321 URI
            <textarea
              className="mono"
              autoComplete="off"
              spellCheck={false}
              rows={4}
              maxLength={131072}
              value={uri}
              onChange={(e) => setUri(e.target.value)}
            />
          </label>
          {result && (
            <>
              <div className="checks" aria-live="polite">
                <div>
                  <strong>Lab · ZIP-321 supported subset</strong>
                  <span className={result.error ? 'error' : 'address-ok'}>
                    {result.error === 'UNSUPPORTED_ASSET'
                      ? 'Unsupported'
                      : result.error === 'AMBIGUOUS_PARAMETER_CASE'
                        ? 'Ambiguous key'
                        : result.error
                          ? 'Invalid'
                          : '✓ Valid'}
                  </span>
                </div>
                <div>
                  <strong>Workbench · one receipt</strong>
                  <span>{batch ? 'Inspection only' : result.policy ? 'Blocked' : '✓ Allowed format'}</span>
                </div>
              </div>
              {result.warnings.map((w) => (
                <p key={w} className="compatibility-note" role="status">
                  <code>{w}</code> {warningText[w]}
                </p>
              ))}
              {issue && (
                <p className={result.error ? 'error' : 'field-note'}>
                  <code>{issue}</code> {hints[issue]}
                </p>
              )}
              {result.payments.map((p, i) => (
                <Recipient key={result.parameterIndices[i]} p={p} index={i} param={result.parameterIndices[i]} />
              ))}
            </>
          )}
          <p className="field-note">
            The decoder checks only supported ZIP-316 receiver types and address versions. Orchard and
            Ironwood share the same receiver encoding. A URI alone cannot establish the output pool or delivery.
          </p>
        </div>
      </div>
    </>
  );
}
