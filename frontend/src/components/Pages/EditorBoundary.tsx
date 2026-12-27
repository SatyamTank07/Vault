import { Component, type ReactNode } from 'react';
import ui from '../ui/ui.module.css';
import p from './pages.module.css';

interface EditorBoundaryProps {
  /** Close the page, which keeps what was changed until then. */
  onClose: () => void;
  children: ReactNode;
}

/** The drawing and sheet editors are other people's code. If one fails, only its page stops, not all of Vault. */
export class EditorBoundary extends Component<EditorBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('An editor stopped working:', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className={p.empty} role="alert">
        <strong>This page stopped working</strong>
        Your changes until now are kept. Close it and open it again.
        <div className={p.emptyAction}>
          <button type="button" className={`${ui.btn} ${ui.primary}`} onClick={this.props.onClose}>
            Close the page
          </button>
        </div>
      </div>
    );
  }
}
