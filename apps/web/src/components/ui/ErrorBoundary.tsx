import React from 'react';
import { reportError } from '../../lib/errorReporter';
import { ScreenLoadError } from '../../lib/lazyScreens';
import { ErrorState } from './StateIndicators';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

/**
 * Catches a page that crashes while rendering: reports it to error monitoring
 * and shows a message with a way back, instead of a blank screen. Give it a
 * `key` (the page path) so moving to another page starts fresh.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, { error: unknown }> {
  state = { error: undefined as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    if (error instanceof ScreenLoadError) return; // the connection, not a bug
    if (info.componentStack && error.stack && !error.stack.includes('Component stack')) {
      error.stack = `${error.stack}\nComponent stack:${info.componentStack.slice(0, 1500)}`;
    }
    reportError(error, 'react');
  }

  render() {
    if (this.state.error instanceof ScreenLoadError) {
      return (
        <ErrorState
          title="This page could not be loaded"
          message="Check your connection, then try again."
          onRetry={() => window.location.reload()}
        />
      );
    }
    if (this.state.error) {
      return (
        <ErrorState
          title="This page stopped working"
          message="Something went wrong while showing this page. It has been reported. Try again, or use the menu to go to another page."
          onRetry={() => this.setState({ error: undefined })}
        />
      );
    }
    return this.props.children;
  }
}
