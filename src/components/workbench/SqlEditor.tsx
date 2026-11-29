import CodeMirror from '@uiw/react-codemirror';
import { sql } from '@codemirror/lang-sql';
import { oneDark } from '@codemirror/theme-one-dark';
import { keymap } from '@codemirror/view';
import { useEffect, useMemo, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { useMediaQuery } from '../../hooks/usePersistentState';

export function SqlEditor({ value, onChange, onRun, height = 220 }: { value: string; onChange: (value: string) => void; onRun: () => void; height?: number }) {
  const { settings } = useApp();
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)');
  const onRunRef = useRef(onRun);
  const dark = settings.theme === 'dark' || (settings.theme === 'system' && systemDark);
  useEffect(() => {
    onRunRef.current = onRun;
  }, [onRun]);
  const extensions = useMemo(() => [sql(), keymap.of([{ key: 'Mod-Enter', run: () => { onRunRef.current(); return true; } }])], []);

  return (
    <div className="sql-editor">
      <CodeMirror
        value={value}
        onChange={onChange}
        extensions={extensions}
        theme={dark ? oneDark : undefined}
        height={`${height}px`}
        placeholder="SELECT * FROM iceberg.analytics.events LIMIT 100;"
        aria-label="SQL editor"
        basicSetup={{
          lineNumbers: true,
          foldGutter: false,
          highlightActiveLine: true,
          highlightActiveLineGutter: true,
          autocompletion: true,
          bracketMatching: true,
          closeBrackets: true,
        }}
        indentWithTab={false}
      />
      <div className="sql-editor__status">
        <span>SQL</span>
        <span>UTF-8</span>
        <span>Read-only client</span>
        <span><kbd>⌘</kbd> + <kbd>Enter</kbd> to run</span>
      </div>
    </div>
  );
}
