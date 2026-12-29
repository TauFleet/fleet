import {Component, type ReactNode} from 'react';
import {ErrorNote} from './error-note.tsx';

/**
 * What is shown in place of what failed to be, as a part of the UI that is not
 * there to load once the gateway was upgraded under an open page.
 */
export class ErrorBoundary extends Component<
  {children: ReactNode},
  {error?: unknown}
> {
  override state: {error?: unknown} = {};

  static getDerivedStateFromError(error: unknown): {error: unknown} {
    return {error};
  }

  override render(): ReactNode {
    const {error} = this.state;
    if (error === undefined) return this.props.children;
    return (
      <main>
        <h1>This page could not be shown</h1>
        <ErrorNote error={error} />
        <button
          type="button"
          onClick={() => {
            window.location.reload();
          }}
        >
          Reload
        </button>
      </main>
    );
  }
}
