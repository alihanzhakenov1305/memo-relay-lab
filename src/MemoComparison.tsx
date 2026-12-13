import { memoDiff, visible } from './diff';
import { observationMemoBytes, type Observation } from './reconcile';
import { memoToText } from './zip321';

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
  let actual: string;
  try {
    actual = memoToText(bytes);
  } catch {
    return (
      <span className="mono">
        Non-UTF-8 · {bytes.length} bytes
        <br />
        <mark>{Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ')}</mark>
      </span>
    );
  }
  if (!bad) return <span className="mono">{actual || '(empty)'}</span>;
  return (
    <span className="mono diff" data-testid="memo-diff">
      {!actual && '(empty) '}
      {memoDiff(expected, actual).map(({ kind, value }, i) =>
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
