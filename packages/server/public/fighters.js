// Saved fighters (host only): see, download and delete the fighters in this computer's library.
import { esc } from '/common.js';
import { startArena } from '/theme/arena.js';
import { paintLook } from '/theme/fighter.js';

startArena(document.getElementById('bg'));
const $ = (s, el = document) => el.querySelector(s);
const list = $('#list');
let fighters = [];
let confirming = null;
let toastTimer = 0;

// Came here from the host page: Back returns to the same tab's room (opened in a new tab: close it).
if (window.opener) {
  const back = $('#backBtn');
  back.textContent = '✕ Close';
  back.onclick = (e) => { e.preventDefault(); window.close(); };
}

function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = bad ? 'bad' : '';
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3000);
}

function hostOnly() {
  document.body.innerHTML = `<main id="page"><section class="px-panel px-notch"><div class="px-label">Host only</div>
    <p>Saved fighters can only be managed on the computer running the game, at <b>http://localhost:3030/fighters</b>.</p></section></main>`;
  throw new Error('forbidden');
}

async function load() {
  const res = await fetch('/api/presets', { cache: 'no-store' });
  if (res.status === 403) hostOnly();
  const body = await res.json();
  fighters = body.fighters ?? [];
  render();
}

const when = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function card(f) {
  const confirm = confirming === f.id;
  return `<article class="px-panel px-notch fcard" data-id="${f.id}">
    <div class="fig">${f.look ? '<canvas width="144" height="198"></canvas>' : '<div class="broken-fig">?</div>'}</div>
    <h2>${esc(f.name)}</h2>
    <div class="meta">Saved ${esc(when(f.savedAt))}</div>
    ${f.broken ? `<div class="err">Can't be loaded any more: ${esc(f.broken)}</div>` : `<ul>${f.abilities.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>`}
    ${f.inUse.length ? `<div class="use">Playing now in room ${f.inUse.map(esc).join(', ')}</div>` : ''}
    ${confirm
      ? `<div class="confirm">
          <p>Delete <b>${esc(f.name)}</b> for good?${f.inUse.length ? ' Whoever is playing it keeps it until this game ends.' : ''}</p>
          <div class="btns"><button class="px-btn red" data-yes>Yes, delete</button><button class="px-btn dark" data-no>Keep</button></div>
        </div>`
      : `<div class="btns">
          <a class="px-btn dark" href="/api/presets/${f.id}/file" download>Download</a>
          <button class="px-btn red" data-del>Delete</button>
        </div>`}
  </article>`;
}

function render() {
  $('#countLine').textContent = fighters.length
    ? `${fighters.length} saved fighter${fighters.length === 1 ? '' : 's'}, newest first.`
    : 'No saved fighters yet. Players can save theirs on their phone when a game ends.';
  list.innerHTML = fighters.length ? fighters.map(card).join('') : '';
  for (const el of list.querySelectorAll('.fcard')) {
    const f = fighters.find((x) => x.id === Number(el.dataset.id));
    const c = $('canvas', el);
    if (c && f.look) paintLook(c, f.look, { pose: 'idle' });
    const del = $('[data-del]', el);
    if (del) del.onclick = () => { confirming = f.id; render(); $('[data-no]', list)?.focus(); };
    const no = $('[data-no]', el);
    if (no) no.onclick = () => { confirming = null; render(); };
    const yes = $('[data-yes]', el);
    if (yes) yes.onclick = () => remove(f, el);
  }
}

async function remove(f, el) {
  el.classList.add('busy');
  const res = await fetch(`/api/presets/${f.id}`, { method: 'DELETE', headers: { 'x-fp-host': '1' } });
  if (res.status === 403) hostOnly();
  confirming = null;
  if (res.ok || res.status === 404) {
    fighters = fighters.filter((x) => x.id !== f.id);
    toast(`${f.name} deleted`);
  } else {
    toast(`Couldn't delete ${f.name}`, true);
  }
  render();
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && confirming != null) { confirming = null; render(); }
});
// Refresh when coming back to the tab (someone may have saved a new fighter meanwhile).
document.addEventListener('visibilitychange', () => { if (!document.hidden && confirming == null) load().catch(() => {}); });
load().catch((e) => { if (e.message !== 'forbidden') toast('Could not load the saved fighters', true); });
