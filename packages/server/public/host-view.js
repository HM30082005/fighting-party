// Big screen (stage 3): everything the host's laptop shows and streams.
// Pure rendering: host.html wires it to the server, host-demo.js feeds it made-up rooms.
import { esc, secondsLeft, noteServerTime, serverTime } from '/common.js';
import { startArena } from '/theme/arena.js';
import { paintFigure } from '/theme/sprites.js';
import { paintLook } from '/theme/fighter.js';
import { createFightView } from '/fight-view.js';
import { loadAbilityArt } from '/fight-effects.js';
import { gridDataUrl } from '/theme/pixel-art.js';
import { openLearn } from '/learn/learn.js';
import { pauseHtml, wirePause, tickPause } from '/learn/pause.js';

const STAGE_W = 1600;
const STAGE_H = 900;

const ROUNDS = {
  create: { n: 1, title: 'Create your fighter', text: 'Take a photo of yourself (or anything with arms and legs). It becomes your pixel fighter.' },
  survey: { n: 2, title: 'Roast survey', text: 'Answer questions about the friend on your phone. Funny stories wanted. Nobody sees who wrote what.' },
  draft: { n: 3, title: 'Blind draft', text: 'Pick 3 of 5 mystery abilities. You only get the cooldown and a vague hint. Choose wisely. Or don\'t.' },
};
const SPLASHES = [
  'Now with 100% more roasting!', 'Friendships not included!', 'Built on lies about your friends!',
  'Pixel-perfect betrayal!', 'No refunds!', 'Phones out!', 'Your mum would be proud!', 'Bring snacks!',
];
const SPICE = [
  ['family', 'Family-friendly', 'Playful teasing anyone could hear'],
  ['pub', 'Pub level', 'Drunk stories and nights out are in'],
  ['nolimits', 'No limits', 'Anything goes except slurs and real threats'],
];
const spiceName = (v) => (SPICE.find((x) => x[0] === v) ?? SPICE[2])[1];
const BOT_LEVELS = [['easy', 'Easy', 'Slow, rarely blocks, mashes abilities'], ['normal', 'Normal', 'Blocks some, uses abilities in range'], ['hard', 'Hard', 'Quick, blocks a lot, plays its combos']];
const KEY_LABEL = { left: '◀', right: '▶', up: '▲', down: '▼', punch: 'PUNCH', kick: 'KICK', block: 'BLOCK', ab0: 'AB1', ab1: 'AB2', ab2: 'AB3' };

/**
 * handlers.watch = true makes it the spectator page (/watch): same screens, no host controls.
 * handlers.pauseFor() (PC play page) = { meId, kit } for the pause screen; handlers.onPause(on) pauses / unpauses.
 */
