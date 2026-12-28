import type { ReactNode } from 'react';
import type { PageSession } from '../../../lib/pages/session';
import type { Page } from '../../../lib/pages/store';

/** What every kind of page gets once its content is open. */
export interface EditorPageProps {
  page: Page;
  session: PageSession;
  content: unknown;
  readOnly: boolean;
  /** A page that was just made: start with its title. */
  focusTitle: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onBack: () => void;
  onFolder: () => void;
  /** Shown under the bar: in the trash, or two versions. */
  notice: ReactNode;
}
