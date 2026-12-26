import React from 'react';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

const RETRY_MS = 60_000;

/**
 * Holds one widget's crash inside its own space. Without it React removes the
 * whole page, and an unattended screen stays blank through every reload.
 * The widget is tried again each minute, because its data may have changed.
 */
export class WidgetBoundary extends React.Component {
  state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  componentDidCatch(error, info) {
    getLogger().child({ component: 'screen-widget' }).error('screen.widget.crashed', {
      widget: this.props.widget,
      message: error?.message ?? String(error),
      stack: error?.stack,
      componentStack: info?.componentStack,
    });
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.setState({ crashed: false }), RETRY_MS);
  }

  // Other content in the same place gets its own chance at once.
  componentDidUpdate(prev) {
    if (this.state.crashed && (prev.widget !== this.props.widget || prev.content !== this.props.content)) {
      clearTimeout(this.retry);
      this.setState({ crashed: false });
    }
  }

  componentWillUnmount() {
    clearTimeout(this.retry);
  }

  render() {
    return this.state.crashed ? null : this.props.children;
  }
}
