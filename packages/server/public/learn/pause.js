import { t as tr } from '/i18n.js';
// Stage 12: the pause screen. Shown over the fight on the big screen, the PC play page and phones
// when the host's Settings allow pausing ("Too fast for you buddy? (Enable Pause)") and someone paused.
// Lists everyone's abilities as far as they're known: an ability shows what it does only once it
// has been used (the same rule as the phones), the rest stay "not seen yet".
import { gridDataUrl } from '/theme/pixel-art.js';
import { openLearn } from '/learn/learn.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Every word the pause screen shows (stage 13 translates these).
export const PAUSE_WORDS = {
  get paused() { return tr('Paused'); },
  pausedBy: (name) => `${name}${tr(" paused the fight")}`,
  get pausedByHost() { return tr('The host paused the fight'); },
  backIn: (n) => `${tr("Back in ")}${n}…`,
  get unpause() { return tr('▶ Unpause'); },
  get pauseAgain() { return tr('Wait, pause again'); },
  get learn() { return tr('📖 Learn'); },
  get pause() { return tr('⏸ Pause'); },
  whoUnpauses: (name) => `${name}${tr(" or the host can unpause.")}`,
  get whoUnpausesHost() { return tr('The host can unpause.'); },
  get yours() { return tr('Your abilities'); },
  get everyone() { return tr('Abilities seen so far'); },
  notSeen: (n) => `${n}${tr(" not seen yet")}`,
  get noneSeen() { return tr('No abilities seen yet'); },
  get useToFind() { return tr('Use it once to find out what it really does.'); },
  get fighting() { return tr('fighting'); },
};

const ACT = { charge: '✊ hold to charge', toggle: '🔁 on/off', channel: '✊ hold', passive: '⚙️ passive', ultimate: '⭐ once per fight' };

const TYPE_GLYPH = { melee: '👊', projectile: '☄️', defence: '🛡️', movement: '💨', ultimate: '⭐', zone: '🪤', support: '💚', curse: '🌀', chaos: '🎲' };
const glyph = (type) => TYPE_GLYPH[String(type ?? '').toLowerCase().replace(/[^a-z]/g, '')] ?? '✨';
const icon = (grid, type, k = 2) => (grid ? `<img class="px-icon" alt="" src="${gridDataUrl(grid, k)}">` : `<span class="pz-noicon">${glyph(type)}</span>`);

function abilityHtml(a, { known = true } = {}) {
  const meta = [a.type && `<span class="pz-badge">${esc(tr(a.type))}</span>`, a.cooldown ? `<span class="pz-badge">⏱ ${esc(a.cooldown)}${tr("s")}</span>` : '', ACT[a.activation] ? `<span class="pz-badge">${tr(ACT[a.activation])}</span>` : ''].join(' ');
  const text = known && a.description ? esc(a.description) : `${esc(a.hint ?? '')} <i>${PAUSE_WORDS.useToFind}</i>`;
  return `<div class="pz-ab">${icon(a.icon, a.type)}<div><b>${esc(a.name)}</b> ${meta}<p>${text}</p></div></div>`;
}

/**
 * The pause screen's markup. pub = room state (with pub.pause set).
 * opts.meId = this screen's player (phones, PC page), opts.kit = their own 3 abilities (with hints),
 * opts.host = this is the host's big screen.
 */
export function pauseHtml(pub, { meId = null, kit = null, host = false } = {}) {
  const p = pub?.pause;
  if (!p) return '';
  const player = (id) => pub.players.find((x) => x.id === id);
  const by = p.byId ? player(p.byId) : null;
  const canUnpause = host || (meId && p.byId === meId);
  const canPause = !!meId || host;
  const head = p.byId ? PAUSE_WORDS.pausedBy(`<b style="color:${esc(by?.color ?? '#fff')}">${esc(by?.name ?? '?')}</b>`) : PAUSE_WORDS.pausedByHost;
  const buttons = [
    p.resumeAt
      ? (canPause ? `<button class="pz-btn" data-pz="pause">${PAUSE_WORDS.pauseAgain}</button>` : '')
      : (canUnpause ? `<button class="pz-btn go" data-pz="unpause">${PAUSE_WORDS.unpause}</button>` : ''),
    `<button class="pz-btn" data-pz="learn">${PAUSE_WORDS.learn}</button>`,
  ].join('');
  const who = p.resumeAt ? '' : `<div class="pz-who">${p.byId ? PAUSE_WORDS.whoUnpauses(esc(by?.name ?? '?')) : PAUSE_WORDS.whoUnpausesHost}</div>`;
  const mine = kit?.length
    ? `<div class="pz-sec"><h3>${PAUSE_WORDS.yours}</h3>${kit.map((k) => abilityHtml(k, { known: !!k.description })).join('')}</div>`
    : '';
  const others = p.fighters.filter((f) => f.playerId !== meId || !kit?.length).map((f) => {
    const pl = player(f.playerId);
    return `<div class="pz-fighter ${f.fighting ? 'fighting' : ''}">
      <div class="pz-name" style="--pc:${esc(pl?.color ?? '#888')}"><b>${esc(pl?.name ?? '?')}</b>${f.fighting ? ` <span class="pz-badge hot">${PAUSE_WORDS.fighting}</span>` : ''}</div>
      ${f.known.map((a) => abilityHtml(a)).join('')}
      ${f.hidden ? `<div class="pz-hidden">${'❓'.repeat(f.hidden)} ${f.known.length ? PAUSE_WORDS.notSeen(f.hidden) : PAUSE_WORDS.noneSeen}</div>` : ''}
    </div>`;
  }).join('');
  return `<div class="pz-box">
    <div class="pz-top">
      <h2 class="pz-title">${PAUSE_WORDS.paused}</h2>
      <div class="pz-by">${head}</div>
      <div class="pz-count" data-resume-at="${p.resumeAt ?? ''}"></div>
      <div class="pz-btns">${buttons}</div>
      ${who}
    </div>
    <div class="pz-scroll">
      ${mine}
      <div class="pz-sec"><h3>${PAUSE_WORDS.everyone}</h3><div class="pz-grid">${others}</div></div>
    </div>
  </div>`;
}

/** Wires the buttons inside a pause screen. handlers: onPause(on), learnParent (where Learn opens). */
export function wirePause(el, { onPause, learnParent } = {}) {
  el.querySelectorAll('[data-pz]').forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      const act = b.dataset.pz;
      if (act === 'learn') openLearn({ parent: learnParent });
      else onPause?.(act === 'pause');
    };
  });
  for (const t of ['pointerdown', 'touchstart', 'contextmenu']) el.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
}

/** Updates the 3-2-1 after an unpause. Call it often (it only touches the text). */
export function tickPause(el, serverNow) {
  const c = el?.querySelector('.pz-count');
  if (!c) return;
  const at = Number(c.dataset.resumeAt || 0);
  const text = at ? PAUSE_WORDS.backIn(Math.max(1, Math.ceil((at - serverNow) / 1000))) : '';
  if (c.textContent !== text) c.textContent = text;
}
