import React from 'react';
import { reportError } from '../../lib/errorReporter';
import { ErrorState } from './StateIndicators';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

/**
 * Catches a page that crashes while rendering: reports it to error monitoring
 * and shows a message with a way back, instead of a blank screen. Give it a
 * `key` (the page path) so moving to another page starts fresh.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    if (info.componentStack && error.stack && !error.stack.includes('Component stack')) {
      error.stack = `${error.stack}\nComponent stack:${info.componentStack.slice(0, 1500)}`;
    }
    reportError(error, 'react');
  }

  render() {
    if (this.state.failed) {
      return (
        <ErrorState
          title="This page stopped working"
          message="Something went wrong while showing this page. It has been reported. Try again, or use the menu to go to another page."
          onRetry={() => this.setState({ failed: false })}
        />
      );
    }
    return this.props.children;
  }
}
