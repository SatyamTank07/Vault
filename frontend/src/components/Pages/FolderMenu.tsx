import { Pencil, Trash2 } from 'lucide-react';
import { MenuItem } from '../ui/Menu';

interface FolderItemsProps {
  onRename: () => void;
  onDelete: () => void;
}

/** What can be done with a folder; goes inside a Menu. */
export function FolderItems({ onRename, onDelete }: FolderItemsProps) {
  return (
    <>
      <MenuItem icon={<Pencil size={15} />} onSelect={onRename}>
        Rename folder
      </MenuItem>
      <MenuItem danger icon={<Trash2 size={15} />} onSelect={onDelete}>
        Delete folder
      </MenuItem>
    </>
  );
}
