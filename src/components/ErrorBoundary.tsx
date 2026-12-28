import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let message = error.message || 'An unexpected application error occurred.';
    try {
      const parsed = JSON.parse(message) as { error?: string; operationType?: string; path?: string };
      if (parsed.error && parsed.operationType) {
        message = `Firestore ${parsed.operationType.toUpperCase()} error${parsed.path ? ` on ${parsed.path}` : ''}: ${parsed.error}`;
      }
    } catch {
      // Keep original error message when not structured JSON
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Kinetix Pulse ErrorBoundary caught error:', error, info.componentStack);
  }

  handleReload = () => {
    this.setState({ hasError: false, message: '' });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="sonar-canvas flex min-h-screen items-center justify-center p-6 text-[#E6F8EC]">
          <div className="sonar-panel max-w-lg rounded-lg border border-[#FF3355]/50 p-6">
            <div className="flex items-center gap-2.5 text-[#FF3355]">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h1 className="text-base font-bold">Kernel Runtime Error</h1>
            </div>
            <p className="mt-3 rounded border border-[#FF3355]/25 bg-[#020603] p-3 font-mono text-xs leading-relaxed text-[#FF859A] break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="mt-4 flex items-center gap-2 rounded-md border border-[#00FF66]/50 bg-[#00FF66]/14 px-4 py-2 font-mono text-xs font-semibold text-[#00FF66] transition-colors hover:bg-[#00FF66]/24 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
