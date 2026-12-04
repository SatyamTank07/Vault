import { useRef, useState } from 'react';
import { Archive, Pencil, Plus } from 'lucide-react';
import { newId } from '../../lib/hisab/ids';
import { put, remove } from '../../lib/hisab/store';
import { stamp, type Category, type Flow } from '../../lib/hisab/types';
import { isReferenced, validateCategory } from '../../lib/hisab/validate';
import ui from '../ui/ui.module.css';
import { useHisabContext } from './context';
import { DeleteButton, Field } from './fields';
import h from './hisab.module.css';
import { Sheet } from './Sheet';

/** Add, rename, re-icon, move and archive categories (two levels at most). */
export function CategoriesManager({ onClose }: { onClose: () => void }) {
  const { book } = useHisabContext();
  const [flow, setFlow] = useState<Flow>('expense');
  const [editing, setEditing] = useState<Category | 'new' | null>(null);

  const all = [...book.categories.values()].filter((c) => c.flow === flow);
  const parents = all.filter((c) => !c.parent_id).sort((a, b) => a.name.localeCompare(b.name));
  const childrenOf = (id: string) => all.filter((c) => c.parent_id === id).sort((a, b) => a.name.localeCompare(b.name));

  const row = (category: Category, child: boolean) => (
    <div key={category.id} className={h.dueRow} style={{ paddingLeft: child ? 34 : 0, opacity: category.archived ? 0.55 : 1 }}>
      <span className={h.icon}>{category.icon ?? '•'}</span>
      <span className={`${h.grow} ${h.title}`}>
        {category.name} {category.archived && <span className={h.tag}>Archived</span>}
      </span>
      <button
        type="button"
        className={`${ui.iconBtn} ${ui.iconSm}`}
        aria-label={`Edit ${category.name}`}
        onClick={() => setEditing(category)}
      >
        <Pencil size={14} />
      </button>
    </div>
  );

  return (
    <Sheet title="Categories" onClose={onClose} wide>
      <div className={h.toolbar}>
        <div className={`${h.typeSeg} ${h.two}`} style={{ flex: 1 }}>
          {(['expense', 'income'] as Flow[]).map((value) => (
            <button
              key={value}
              type="button"
              className={flow === value ? h.on : undefined}
              onClick={() => {
                setFlow(value);
                setEditing(null);
              }}
            >
              {value === 'expense' ? 'Expense' : 'Income'}
            </button>
          ))}
        </div>
        <button type="button" className={`${ui.btn} ${ui.primary} ${ui.sm}`} onClick={() => setEditing('new')}>
          <Plus size={14} />
          Category
        </button>
      </div>

      {editing && (
        <CategoryEditor
          key={editing === 'new' ? `new-${flow}` : editing.id}
          category={editing === 'new' ? null : editing}
          flow={flow}
          onDone={() => setEditing(null)}
        />
      )}

      <div>
        {parents.map((parent) => (
          <div key={parent.id}>
            {row(parent, false)}
            {childrenOf(parent.id).map((child) => row(child, true))}
          </div>
        ))}
      </div>
    </Sheet>
  );
}

function CategoryEditor({ category, flow, onDone }: { category: Category | null; flow: Flow; onDone: () => void }) {
  const { book } = useHisabContext();
  const [name, setName] = useState(category?.name ?? '');
  const [icon, setIcon] = useState(category?.icon ?? '');
  const [parentId, setParentId] = useState<string | null>(category?.parent_id ?? null);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const parents = [...book.categories.values()]
    .filter((c) => c.flow === flow && !c.parent_id && c.id !== category?.id && (!c.archived || c.id === parentId))
    .sort((a, b) => a.name.localeCompare(b.name));

  const save = async (archived = category?.archived ?? false) => {
    if (saving.current) return;
    const record = stamp<Category>({
      id: category?.id ?? newId(),
      created_at: category?.created_at,
      name: name.trim(),
      flow,
      parent_id: parentId,
      icon: icon.trim() || null,
      archived,
    });
    const problem = validateCategory(book, record);
    if (problem) {
      setError(problem);
      return;
    }
    saving.current = true;
    try {
      await put('category', record);
    } finally {
      saving.current = false;
    }
    onDone();
  };

  return (
    <form
      className={`${h.card} ${h.form}`}
      style={{ marginBottom: 12 }}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className={h.fieldRow}>
        <Field label="Name">
          <input className={h.input} value={name} autoFocus onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="Icon">
          <input className={h.input} value={icon} maxLength={4} onChange={(event) => setIcon(event.target.value)} />
        </Field>
      </div>
      <Field label="Inside">
        <select className={h.input} value={parentId ?? ''} onChange={(event) => setParentId(event.target.value || null)}>
          <option value="">Top level</option>
          {parents.map((parent) => (
            <option key={parent.id} value={parent.id}>
              {parent.name}
            </option>
          ))}
        </select>
      </Field>
      {error && <p className={h.error}>{error}</p>}
      <div className={h.formActions}>
        <div className={h.rowActions}>
          <button type="submit" className={`${ui.btn} ${ui.primary} ${ui.sm}`}>
            Save
          </button>
          <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={onDone}>
            Cancel
          </button>
        </div>
        {category && (
          <div className={h.rowActions}>
            <button type="button" className={`${ui.btn} ${ui.ghost} ${ui.sm}`} onClick={() => void save(!category.archived)}>
              <Archive size={14} />
              {category.archived ? 'Unarchive' : 'Archive'}
            </button>
            {!isReferenced(book, category.id) && (
              <DeleteButton
                onDelete={() => {
                  void remove(category.id);
                  onDone();
                }}
              />
            )}
          </div>
        )}
      </div>
    </form>
  );
}
