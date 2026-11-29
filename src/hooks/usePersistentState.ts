import { useEffect, useState } from 'react';

interface PersistentOptions<T> {
  serialize?: (value: T) => unknown;
  deserialize?: (value: unknown) => T;
}

export function usePersistentState<T>(
  key: string,
  initialValue: T,
  options: PersistentOptions<T> = {},
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key);
      if (stored === null) return initialValue;
      const parsed: unknown = JSON.parse(stored);
      return options.deserialize ? options.deserialize(parsed) : parsed as T;
    } catch {
      return initialValue;
    }
  });

  useEffect(() => {
    try {
      const serialized = options.serialize ? options.serialize(value) : value;
      localStorage.setItem(key, JSON.stringify(serialized));
    } catch {
      // Storage can be unavailable in private browsing or a locked-down webview.
    }
  }, [key, value]);

  return [value, setValue];
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);

  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);

  return matches;
}
