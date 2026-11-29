import { BookmarkPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import type { QueryTab } from '../../types';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { Modal } from '../ui/Modal';

export function SaveQueryDialog({ open, onClose, tab }: { open: boolean; onClose: () => void; tab: QueryTab }) {
  const { addSavedQuery, updateTab, notify } = useApp();
  const [name, setName] = useState('');
  const [tags, setTags] = useState('');

  useEffect(() => {
    if (open) {
      setName(tab.title === 'Untitled query' ? '' : tab.title);
      setTags('');
    }
  }, [open, tab.title]);

  const save = () => {
    if (!name.trim()) return;
    addSavedQuery({
      name: name.trim(),
      sql: tab.sql,
      connectionId: tab.connectionId,
      catalog: tab.catalog,
      schema: tab.schema,
      tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean),
    });
    updateTab(tab.id, { title: name.trim() });
    notify({ type: 'success', title: 'Query saved', message: `${name.trim()} was added to your local library.` });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Save query"
      description="Saved SQL contains connection references only. Credentials are never included."
      size="md"
      footer={(
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={BookmarkPlus} disabled={!name.trim()} onClick={save}>Save query</Button>
        </>
      )}
    >
      <div className="save-query-form">
        <Field label="Name">
          <input className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Weekly revenue review" autoFocus />
        </Field>
        <Field label="Tags" hint="Comma separated">
          <input className="input" value={tags} onChange={(event) => setTags(event.target.value)} placeholder="finance, weekly" />
        </Field>
        <Field label="SQL preview">
          <pre className="sql-preview">{tab.sql || 'No SQL yet.'}</pre>
        </Field>
      </div>
    </Modal>
  );
}
