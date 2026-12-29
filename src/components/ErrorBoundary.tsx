import { Component, type ErrorInfo, type ReactNode } from 'react';

/** Keeps the menu and the other pages usable when one part of the screen fails. Saved data is not touched. */
export class ErrorBoundary extends Component<{ children: ReactNode; onRetry?: () => void }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('This part of the screen failed:', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="max-w-2xl mx-auto my-6 bg-white border border-rose-200 rounded-xl p-5 text-left">
        <h1 className="text-lg font-bold text-slate-900">This page could not be shown</h1>
        <p className="mt-1 text-sm text-slate-600">
          Your saved data has not been changed. Try again, or open another page.
        </p>
        <p className="mt-3 text-sm text-slate-800 break-words">{error.message}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              this.setState({ error: null });
              this.props.onRetry?.();
            }}
            className="rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold px-4 py-2 cursor-pointer"
          >
            Try again
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold px-4 py-2 cursor-pointer"
          >
            Reload the app
          </button>
        </div>
      </div>
    );
  }
}
