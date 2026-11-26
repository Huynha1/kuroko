import { Component, type ReactNode } from "react";

/**
 * Without this, any render error unmounts the whole app, which also stops the
 * daemon connection from retrying. Shows the error and a reload button instead.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-background p-8 text-foreground">
        <p className="text-sm font-medium">Something went wrong in the app window.</p>
        <pre className="max-h-64 max-w-2xl overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap text-destructive">
          {this.state.error.message}
        </pre>
        <button
          onClick={() => location.reload()}
          className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground"
        >
          Reload
        </button>
      </div>
    );
  }
}
