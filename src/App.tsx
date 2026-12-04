import { lazy, Suspense } from 'react';
import { AppProvider } from './context/AppContext';
import { AppShell } from './components/AppShell';

const NativeWorkbench = lazy(() => import('./pages/NativeWorkbench'));

export default function App() {
  const invoke = window.__TAURI__?.core?.invoke;
  if (invoke) {
    return <Suspense fallback={<div className="page-loading" role="status">Loading Workbench…</div>}>
      <NativeWorkbench invoke={invoke} />
    </Suspense>;
  }
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}
