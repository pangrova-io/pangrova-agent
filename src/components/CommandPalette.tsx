import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Bookmark,
  Bot,
  CornerDownLeft,
  LayoutDashboard,
  Moon,
  PanelsTopLeft,
  Plus,
  Search,
  Server,
  Settings,
  Sparkles,
  Sun,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { cx } from '../lib/utils';

interface CommandItem {
  id: string;
  title: string;
  detail: string;
  icon: LucideIcon;
  shortcut?: string;
  action: () => void;
}

export function CommandPalette({
  open,
  onClose,
  onManageConnections,
}: {
  open: boolean;
  onClose: () => void;
  onManageConnections: () => void;
}) {
  const { setPage, newQuery, askDataAgent, settings, setSettings } = useApp();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const commands = useMemo<CommandItem[]>(() => [
    { id: 'new-analysis', title: 'New Data Agent analysis', detail: 'Start an AI-first investigation', icon: Sparkles, action: () => askDataAgent('') },
    { id: 'new-query', title: 'New SQL query', detail: 'Open a blank Workbench tab', icon: Plus, shortcut: '⌘N', action: () => newQuery() },
    { id: 'workbench', title: 'Go to Workbench', detail: 'SQL, results, and profiles', icon: PanelsTopLeft, action: () => setPage('workbench') },
    { id: 'data-agent', title: 'Go to Data Agent', detail: 'Conversational analysis workspace', icon: Sparkles, action: () => setPage('data-agent') },
    { id: 'saved', title: 'Go to History', detail: 'Query receipts and saved SQL', icon: Bookmark, action: () => setPage('saved') },
    { id: 'dashboards', title: 'Go to Dashboards', detail: 'Composed read-only widgets', icon: LayoutDashboard, action: () => setPage('dashboards') },
    { id: 'mcp-agent', title: 'Go to MCP Agent', detail: 'Tool policy and audit', icon: Bot, action: () => setPage('agent') },
    { id: 'connections', title: 'Manage connections', detail: 'Endpoints, TLS, and Keychain references', icon: Server, action: onManageConnections },
    { id: 'settings', title: 'Open Settings', detail: 'Appearance, privacy, and diagnostics', icon: Settings, action: () => setPage('settings') },
    {
      id: 'theme',
      title: settings.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
      detail: 'Toggle the workspace appearance',
      icon: settings.theme === 'dark' ? Sun : Moon,
      action: () => setSettings((current) => ({ ...current, theme: current.theme === 'dark' ? 'light' : 'dark' })),
    },
    { id: 'analytics', title: 'Open analytics overview', detail: 'Jump to the commerce dashboard', icon: BarChart3, action: () => setPage('dashboards') },
  ], [askDataAgent, newQuery, onManageConnections, setPage, setSettings, settings.theme]);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return normalized ? commands.filter((command) => `${command.title} ${command.detail}`.toLowerCase().includes(normalized)) : commands;
  }, [commands, query]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      element.showModal();
      window.setTimeout(() => input.current?.focus(), 0);
    }
    if (!open && element.open) element.close();
  }, [open]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelected(0);
    }
  }, [open]);

  useEffect(() => setSelected((value) => Math.min(value, Math.max(0, filtered.length - 1))), [filtered.length]);

  const runCommand = (command: CommandItem) => {
    onClose();
    command.action();
  };

  return (
    <dialog
      ref={dialog}
      className="command-palette"
      aria-label="Command palette"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="command-palette__panel">
        <div className="command-palette__search"><Search size={18} /><input
          ref={input}
          value={query}
          onChange={(event) => { setQuery(event.target.value); setSelected(0); }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') { event.preventDefault(); setSelected((value) => Math.min(filtered.length - 1, value + 1)); }
            if (event.key === 'ArrowUp') { event.preventDefault(); setSelected((value) => Math.max(0, value - 1)); }
            if (event.key === 'Enter' && filtered[selected]) { event.preventDefault(); runCommand(filtered[selected]); }
          }}
          placeholder="Search actions or jump to a workspace…"
          aria-label="Search commands"
          aria-activedescendant={filtered[selected] ? `command-${filtered[selected].id}` : undefined}
          role="combobox"
          aria-expanded="true"
          aria-controls="command-results"
        /></div>
        <div id="command-results" className="command-palette__results" role="listbox" aria-label="Commands">
          {filtered.map((command, index) => {
            const Icon = command.icon;
            return <button
              id={`command-${command.id}`}
              key={command.id}
              type="button"
              role="option"
              aria-selected={selected === index}
              className={cx('command-item', selected === index && 'is-selected')}
              onMouseEnter={() => setSelected(index)}
              onClick={() => runCommand(command)}
            ><span className="command-item__icon"><Icon size={16} /></span><span><strong>{command.title}</strong><small>{command.detail}</small></span>{command.shortcut ? <kbd>{command.shortcut}</kbd> : <CornerDownLeft size={13} />}</button>;
          })}
          {filtered.length === 0 ? <div className="command-palette__empty"><Search size={20} /><strong>No matching actions</strong><span>Try “query”, “agent”, or “theme”.</span></div> : null}
        </div>
        <footer className="command-palette__footer"><span><ArrowUp size={11} /><ArrowDown size={11} />Navigate</span><span><CornerDownLeft size={11} />Open</span><span><kbd>esc</kbd>Close</span><small>Pangrova Studio</small></footer>
      </div>
    </dialog>
  );
}
