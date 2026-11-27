import russian from '/ru.js';

export const language = () => document.documentElement.lang;
export function setLanguage(next) {
  const normalized = next === 'ru' ? 'ru' : 'en';
  if (language() === normalized) return false;
  document.documentElement.lang = normalized;
  document.dispatchEvent(new Event('roomlanguagechange'));
  return true;
}

export function t(english) {
  return language() === 'ru' && Object.hasOwn(russian, english) ? russian[english] : english;
}

export function localizeStatic(root) {
  for (const el of root.querySelectorAll('[data-room-text]')) el.textContent = t(el.dataset.roomText);
  for (const el of root.querySelectorAll('[data-room-title]')) el.title = t(el.dataset.roomTitle);
  for (const el of root.querySelectorAll('[data-room-aria-label]')) el.setAttribute('aria-label', t(el.dataset.roomAriaLabel));
}
