export type ThemeChoice = 'original' | 'light' | 'dark';
export type PaletteChoice = 'cobalt' | 'indigo' | 'slate' | 'violet' | 'amethyst' | 'periwinkle';

export const THEME_STORAGE_KEY = 'motion-appearance';
export const PALETTE_STORAGE_KEY = 'motion-palette';

export const themeOptions: readonly {
  id: ThemeChoice;
  label: string;
  description: string;
  swatches: [string, string, string];
}[] = [
  {
    id: 'original',
    label: 'Original',
    description: 'Soft tinted backdrop with colorful cards',
    swatches: ['#e2ecfa', '#2f5fd0', '#f5f7fd']
  },
  {
    id: 'light',
    label: 'Light',
    description: 'Clean white workspace with colorful cards',
    swatches: ['#f4f6f9', '#2563eb', '#ffffff']
  },
  {
    id: 'dark',
    label: 'Dark',
    description: 'Graphite dark workspace with vibrant cards',
    swatches: ['#15171b', '#7da2f8', '#1e2127']
  }
];

export const paletteOptions: readonly {
  id: PaletteChoice;
  label: string;
  description: string;
  swatch: string;
  tint: string;
}[] = [
  {
    id: 'cobalt',
    label: 'Ocean Cobalt',
    description: 'Crisp, clean royal blue',
    swatch: '#2563eb',
    tint: '#e8f0fe'
  },
  {
    id: 'indigo',
    label: 'Deep Indigo',
    description: 'Balanced classic blue-indigo',
    swatch: '#4338ca',
    tint: '#ebeafd'
  },
  {
    id: 'slate',
    label: 'Nordic Slate',
    description: 'Calm cool steel blue',
    swatch: '#335c81',
    tint: '#e8eff5'
  },
  {
    id: 'violet',
    label: 'Electric Violet',
    description: 'Modern rich violet',
    swatch: '#6d28d9',
    tint: '#f0e9fe'
  },
  {
    id: 'amethyst',
    label: 'Soft Plum',
    description: 'Warm muted purple',
    swatch: '#7e3f8f',
    tint: '#f4eaf7'
  },
  {
    id: 'periwinkle',
    label: 'Original Mist',
    description: 'Classic soft periwinkle blue',
    swatch: '#4964a2',
    tint: '#e9edf9'
  }
];

const validPalettes = new Set<string>(paletteOptions.map(p => p.id));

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

export function resolveStoredPalette(): PaletteChoice {
  try {
    const saved = localStorage.getItem(PALETTE_STORAGE_KEY);
    if (saved && validPalettes.has(saved)) return saved as PaletteChoice;
  } catch {}
  return 'cobalt';
}

export function applyTheme(theme: ThemeChoice, persist = true) {
  document.documentElement.dataset.appearance = theme;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) meta.content = theme === 'dark' ? 'dark' : 'light';
  if (persist) {
    try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch {}
  }
}

export function applyPalette(palette: PaletteChoice, persist = true) {
  document.documentElement.dataset.palette = palette;
  if (persist) {
    try { localStorage.setItem(PALETTE_STORAGE_KEY, palette); } catch {}
  }
}

export function syncLegacySystemTheme(): () => void {
  applyPalette(resolveStoredPalette(), false);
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
