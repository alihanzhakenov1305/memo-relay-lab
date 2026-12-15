import { visible } from './diff';
import { downloadText } from './exports';
import { Icon } from './Icon';
import { STRESS_CASES, stressPack } from './stress';
import { APP_VERSION } from './version';

const bytes = (text: string) => new TextEncoder().encode(text).length;

export function StressPack({ use }: { use: (memo: string) => void }) {
  return (
    <>
      <section className="intro">
        <div className="eyebrow">
          <span /> WALLET QA · TEST VECTORS
        </div>
        <h1>Memo stress pack</h1>
        <p>
          Memos that wallets tend to alter. Load one into a live test, pay it to your own wallet B, then record
          what wallet B shows. The verdict names the likely cause of any change.
        </p>
      </section>
      <section className="panel stress">
        <div className="actions">
          <strong>{STRESS_CASES.length} cases</strong>
          <button
            type="button"
            className="button"
            onClick={() =>
              downloadText(
                'memo-relay-stress-pack.json',
                JSON.stringify(stressPack(APP_VERSION), null, 2) + '\n',
              )
            }
          >
            <Icon name="download" />
            Download vectors (JSON)
          </button>
        </div>
        <ol className="stress-list">
          {STRESS_CASES.map((c) => (
            <li key={c.id} className="stress-case">
              <div className="stress-head">
                <strong>{c.title}</strong>
                <span className="micro">{bytes(c.memo)} BYTES</span>
              </div>
              <code className="stress-memo">
                <span>{visible(c.memo)}</span>
              </code>
              <p>{c.checks}</p>
              <button
                type="button"
                className="link-btn"
                aria-label={'Use ' + c.title + ' in a live test'}
                onClick={() => use(c.memo)}
              >
                Use in live test <Icon name="arrow" size={12} />
              </button>
            </li>
          ))}
        </ol>
        <p className="field-note">
          The JSON holds memo text, Base64URL, byte counts and ZIP-302 types. It contains no addresses.
        </p>
      </section>
    </>
  );
}
