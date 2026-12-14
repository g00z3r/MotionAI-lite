export type ThemeChoice = 'original' | 'light' | 'dark';

export const THEME_STORAGE_KEY = 'motion-appearance';

export const themeOptions: readonly {
  id: ThemeChoice;
  label: string;
  description: string;
  swatches: [string, string, string];
}[] = [
  {
    id: 'original',
    label: 'Original',
    description: 'Soft lavender tint with Motion purple accents',
    swatches: ['#f5f4fa', '#6250c4', '#ffffff']
  },
  {
    id: 'light',
    label: 'Light',
    description: 'Restrained neutral light workspace',
    swatches: ['#f4f5f7', '#2c5da6', '#ffffff']
  },
  {
    id: 'dark',
    label: 'Dark',
    description: 'Restrained graphite dark workspace',
    swatches: ['#15171b', '#8fa4e8', '#1e2127']
  }
];

export function resolveStoredTheme(): ThemeChoice {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'original' || saved === 'light' || saved === 'dark') return saved;
    if (saved === 'system') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
  } catch {}
  return 'original';
}

export function applyTheme(theme: ThemeChoice, persist = true) {
  document.documentElement.dataset.appearance = theme;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) meta.content = theme === 'dark' ? 'dark' : 'light';
  if (persist) {
    try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch {}
  }
}

export function syncLegacySystemTheme(): () => void {
  try {
    if (localStorage.getItem(THEME_STORAGE_KEY) !== 'system') return () => {};
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => {
      try {
        if (localStorage.getItem(THEME_STORAGE_KEY) === 'system') {
          applyTheme(query.matches ? 'dark' : 'light', false);
        }
      } catch {}
    };
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  } catch {
    return () => {};
  }
}
