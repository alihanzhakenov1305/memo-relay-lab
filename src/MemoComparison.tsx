import { memoDiff, visible } from './diff';
import { observationMemoBytes, type Observation } from './reconcile';
import { classifyMemo } from './zip302';

export function MemoComparison({
  expected,
  observation,
  bad,
}: {
  expected: string;
  observation: Observation | null;
  bad: boolean;
}) {
  const bytes = observation && observationMemoBytes(observation);
  if (!bytes) return <span className="empty">Not observed</span>;
  const decoded = classifyMemo(bytes);
  if (decoded.kind === 'EMPTY') return <span className="mono">No memo (0xF6)</span>;
  const walletText = observation?.memo?.encoding === 'WALLET_TEXT' ? observation.memo.text : undefined;
  const actual = walletText ?? decoded.text;
  if (actual === undefined) {
    return (
      <span className="mono">
        Non-UTF-8 · {bytes.length} bytes
        <br />
        <mark>{Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ')}</mark>
      </span>
    );
  }
  if (!bad) return <span className="mono">{actual || '(empty)'}</span>;
  const expectedText = walletText === undefined ? expected : expected.replace(/\0+$/, '');
  return (
    <span className="mono diff" data-testid="memo-diff">
      {!actual && '(empty) '}
      {memoDiff(expectedText, actual).map(({ kind, value }, i) =>
        kind === 'equal' ? (
          visible(value)
        ) : kind === 'insert' ? (
          <mark key={i} aria-label={'Inserted ' + visible(value)}>
            {visible(value)}
          </mark>
        ) : (
          <del key={i} aria-label={'Deleted ' + visible(value)}>
            {visible(value)}
          </del>
        ),
      )}
    </span>
  );
}
