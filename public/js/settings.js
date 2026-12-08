import { DEFAULT_SETTINGS, sanitizeSettings } from './settings-schema.js';

const KEY = 'blindchess-settings';

export function loadLocalSettings() {
  try {
    const stored = localStorage.getItem(KEY);
    if (stored) return sanitizeSettings(JSON.parse(stored));
  } catch { /* повреждённые или недоступные настройки */ }
  // Первый визит: учитываем системную настройку «Повышенная контрастность».
  return sanitizeSettings({ ...DEFAULT_SETTINGS, highContrast: window.matchMedia?.('(prefers-contrast: more)').matches || false });
}

export function saveLocalSettings(settings) {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* необязательно */ }
}

// Применение к странице: масштаб текста через CSS-переменную, контраст — классом.
export function applySettings(settings) {
  const root = document.documentElement;
  root.style.setProperty('--text-scale', String(settings.textScale));
  root.classList.toggle('high-contrast', settings.highContrast);
  root.classList.toggle('text-large', settings.textScale >= 1.25);
  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.content = settings.highContrast ? '#000000' : '#161a23';
}
