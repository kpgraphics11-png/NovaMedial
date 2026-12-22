import React from 'react';

interface NovaViewErrorBoundaryProps {
  viewName?: string;
  children: React.ReactNode;
}

interface NovaViewErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class NovaViewErrorBoundary extends React.Component<
  NovaViewErrorBoundaryProps,
  NovaViewErrorBoundaryState
> {
  constructor(props: NovaViewErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: ''
    };
  }

  static getDerivedStateFromError(error: Error): NovaViewErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected display error occurred.'
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[NOVA] Error in ${this.props.viewName || 'view'}:`, error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          data-testid="nova-view-error-boundary"
          className="max-w-lg mx-auto my-8 p-6 rounded-2xl bg-white dark:bg-[#121318] border border-zinc-200 dark:border-zinc-800 text-center shadow-sm space-y-3"
        >
          <div className="w-11 h-11 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto">
            <i className="fa-solid fa-triangle-exclamation text-lg" aria-hidden="true"></i>
          </div>
          <h2 className="text-base font-bold text-zinc-950 dark:text-white">
            Unable to load {this.props.viewName || 'this view'}
          </h2>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
            {this.state.errorMessage || 'Something went wrong while rendering this section.'}
          </p>
          <div className="pt-1 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={this.handleReset}
              className="px-4 py-2 rounded-xl bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
            >
              Reload View
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
