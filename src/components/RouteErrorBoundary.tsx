import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isChunkLoadError, reloadForNewBuild } from "@/lib/lazyWithRetry";

interface Props {
  children: ReactNode;
  /** Change this (e.g. the pathname) to clear the error when the user navigates. */
  resetKey?: string;
  /** Compact panel for use inside the app layout; full screen otherwise. */
  inline?: boolean;
}

interface State {
  error: Error | null;
  reloading: boolean;
}

/**
 * Stops a failed page from blanking the whole app. Without a boundary, any
 * error thrown while rendering (including a missing route chunk after a
 * deployment) unmounts the entire React tree and leaves an empty screen.
 */
export class RouteErrorBoundary extends Component<Props, State> {
  state: State = { error: null, reloading: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Page failed to render:", error, info.componentStack);
    if (isChunkLoadError(error) && reloadForNewBuild()) {
      this.setState({ reloading: true });
    }
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      this.setState({ error: null, reloading: false });
    }
  }

  render() {
    const { error, reloading } = this.state;
    if (!error) return this.props.children;

    const chunk = isChunkLoadError(error);
    const wrapper = this.props.inline
      ? "flex min-h-[50vh] items-center justify-center p-6"
      : "flex min-h-screen items-center justify-center bg-background p-6";

    return (
      <div className={wrapper} role="alert">
        <div className="max-w-md text-center space-y-4">
          {reloading ? (
            <RefreshCw className="mx-auto h-8 w-8 animate-spin text-primary" />
          ) : (
            <AlertTriangle className="mx-auto h-8 w-8 text-amber-500" />
          )}
          <h2 className="text-lg font-semibold">
            {reloading
              ? "Loading the latest version…"
              : chunk
                ? "A new version of efinsuite is available"
                : "This page couldn't be displayed"}
          </h2>
          {!reloading && (
            <>
              <p className="text-sm text-muted-foreground">
                {chunk
                  ? "The app was updated while this tab was open. Reload to continue."
                  : "Something went wrong while loading this page. Reloading usually fixes it."}
              </p>
              <Button onClick={() => window.location.reload()}>
                <RefreshCw className="mr-2 h-4 w-4" />
                Reload page
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }
}
