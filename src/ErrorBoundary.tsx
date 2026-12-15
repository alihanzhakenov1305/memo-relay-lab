import { Component, type ReactNode } from 'react';

type State = { failed: boolean };

/**
 * Last-resort fallback. It never renders the error message, because a thrown message could
 * echo user input. Session state lives only in memory, so a reload is a full reset.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="crash" role="alert">
        <p className="eyebrow">Memo Relay Lab</p>
        <h1>Something went wrong</h1>
        <p>
          The page stopped to protect your session. Nothing was sent anywhere. Reloading clears the
          in-memory session.
        </p>
        <button type="button" className="button primary" onClick={() => location.reload()}>
          Reload the lab
        </button>
      </main>
    );
  }
}
