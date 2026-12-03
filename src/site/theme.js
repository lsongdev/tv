const root = document.documentElement;
const media = matchMedia('(prefers-color-scheme: dark)');
const choices = ['system', 'light', 'dark'];
export function getTheme() {
  try { const value = localStorage.getItem('tv_theme'); return choices.includes(value) ? value : 'system'; } catch { return 'system'; }
}
export function applyTheme(value = getTheme()) {
  if (!choices.includes(value)) value = 'system';
  const resolved = value === 'system' ? (media.matches ? 'dark' : 'light') : value;
  root.dataset.theme = resolved;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#101114' : '#f8f9fb');
}
export function setTheme(value) {
  try { localStorage.setItem('tv_theme', value); } catch {}
  applyTheme(value);
}
applyTheme();
media.addEventListener('change', () => { if (getTheme() === 'system') applyTheme('system'); });
