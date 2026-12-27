import { FileText, Shapes, Table2 } from 'lucide-react';
import type { PageType } from '../../lib/pages/types';

const ICONS = { doc: FileText, drawing: Shapes, sheet: Table2 };

export function PageIcon({ type, size = 17 }: { type: PageType; size?: number }) {
  const Icon = ICONS[type];
  return <Icon size={size} aria-hidden="true" />;
}
