import React from 'react';

export class ErrorBoundary extends React.Component {
  state = { hasError: false, error: null };

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('React Crash Captured:', error, errorInfo);
  }

  handleReturnToGallery = () => {
    this.setState({ hasError: false, error: null });
    if (typeof window !== 'undefined') {
      window.location.hash = '#/';
    }
  };

  render() {
    if (this.state.hasError) {
      const isDev = Boolean(import.meta.env?.DEV);
      return (
        <div className="pt-28 pb-16 px-4 min-h-[60vh] flex items-center justify-center bg-[#fbf9f6]">
          <div className="max-w-lg w-full bg-white border border-[#d8c2ba]/50 rounded-2xl p-8 text-center space-y-4 shadow-sm">
            <div className="w-12 h-12 rounded-full bg-[#f5efe6] text-[#8a4f36] flex items-center justify-center mx-auto">
              <span className="material-symbols-outlined text-2xl">error_outline</span>
            </div>
            <h2
              className="text-xl text-[#1b1c1a]"
              style={{ fontFamily: "'Libre Caslon Text', Georgia, serif" }}
            >
              Something went wrong
            </h2>
            <p className="text-sm text-[#53433e] leading-relaxed">
              We encountered an unexpected error while displaying this page.
            </p>
            {isDev && this.state.error && (
              <div className="text-left">
                <p className="text-xs text-[#93000a] font-mono mb-2 break-words">
                  {this.state.error?.toString()}
                </p>
                {this.state.error?.stack && (
                  <pre className="text-[11px] bg-[#f5f3f0] p-3 rounded-lg overflow-x-auto text-[#374151]">
                    {this.state.error.stack}
                  </pre>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={this.handleReturnToGallery}
              className="inline-flex items-center justify-center gap-2 bg-[#8a4f36] hover:bg-[#723f2b] text-white px-6 py-2.5 rounded-xl text-xs font-semibold uppercase tracking-wider transition-colors cursor-pointer"
            >
              Return to Gallery
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export class CardErrorBoundary extends React.Component {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, errorInfo) {
    console.warn('[CardErrorBoundary] Isolated card render error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="bg-surface rounded-[16px] border border-outline-variant/20 p-6 flex flex-col items-center justify-center text-center min-h-[340px] space-y-2 text-[#7A6B60]">
          <span className="material-symbols-outlined text-3xl text-[#d8c2ba]">broken_image</span>
          <p className="text-sm font-medium text-[#53433e]">This memorial could not be displayed.</p>
        </div>
      );
    }
    return this.props.children;
  }
}

export default ErrorBoundary;
