import { language, t as tr } from '/i18n.js';
// Stage 12: the Learn pages. Every effect in the game and how effects interact.
// Shared by the phones (/), the PC play page (/pc) and the big screen (/host, /watch).
// The words come from the server (/api/learn, built in packages/shared/src/learn.ts), so they
// live in one place for translating.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const books = new Map();
function loadBook(locale) {
  if (!books.has(locale)) {
    books.set(locale, fetch(`/api/learn?lang=${locale}`, { cache: 'no-cache' })
      .then((r) => r.json())
      .then((r) => {
        if (!r.ok) throw new Error('Missing Learn book');
        return r.book;
      })
      .catch((e) => {
        books.delete(locale);
        throw e;
      }));
  }
  return books.get(locale);
}

document.addEventListener('roomlanguagechange', () => {
  if (isLearnOpen()) {
    closeLearn();
    openLearn();
  }
});

let cssAdded = false;
function addCss() {
  if (cssAdded || document.querySelector('link[href="/learn/learn.css"]')) return;
  cssAdded = true;
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = '/learn/learn.css';
  document.head.appendChild(l);
}
addCss();

/** Remembered per browser: the section the reader looked at last. */
const LAST = 'fp-learn-section';
const store = {
  get() { try { return localStorage.getItem(LAST); } catch { return null; } },
  set(v) { try { localStorage.setItem(LAST, v); } catch { /* private mode */ } },
};

let open = null;

/**
 * Opens the Learn pages over `parent` (default: the whole window).
 * Options: section = which section to show first, onClose = called when it closes.
 * Returns { close }. Only one is open at a time.
 */
export function openLearn({ parent = document.body, section, onClose } = {}) {
  addCss();
  open?.close();
  const el = document.createElement('div');
  el.className = `learn ${parent === document.body ? 'learn-window' : 'learn-inside'}`;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.innerHTML = '<div class="learn-box"><div class="learn-loading">…</div></div>';
  parent.appendChild(el);
  // Taps inside must not reach the gamepad or the page under it.
  for (const t of ['pointerdown', 'touchstart', 'touchmove', 'contextmenu']) el.addEventListener(t, (e) => e.stopPropagation(), { passive: true });

  let current = section || store.get() || 'basics';
  let query = '';
  let book = null;

  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
  };
  addEventListener('keydown', onKey, true);

  function close() {
    if (!el.isConnected) return;
    removeEventListener('keydown', onKey, true);
    el.remove();
    if (open === handle) open = null;
    onClose?.();
  }
  el.addEventListener('click', (e) => { if (e.target === el) close(); });

  function entryHtml(x) {
    return `<div class="learn-entry">
      <span class="learn-ic">${esc(x.icon)}</span>
      <div><b>${esc(x.name)}</b>${x.tags ? x.tags.map((t) => ` <span class="learn-tag">${esc(t)}</span>`).join('') : ''}
      <p>${esc(x.text)}</p></div></div>`;
  }

  function bodyHtml() {
    if (query) {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const hits = [];
      for (const s of book.sections) {
        for (const g of s.groups) {
          for (const x of g.entries) {
            const hay = `${x.name} ${x.text} ${(x.tags ?? []).join(' ')} ${g.title} ${s.title}`.toLowerCase();
            if (words.every((w) => hay.includes(w))) hits.push(x);
          }
        }
      }
      return hits.length ? hits.map(entryHtml).join('') : `<p class="learn-none">${esc(book.noResults)}</p>`;
    }
    const s = book.sections.find((x) => x.id === current) ?? book.sections[0];
    return `<p class="learn-intro">${esc(s.intro)}</p>${s.groups.map((g) => `
      ${g.title ? `<h3>${esc(g.title)}</h3>` : ''}${g.entries.map(entryHtml).join('')}`).join('')}`;
  }

  function paintBody() {
    el.querySelector('.learn-body').innerHTML = bodyHtml();
    el.querySelectorAll('[data-sec]').forEach((b) => b.classList.toggle('on', !query && b.dataset.sec === current));
  }

  function paint() {
    el.querySelector('.learn-box').innerHTML = `
      <div class="learn-head">
        <h2>📖 ${esc(book.title)}</h2>
        <input class="learn-search" type="search" placeholder="${esc(book.searchPlaceholder)}" aria-label="${esc(book.searchPlaceholder)}" enterkeyhint="search">
        <button class="learn-x" type="button" aria-label="${esc(book.close)}">✕</button>
      </div>
      <div class="learn-tabs">${book.sections.map((s) => `<button type="button" data-sec="${esc(s.id)}">${esc(s.icon)} ${esc(s.title)}</button>`).join('')}</div>
      <div class="learn-body"></div>`;
    el.querySelector('.learn-x').onclick = close;
    const search = el.querySelector('.learn-search');
    search.oninput = () => { query = search.value.trim(); paintBody(); };
    // Keys typed in the search box must not move the fighter (PC play page, keyboard testing).
    search.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
    search.addEventListener('keyup', (e) => e.stopPropagation());
    el.querySelectorAll('[data-sec]').forEach((b) => (b.onclick = () => {
      current = b.dataset.sec;
      store.set(current);
      query = '';
      search.value = '';
      paintBody();
      el.querySelector('.learn-body').scrollTop = 0;
    }));
    paintBody();
  }

  loadBook(language()).then((b) => {
    if (!el.isConnected) return;
    book = b;
    paint();
  }).catch(() => {
    if (!el.isConnected) return;
    el.querySelector('.learn-box').innerHTML = `<div class="learn-loading">${tr("Could not load the Learn pages. Check your connection.")}<br><button class="learn-x" type="button">✕</button></div>`;
    el.querySelector('.learn-x').onclick = close;
  });

  const handle = { close, get isOpen() { return el.isConnected; } };
  open = handle;
  return handle;
}

export function isLearnOpen() {
  return !!open?.isOpen;
}

export function closeLearn() {
  open?.close();
}
