/// <reference types="vite/client" />

type NativeInvoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

interface Window {
  __TAURI__?: { core?: { invoke?: NativeInvoke } };
}
