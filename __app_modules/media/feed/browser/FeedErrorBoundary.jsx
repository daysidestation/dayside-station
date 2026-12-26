import { Component } from 'react';
import getLogger from "../../../../frontend/src/lib/logging/Logger.js";
import { Button } from '@/lib/ui/Button.jsx';
import { StateMessage } from '@/lib/ui/states.jsx';

const log = getLogger().child({ app: 'feed', module: 'error-boundary' });

export default class FeedErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidUpdate(previous) {
    if (this.state.error && previous.route !== this.props.route) this.setState({ error: null });
  }

  componentDidCatch(error, info) {
    log.error('feed.view.render_failed', {
      error: error?.message || String(error),
      componentStack: info?.componentStack,
    });
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <StateMessage state="error" role="alert" className="feed-state"
        title="This view couldn’t load"
        detail="Your reading state is safe. Try the view again, or reload if the problem continues.">
        <div className="feed-state__actions">
          <Button variant="secondary" density="compact" onClick={() => this.setState({ error: null })}>Try again</Button>
          <Button variant="plain" density="compact" onClick={() => window.location.reload()}>Reload Feed</Button>
        </div>
      </StateMessage>
    );
  }
}