export function createHostView(root, handlers = {}) {
  const watching = !!handlers.watch;
  root.innerHTML = `
    <canvas class="px-bg" id="bg" aria-hidden="true"></canvas>
    <div id="stage">
      <div id="screen"></div>
      <div id="reactions" aria-live="polite"></div>
      <div id="hostbar">
        <span class="hint">Host buttons hide when the mouse stops. Press H to show or hide, P to pause.</span>
        <button class="px-btn dark" id="libBtn" title="See and delete saved fighters (opens a new tab)">Saved fighters</button>
        <button class="px-btn dark" id="learnBtn" title="Every effect in the game and how they interact">Learn</button>
        <button class="px-btn dark" id="pauseBarBtn" title="Pause the fight (P)">Pause</button>
        <button class="px-btn dark" id="advBarBtn" title="PC controls and pausing for this room">Settings</button>
        <button class="px-btn dark" id="skipBtn">Skip</button>
        <button class="px-btn dark" id="restartBtn">New game</button>
        <button class="px-btn red" id="closeBtn">Close room</button>
      </div>
      <div id="advPanel" hidden></div>
      <div id="pausePanel" class="pz pz-inside pz-stage" hidden></div>
      <div id="toast" hidden></div>
      <div id="offline" hidden><div class="px-panel px-notch"><div class="px-label">Connection lost</div><div class="big">Reconnecting…</div></div></div>
    </div>`;
  const $ = (s) => root.querySelector(s);
  const arena = startArena($('#bg'));
  const stage = $('#stage');
  stage.classList.toggle('watch', watching);
  const screen = $('#screen');
  let state = null;
  let screenKey = '';
  let splash = SPLASHES[Math.floor(Math.random() * SPLASHES.length)];

  function fit() {
    const k = Math.min(innerWidth / STAGE_W, innerHeight / STAGE_H);
    stage.style.setProperty('--k', String(k));
  }
  addEventListener('resize', fit);
  fit();

  // Host buttons fade out when the mouse is idle, so the stream looks clean.
  let idle = 0;
  let pinned = null; // null = auto, true = always shown, false = always hidden
  const bar = $('#hostbar');
  const showBar = () => {
    if (pinned === false) return;
    bar.classList.add('show');
    clearTimeout(idle);
    if (pinned !== true) idle = setTimeout(() => bar.classList.remove('show'), 3000);
  };
  addEventListener('mousemove', showBar);
  addEventListener('keydown', (e) => {
    // P pauses / unpauses the fight from the big screen (when the room's Settings allow pausing).
    if ((e.key === 'p' || e.key === 'P') && !watching && state?.pauseEnabled && (liveMatch() || state.pause) && !e.target.closest?.('input, textarea')) {
      handlers.onPause?.(!state.pause || !!state.pause.resumeAt);
    }
    if (e.key === 'h' || e.key === 'H') {
      pinned = bar.classList.contains('show') ? false : true;
      bar.classList.toggle('show', pinned);
    }
  });
  $('#skipBtn').onclick = () => handlers.onSkip?.();
  $('#restartBtn').onclick = () => handlers.onRestart?.();
  $('#closeBtn').onclick = () => handlers.onClose?.();
  // The saved-fighter library opens in its own tab so the room keeps running here.
  $('#libBtn').onclick = () => window.open('/fighters', '_blank');

  $('#learnBtn').onclick = () => openLearn();
  $('#pauseBarBtn').onclick = () => handlers.onPause?.(!state?.pause || !!state.pause.resumeAt);

  // Settings (stage 11, 12): which PC controls the PC play page (/pc) may use, and pausing. Any time.
  const ADV = [
    ['gamepad', '🎮 Gamepad control', 'PC players can fight with a gamepad (Xbox, PlayStation, Switch Pro...) on the PC play page.'],
    ['keyboard', '⌨ Keyboard control', 'PC players can fight with the keyboard on the PC play page (and on the game page).'],
    ['pause', '⏸ Too fast for you buddy? (Enable Pause)', 'Anyone can pause a fight from their phone or the PC play page. Whoever paused, or the host, unpauses. The pause screen shows the abilities seen so far and the Learn pages.'],
  ];
  const settingsNow = () => ({ ...(state?.controls ?? { gamepad: true, keyboard: true }), pause: !!state?.pauseEnabled });
  let advOpen = false;
  function paintAdv() {
    const el = $('#advPanel');
    el.hidden = !advOpen || !state;
    if (el.hidden) return;
    const c = settingsNow();
    el.innerHTML = `<div class="px-panel px-notch adv">
      <div class="adv-head"><h2 class="px-title">Settings</h2><button class="px-btn dark" id="advClose">Done</button></div>
      <p class="adv-text">What players may use to play in this room. Off means it's ignored. Phones always work.
        Players on a computer get pointed to the <b>PC play page</b> once the abilities are picked: it shows the fights and takes their controls.</p>
      ${ADV.map(([k, label, tip]) => `<button class="adv-row ${c[k] ? 'on' : ''}" data-adv="${k}" aria-pressed="${c[k] ? 'true' : 'false'}">
        <span class="adv-switch"><i></i></span><span><b>${label}</b><small>${tip}</small></span><span class="adv-state">${c[k] ? 'ON' : 'OFF'}</span></button>`).join('')}
    </div>`;
    el.querySelector('#advClose').onclick = () => { advOpen = false; paintAdv(); };
    el.querySelectorAll('[data-adv]').forEach((b) => (b.onclick = () => handlers.onControls?.({ [b.dataset.adv]: !c[b.dataset.adv] })));
  }
  const openAdv = () => { advOpen = !advOpen; paintAdv(); };
  $('#advBarBtn').onclick = openAdv;

  const player = (id) => state?.players.find((p) => p.id === id);
  const nameOf = (id) => player(id)?.name ?? '?';
  const colorOf = (id) => player(id)?.color ?? '#888';

  function fig(p, scale, pose = 'idle', extra = '') {
    if (!p) return '';
    return `<canvas class="px-figure ${extra}" width="${12 * scale}" height="${17 * scale}" data-fig
      data-color="${esc(p.color)}" data-seed="${esc(p.id)}" data-scale="${scale}" data-pose="${pose}"></canvas>`;
  }
  let frame = 0;
  function paintFigures() {
    screen.querySelectorAll('canvas[data-fig]').forEach((c, i) => {
      const d = c.dataset;
      const look = player(d.seed)?.look;
      if (look) {
        // the player's real fighter (stage 6); cheering = win pose, sad = hit pose
        const pose = d.pose === 'cheer' ? 'win' : d.pose === 'sad' ? 'hit' : 'idle';
        paintLook(c, look, { pose, tick: (frame + i) * 15, face: d.flip === '1' ? -1 : 1 });
      } else {
        paintFigure(c, { color: d.color, seed: d.seed, pose: d.pose, frame: (frame + i) % 2 === 0 ? 1 : 0, flip: d.flip === '1' }, +d.scale);
      }
    });
  }
  setInterval(() => { frame++; paintFigures(); }, 450);

  function plate(p, opts = {}) {
    if (!p) return '';
    const tag = opts.tag ?? '';
    return `<div class="plate ${p.connected ? '' : 'away'}" style="--pc:${esc(p.color)}">
      ${p.isVip && opts.vip !== false ? '<div class="crown" title="VIP">VIP</div>' : ''}
      ${p.bot ? `<div class="crown bot" title="Bot">🤖 ${esc(p.bot[0].toUpperCase() + p.bot.slice(1))}</div>` : ''}
      ${fig(p, opts.scale ?? 6, opts.pose ?? 'idle')}
      <div class="nm">${esc(p.name)}</div>
      ${tag}
      ${opts.kick ? `<button class="kick" data-kick="${esc(p.id)}" title="Remove ${esc(p.name)}">✕</button>` : ''}
    </div>`;
  }

  function timerHtml() {
    return `<div class="timer px-panel px-notch" id="timer" ${state?.deadline ? '' : 'hidden'}><span class="px-label">Time</span><b id="timerNum"></b></div>`;
  }
  function tickTimer() {
    const el = root.querySelector('#timerNum');
    if (!el || !state) return;
    const left = secondsLeft(state.deadline);
    root.querySelector('#timer').hidden = left == null;
    el.textContent = left ?? '';
    el.parentElement.classList.toggle('low', left != null && left <= 10);
  }
  setInterval(tickTimer, 250);

  function corner() {
    return `<div class="corner"><span class="px-label">Room</span> <b>${esc(state.code)}</b></div>`;
  }

  // -------------------------------------------------------------------------- screens

  function startScreen() {
    if (handlers.pc) return pcScreen();
    if (watching) return watchScreen();
    return `
      <div class="title-wrap">
        <div class="logo-box"><h1 class="px-title logo">Party<br>Fighter</h1><div class="splash">${esc(splash)}</div></div>
      </div>
      <div class="menu">
        <button class="px-btn big" id="createBtn">Create room</button>
        <button class="px-btn dark big" id="fsBtn">Full screen</button>
        ${handlers.aiStatus ? '<a class="px-btn dark" id="fightersBtn" href="/fighters">Saved fighters</a>' : ''}
        ${handlers.aiStatus ? '<a class="px-btn dark" id="aiBtn" href="/settings">AI settings</a><div class="ai-chip" id="aiChip"></div>' : ''}
        <div class="err" id="startError"></div>
      </div>
      <div class="footer-note">Up to 8 fighters · everyone plays on their phone</div>`;
  }

  /** Spectator page before it is following a room: ask for the code. */
  function watchScreen() {
    return `
      <div class="title-wrap">
        <div class="logo-box"><h1 class="px-title logo small">Party Fighter</h1></div>
      </div>
      <form class="px-panel px-notch watch-form" id="watchForm">
        <div class="px-label">Watch a game live</div>
        <input id="watchCode" maxlength="4" autocomplete="off" autocapitalize="characters" placeholder="CODE" value="${esc(handlers.code ?? '')}">
        <button class="px-btn" type="submit">Watch</button>
        <div class="err" id="startError"></div>
      </form>
      <div class="footer-note">Fight on your phone, watch here: no stream delay</div>`;
  }

  /** PC play page before it has a room (pc.js shows what to do on top). */
  function pcScreen() {
    return `
      <div class="title-wrap">
        <div class="logo-box"><h1 class="px-title logo small">Party Fighter</h1></div>
      </div>
      <div class="footer-note">PC play: watch the fights and play with your gamepad or keyboard</div>`;
  }

  function controlsLine(s) {
    const c = s.controls ?? { gamepad: true, keyboard: true };
    const on = [c.gamepad && '🎮 gamepad', c.keyboard && '⌨ keyboard'].filter(Boolean);
    return `<div class="pc-hint">On a computer? ${on.length ? `Play with ${on.join(' or ')}` : 'PC controls are off'}${s.pauseEnabled ? ' · ⏸ Pause on' : ''}${watching ? '' : ' · <button class="link" id="advBtn">Settings</button>'}</div>`;
  }

  function lobbyScreen() {
    const s = state;
    const slots = [];
    for (let i = 0; i < 8; i++) {
      const p = s.players[i];
      slots.push(p ? plate(p, { kick: true, scale: 7 }) : `<div class="plate empty"><div class="ghost">?</div><div class="nm">Open slot</div></div>`);
    }
    const vip = s.players.find((p) => p.isVip);
    const need = Math.max(0, 2 - s.players.length);
    const local = s.joinUrl.includes('localhost');
    return `
      <div class="lobby-top">
        <h1 class="px-title logo small">Party Fighter</h1>
      </div>
      <div class="lobby-mid">
        <div class="px-panel px-notch join">
          <div class="px-label">Join on your phone</div>
          <div class="url">${esc(s.joinUrl.replace(/^https?:\/\//, ''))}</div>
          ${local ? '<div class="warn">No tunnel or Wi-Fi address yet: only this computer can join.</div>' : ''}
          ${controlsLine(s)}
          ${!local && !watching ? `<div class="watch-hint">Far away? Watch live at <b>${esc(s.joinUrl.replace(/^https?:\/\//, '').replace('/?room=', '/watch?room='))}</b></div>` : ''}
          <div class="code-row">
            <div>
              <div class="px-label" style="margin-top:28px">Room code</div>
              <div class="code">${[...s.code].map((c) => `<span>${esc(c)}</span>`).join('')}</div>
            </div>
            <div class="spice" role="group" aria-label="Roast level">
              <div class="px-label">Roast level</div>
              ${watching
                ? `<div class="spice-now">${esc(spiceName(s.spice))}</div>`
                : SPICE.map(([v, label, tip]) => `<button class="px-btn ${v === (s.spice ?? 'nolimits') ? '' : 'dark'}" data-spice="${v}" title="${esc(tip)}">${esc(label)}</button>`).join('')}
            </div>
          </div>
        </div>
        <div class="px-panel px-notch qr">
          <img alt="QR code to join" src="${esc(s.qrSrc ?? `/api/rooms/${s.code}/qr.svg?u=${encodeURIComponent(s.joinUrl)}`)}">
          <div class="px-label">Scan to join</div>
        </div>
      </div>
      <div class="px-panel px-notch roster">
        <div class="roster-head">
          <div class="px-label">Fighters <b>${s.players.length}/8</b></div>
          <div class="status">${need ? `Need ${need} more fighter${need > 1 ? 's' : ''} to start` : vip ? `<b style="color:${esc(vip.color)}">${esc(vip.name)}</b> (VIP) can start from their phone` : 'Ready to start'}</div>
          <div class="lobby-btns">
            <div class="friends">
              <button class="px-btn dark" id="friendsBtn" ${s.players.length >= 8 ? 'disabled' : ''}>I need more friends...</button>
              <div class="bot-pick" id="botPick" hidden>
                <span class="px-label">Bot</span>
                ${BOT_LEVELS.map(([v, label, tip]) => `<button class="px-btn ${v === 'normal' ? '' : 'dark'}" data-bot="${v}" title="${esc(tip)}">${label}</button>`).join('')}
                <button class="px-btn dark" id="botCancel" title="Cancel">✕</button>
              </div>
            </div>
            <button class="px-btn" id="startBtn" ${s.players.length < 2 ? 'disabled' : ''}>Start game</button>
          </div>
        </div>
        <div class="slots">${slots.join('')}</div>
      </div>`;
  }

  function roundScreen() {
    const s = state;
    const r = ROUNDS[s.phase];
    const done = s.players.filter((p) => p.done).length;
    let text = r.text;
    if (s.phase === 'survey') {
      text = s.surveyStatus === 'writing'
        ? 'The AI is writing fresh questions about each of you. Get your phones ready…'
        : 'Answer questions about a friend on your phone. Real stories become their special moves. Nobody sees who wrote what.';
    }
    if (s.phase === 'draft' && s.draftStatus === 'writing') {
      text = `The AI is turning your stories into secret abilities… ${s.kitsReady?.length ?? 0} of ${s.players.length} fighters ready. Pick 3 of 5 blind on your phone as soon as yours arrive.`;
    }
    return `
      ${corner()}
      ${timerHtml()}
      <div class="round-head">
        <div class="px-label">Round ${r.n} of 4</div>
        <h1 class="px-title round-title">${esc(r.title)}</h1>
        <p class="round-text">${esc(text)}</p>
        ${s.phase === 'survey' ? `<div class="px-label spice-tag">Roast level: ${esc(spiceName(s.spice))}</div>` : ''}
      </div>
      <div class="crowd">
        ${s.players.map((p) => plate(p, {
          scale: 8, pose: p.done ? 'cheer' : 'idle',
          tag: !p.connected ? '<div class="tag away">Away</div>' : p.done ? '<div class="tag ok">Done!</div>' : '<div class="tag wait"><i></i><i></i><i></i></div>',
        })).join('')}
      </div>
      <div class="progress px-panel px-notch">
        <div class="px-label">${done} of ${s.players.length} done</div>
        <div class="bar"><i style="width:${(100 * done) / Math.max(1, s.players.length)}%"></i></div>
      </div>`;
  }

  function hpBar(hp) {
    const cls = hp <= 20 ? 'crit' : hp <= 45 ? 'low' : '';
    return `<div class="px-hp"><i class="${cls}" style="width:${Math.max(0, Math.min(100, hp))}%"></i></div>`;
  }

  function fightCard(m, t) {
    const a = player(m.a), b = player(m.b);
    const side = (p, key) => {
      const ready = m.readyIds.includes(p?.id);
      const won = m.winnerId === p?.id;
      const lost = m.status === 'done' && !won;
      let under = '';
      if (m.status === 'waiting') under = ready ? '<div class="tag ok">Ready!</div>' : '<div class="tag wait-text">Press READY</div>';
      if (m.status === 'fighting') under = `<div class="keys">${(m.held?.[key] ?? []).map((k) => `<span>${KEY_LABEL[k] ?? esc(k)}</span>`).join('')}</div>`;
      if (m.status === 'done') under = won ? '<div class="tag ok">Winner!</div>' : '<div class="tag away">K.O.</div>';
      return `<div class="fighter ${key}" style="--pc:${esc(p?.color ?? '#888')}">
        <div class="fname">${esc(p?.name ?? '?')}</div>
        ${m.hp ? hpBar(m.hp[key]) : m.hpLeft ? hpBar(m.hpLeft[key]) : hpBar(100)}
        <div class="figbox">${fig(p, 16, won ? 'cheer' : lost ? 'sad' : 'idle', key === 'b' ? 'flip' : '')}</div>
        ${under}
      </div>`;
    };
    const label = m.status === 'fighting' ? 'Fight!' : m.status === 'done' ? `${esc(nameOf(m.winnerId))} wins!` : 'Get ready';
    return `
      <div class="px-label match-no">Fight ${m.index + 1} of ${t.matches.length}</div>
      <div class="versus">
        ${side(a, 'a')}
        <div class="vs-mid"><div class="px-title vs">VS</div><div class="vs-state ${m.status}">${label}</div></div>
        ${side(b, 'b')}
      </div>`;
  }

  function standingsHtml(t, limit = 8) {
    return `<table class="standings">
      <tr><th></th><th>Fighter</th><th>W</th><th>L</th><th>HP</th></tr>
      ${t.standings.slice(0, limit).map((x, i) => `<tr>
        <td class="rank">${i + 1}</td>
        <td><span class="sw" style="background:${esc(colorOf(x.playerId))}"></span>${esc(nameOf(x.playerId))}</td>
        <td>${x.wins}</td><td>${x.losses}</td><td>${x.hpLeft}</td></tr>`).join('')}
    </table>`;
  }

  function liveMatch() {
    const t = state?.tournament;
    const m = t && t.currentIndex != null ? t.matches[t.currentIndex] : null;
    return state?.phase === 'tournament' && m?.status === 'fighting' ? m : null;
  }

  /** The live fight takes the whole screen; fight-view.js draws it from the server's frames. */
  function fightScreen() {
    return '<div class="fight-root" id="fightRoot"></div>';
  }

  function tournamentScreen() {
    const t = state.tournament;
    if (!t) return `${corner()}<div class="round-head"><h1 class="px-title round-title">Tournament</h1></div>`;
    if (liveMatch()) return fightScreen();
    const cur = t.matches[t.currentIndex ?? -1] ?? [...t.matches].reverse().find((m) => m.status === 'done') ?? t.matches[0];
    const next = t.matches.filter((m) => m.status === 'waiting' && m.index !== cur?.index).slice(0, 3);
    return `
      ${corner()}
      ${timerHtml()}
      <div class="tour">
        <div class="arena-col">${cur ? fightCard(cur, t) : ''}</div>
        <div class="side-col">
          <div class="px-panel px-notch">
            <div class="px-label">Standings</div>
            ${standingsHtml(t)}
          </div>
          <div class="px-panel px-notch upnext">
            <div class="px-label">Up next</div>
            ${next.length ? next.map((m) => `<div class="nx"><b style="color:${esc(colorOf(m.a))}">${esc(nameOf(m.a))}</b> vs <b style="color:${esc(colorOf(m.b))}">${esc(nameOf(m.b))}</b></div>`).join('') : '<div class="nx dim">Last fight!</div>'}
          </div>
        </div>
      </div>`;
  }

  /** The 3 abilities that won the most fights they were used in. */
  function abilityAwards(t) {
    const top = (t.abilityStats ?? []).filter((a) => a.fights > 0).slice(0, 3);
    if (!top.length) return '';
    return `<div class="px-label awards-head">Abilities of the night</div>
      <div class="awards">${top.map((a) => `<div class="award">
        ${a.icon ? `<img class="px-icon" alt="" src="${gridDataUrl(a.icon, 2)}">` : '<span class="px-icon blank">✨</span>'}
        <div><b>${esc(a.name)}</b><div class="dim"><span style="color:${esc(colorOf(a.playerId))}">${esc(nameOf(a.playerId))}</span> · won ${a.wins} of ${a.fights} · used ${a.uses}×</div></div>
      </div>`).join('')}</div>`;
  }

  function resultsScreen() {
    const t = state.tournament;
    const order = t ? t.standings.map((x) => player(x.playerId)).filter(Boolean) : state.players;
    const [first, second, third] = order;
    const step = (p, place, h) => p ? `<div class="step p${place}">
        ${fig(p, place === 1 ? 14 : 11, place === 1 ? 'cheer' : 'idle')}
        <div class="nm" style="--pc:${esc(p.color)}">${esc(p.name)}</div>
        <div class="block" style="height:${h}px"><span class="px-title">${place}</span></div>
      </div>` : '';
    return `
      ${corner()}
      <div class="results">
        <div class="podium-wrap">
          <h1 class="px-title round-title">Champion!</h1>
          <div class="podium">${step(second, 2, 150)}${step(first, 1, 220)}${step(third, 3, 100)}</div>
        </div>
        <div class="px-panel px-notch">
          <div class="px-label">Final standings</div>
          ${t ? standingsHtml(t) : ''}
          ${t ? abilityAwards(t) : ''}
          <div class="end-btns">
            <button class="px-btn" id="againBtn">Play again</button>
          </div>
        </div>
      </div>
      <div class="confetti" aria-hidden="true">${Array.from({ length: 40 }, (_, i) => `<i style="left:${(i * 37) % 100}%;animation-delay:${(i * 0.23) % 4}s;background:${['#ffd25a', '#e74c3c', '#3498db', '#2ecc71', '#ff6fb5'][i % 5]}"></i>`).join('')}</div>`;
  }

  // -------------------------------------------------------------------------- render

  function keyFor(s) {
    if (!s) return 'start';
    // During a fight only a new match rebuilds the screen; health etc. arrive in fight frames.
    const live = liveMatch();
    if (live) return `fight:${live.fightId}:${live.index}:${live.a}:${live.b}:${s.players.map((p) => p.id + p.name + p.color).join()}`;
    if (s.phase === 'tournament') return `tour:${JSON.stringify(s.tournament)}:${s.players.map((p) => p.id + p.connected).join()}`;
    return `${s.phase}:${JSON.stringify(s.players)}:${s.joinUrl}:${s.code}:${s.spice}:${JSON.stringify(s.controls ?? null)}:${s.surveyStatus}:${s.draftStatus}:${s.kitsReady?.length ?? 0}`;
  }

  function wire() {
    const wf = root.querySelector('#watchForm');
    if (wf) wf.onsubmit = (e) => { e.preventDefault(); handlers.onWatch?.(root.querySelector('#watchCode').value); };
    const create = root.querySelector('#createBtn');
    if (create) create.onclick = () => handlers.onCreate?.();
    const fs = root.querySelector('#fsBtn');
    if (fs) fs.onclick = () => document.documentElement.requestFullscreen?.().catch(() => {});
    const chip = root.querySelector('#aiChip');
    if (chip) {
      handlers.aiStatus().then((st) => {
        if (!st) return;
        chip.textContent = st.text;
        chip.className = `ai-chip ${st.ok ? 'ok' : 'bad'}`;
      }).catch(() => {});
    }
    const start = root.querySelector('#startBtn');
    if (start) start.onclick = () => handlers.onStart?.();
    const friends = root.querySelector('#friendsBtn');
    // "I need more friends..." swaps itself for the 3 difficulty buttons.
    const pickBot = (open) => {
      root.querySelector('#botPick').hidden = !open;
      friends.hidden = open;
    };
    if (friends) {
      friends.onclick = () => pickBot(true);
      root.querySelector('#botCancel').onclick = () => pickBot(false);
      root.querySelectorAll('[data-bot]').forEach((b) => (b.onclick = () => { pickBot(false); handlers.onAddBot?.(b.dataset.bot); }));
    }
    const adv = root.querySelector('#advBtn');
    if (adv) adv.onclick = openAdv;
    const again = root.querySelector('#againBtn');
    if (again) again.onclick = () => handlers.onRestart?.();
    root.querySelectorAll('[data-spice]').forEach((b) => (b.onclick = () => handlers.onSpice?.(b.dataset.spice)));
    root.querySelectorAll('[data-kick]').forEach((b) => (b.onclick = () => handlers.onKick?.(b.dataset.kick)));
  }

  function render(next) {
    state = next;
    if (state?.serverNow) noteServerTime(state.serverNow);
    if (state?.code) loadAbilityArt(state.code, state.artVersion ?? 0);
    arena.setFlags(state?.players.map((p) => p.color));
    const key = keyFor(state);
    stage.dataset.phase = liveMatch() ? 'fight' : state?.phase ?? 'start';
    $('#skipBtn').hidden = !state || state.phase === 'lobby' || state.phase === 'results';
    $('#restartBtn').hidden = !state || state.phase === 'lobby';
    $('#closeBtn').hidden = !state;
    $('#libBtn').hidden = !state || state.phase !== 'lobby' || !handlers.aiStatus;
    $('#advBarBtn').hidden = !state || watching;
    $('#pauseBarBtn').hidden = !state || watching || !state.pauseEnabled || !(liveMatch() || state.pause);
    $('#pauseBarBtn').textContent = state?.pause && !state.pause.resumeAt ? 'Unpause' : 'Pause';
    paintAdv();
    paintPause();
    if (key === screenKey) return;
    screenKey = key;
    const phase = state?.phase ?? 'start';
    fight?.destroy();
    fight = null;
    const live = liveMatch();
    // Frames from an earlier fight must never be replayed into a new one (e.g. after Play again).
    if (!live || pendingFrame?.matchIndex !== live.index) pendingFrame = null;
    screen.className = `screen-${live ? 'fight' : phase}`;
    screen.innerHTML = !state ? startScreen()
      : phase === 'lobby' ? lobbyScreen()
      : ROUNDS[phase] ? roundScreen()
      : phase === 'tournament' ? tournamentScreen()
      : resultsScreen();
    if (live) {
      const t = state.tournament;
      if (pendingFrame && pendingFrame.fightId !== live.fightId) pendingFrame = null;
      const who = (id) => ({ id, name: nameOf(id), color: colorOf(id), look: player(id)?.look ?? null });
      fight = createFightView(root.querySelector('#fightRoot'), { a: who(live.a), b: who(live.b), label: `Fight ${live.index + 1} of ${t.matches.length}` });
      if (pendingFrame?.matchIndex === live.index) fight.frame(pendingFrame);
    }
    wire();
    paintFigures();
    tickTimer();
  }

  // Stage 12: the pause screen over the fight.
  let pauseKey = '';
  function paintPause() {
    const el = $('#pausePanel');
    const p = state?.pause && liveMatch() ? state.pause : null;
    const opts = handlers.pauseFor ? handlers.pauseFor() : { host: !watching };
    const key = p ? JSON.stringify([p, opts, state.players.map((x) => [x.id, x.name, x.color])]) : '';
    if (key === pauseKey) return;
    pauseKey = key;
    el.hidden = !p;
    el.innerHTML = p ? pauseHtml(state, opts) : '';
    if (p) {
      wirePause(el, { onPause: (on) => handlers.onPause?.(on) });
      tickPause(el, serverTime());
    }
  }
  setInterval(() => { if (!$('#pausePanel').hidden) tickPause($('#pausePanel'), serverTime()); }, 200);

  let fight = null;
  let pendingFrame = null;
  /** A live fight frame from the server (30 per second). */
  function fightFrame(f) {
    pendingFrame = f;
    if (fight && liveMatch()?.index === f.matchIndex) fight.frame(f);
  }

  function reaction(playerId, emoji) {
    const p = player(playerId);
    const el = document.createElement('div');
    el.className = 'react';
    el.style.setProperty('--pc', p?.color ?? '#888');
    el.style.setProperty('--x', `${Math.round(Math.random() * 60)}px`);
    el.innerHTML = `<b>${esc(emoji)}</b><span>${esc(p?.name ?? '?')}</span>`;
    $('#reactions').appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  let toastTimer = 0;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = !msg;
    clearTimeout(toastTimer);
    if (msg) toastTimer = setTimeout(() => (el.hidden = true), 4000);
  }
  function startError(msg) {
    const el = root.querySelector('#startError');
    if (el) el.textContent = msg; else toast(msg);
  }

  render(null);
  return {
    render,
    frame: fightFrame,
    reaction,
    toast,
    startError,
    setOnline(on) { $('#offline').hidden = on; },
    /** The PC play page's own player changed (their kit): redraw the pause screen. */
    repaintPause: paintPause,
    newSplash() { splash = SPLASHES[Math.floor(Math.random() * SPLASHES.length)]; },
  };
}
