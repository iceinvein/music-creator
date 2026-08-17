import { Component, type ErrorInfo, type ReactNode } from "react";

interface AppErrorBoundaryProps {
  children: ReactNode;
  reload?: () => void;
}

interface AppErrorBoundaryState {
  failed: boolean;
}

export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(_error: Error, _details: ErrorInfo): void {
    // React reports the component failure in development. The user-facing view
    // intentionally avoids rendering internal messages or stack traces.
  }

  render() {
    if (!this.state.failed) return this.props.children;

    return (
      <main className="app-error-boundary">
        <p className="eyebrow">Workspace interrupted</p>
        <h1>The workspace needs a refresh.</h1>
        <p>Your local tracks and conversations have not been changed.</p>
        <div className="app-error-boundary__actions">
          <button
            type="button"
            onClick={() => {
              if (this.props.reload) this.props.reload();
              else window.location.reload();
            }}
          >
            Reload workspace
          </button>
          <a href="/">Return home</a>
        </div>
      </main>
    );
  }
}
