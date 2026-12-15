import { useState } from 'react';
import { watcherCommand } from './guard';
import { Icon } from './Icon';
export function Handoff({ amount, memo }: { amount: bigint; memo: string }) {
  const command = watcherCommand(amount, memo);
  const [notice, setNotice] = useState('');
  async function copy() {
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      setNotice('Copied watcher command.');
    } catch {
      setNotice('Select the command to copy manually.');
    }
  }
  return (
    <details className="fold handoff">
      <summary>Local watcher command</summary>
      {command ? (
        <>
          <p className="field-note">
            Run from the project root in a macOS, Linux or WSL shell. Set D (devtool), BUILD, B (wallet directory), S (checked server)
            and RUN (private directory) as in the runbook. Use a generated code. Shell history may retain it.
          </p>
          <code>{command}</code>
          <button className="link-btn" onClick={() => void copy()}>
            <Icon name="copy" />
            Copy command
          </button>
          <span role="status" className="field-note">
            {notice}
          </span>
        </>
      ) : (
        <p className="field-note">
          The watcher matches short ASCII test codes. Generate one, or record a Unicode memo with manual
          entry below.
        </p>
      )}
    </details>
  );
}
