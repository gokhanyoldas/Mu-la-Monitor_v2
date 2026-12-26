import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
}

export class MapErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("[MapErrorBoundary] Yakalanan hata:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        this.props.fallback ?? (
          <div
            className="flex items-center justify-center h-full min-h-[200px] rounded-lg border border-border bg-muted/40 text-[10px] font-mono text-muted-foreground"
            data-testid="map-error-boundary"
          >
            Harita kullanılamıyor
          </div>
        )
      );
    }
    return this.props.children;
  }
}

export default MapErrorBoundary;