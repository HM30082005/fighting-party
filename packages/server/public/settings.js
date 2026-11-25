// AI settings screen (stage 5). Talks to /api/ai/* on this computer only.
import { esc } from '/common.js';
import { startArena } from '/theme/arena.js';

startArena(document.getElementById('bg'));
const $ = (s, el = document) => el.querySelector(s);

const INFO = {
  'claude-cli': {
    name: 'Claude Code',
    blurb: 'Uses Claude Code on this computer, signed in with your Claude plan. No extra cost: it counts towards your plan\'s usage limits.',
    setup: 'Not working? Install Claude Code, then open Terminal, run <code>claude</code> once and log in.',
    fields: [['command', 'Command or full path', 'claude'], ['model', 'Model (empty = default)', 'e.g. sonnet, opus, haiku']],
  },
  'codex-cli': {
    name: 'Codex',
    blurb: 'Uses OpenAI\'s Codex on this computer, signed in with your ChatGPT plan. No extra cost: it counts towards your plan\'s limits.',
    setup: 'Not working? Install Codex, then open Terminal, run <code>codex</code> once and sign in with ChatGPT.',
    fields: [['command', 'Command or full path', 'codex'], ['model', 'Model (empty = default)', '']],
  },
  'anthropic-api': {
    name: 'Anthropic API key',
    cost: true,
    blurb: 'Pay per use with your own API key from the Claude Console. Only used when ticked. The key stays on this computer.',
    fields: [['apiKey', 'API key', 'sk-ant-…'], ['model', 'Model', 'claude-opus-5-5']],
  },
  'openai-api': {
    name: 'OpenAI API key',
    cost: true,
    blurb: 'Pay per use with your own OpenAI API key. Only used when ticked. The key stays on this computer.',
    fields: [['apiKey', 'API key', 'sk-…'], ['model', 'Model', 'gpt-5-mini']],
  },
  fake: {
    name: 'Fake (no AI)',
    blurb: 'Made-up answers, for trying the game with no AI at all. Every fighter comes out the same.',
    fields: [],
  },
};
const CFG_KEY = { 'claude-cli': 'claudeCli', 'codex-cli': 'codexCli', 'anthropic-api': 'anthropicApi', 'openai-api': 'openaiApi' };

let status = null;
let toastTimer = 0;

function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = bad ? 'bad' : '';
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2500);
}

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-fp-host': '1' },
    body: JSON.stringify(body),
  });
  if (res.status === 403) {
    document.body.innerHTML = `<main id="page"><section class="px-panel px-notch"><div class="px-label">Host only</div>
      <p>AI settings only open on the computer running the game, at <b>http://localhost:3030/settings</b>.</p></section></main>`;
    throw new Error('forbidden');
  }
  return res.json();
}

// ------------------------------------------------------------------------- providers

function providerCard(p, s) {
  const info = INFO[p.id];
  const cfg = s[CFG_KEY[p.id]] ?? {};
  const isPrimary = s.primary === p.id;
  const isBackup = s.fallbacks.includes(p.id);
  const fields = info.fields.map(([key, label, ph]) => {
    if (key === 'apiKey') {
      const saved = cfg.key ? `Saved: ${esc(cfg.key)}` : cfg.envKey ? 'Using the key from the environment' : 'No key saved';
      return `<label>${label}<input type="password" data-k="${key}" placeholder="${esc(ph)}" autocomplete="off">
        <small>${saved}${cfg.key ? ' · <a href="#" data-clear>remove</a>' : ''}</small></label>`;
    }
    return `<label>${label}<input data-k="${key}" value="${esc(cfg[key] ?? '')}" placeholder="${esc(ph)}" spellcheck="false"></label>`;
  }).join('');
  return `
    <article class="px-panel px-notch prov ${isPrimary ? 'primary' : ''}" data-id="${p.id}">
      <div class="prov-head">
        <h2>${esc(info.name)}</h2>
        ${info.cost ? '<span class="tag cost">Costs money</span>' : ''}
        <span class="status ${p.ready ? 'ok' : 'bad'}" title="${esc(p.path ?? '')}">● ${esc(p.detail)}</span>
      </div>
      <p>${info.blurb}</p>
      ${info.setup && !p.ready ? `<p class="setup">${info.setup}</p>` : ''}
      <div class="roles">
        <label class="check"><input type="radio" name="primary" value="${p.id}" ${isPrimary ? 'checked' : ''}> First choice</label>
        <label class="check"><input type="checkbox" class="fb" ${isBackup ? 'checked' : ''} ${isPrimary ? 'disabled' : ''}> Backup</label>
      </div>
      ${fields ? `<div class="grid2">${fields}</div>` : ''}
      <div class="test-row">
        <button class="px-btn dark test">Test</button>
        <div class="test-out">${p.lastTest ? testHtml(p.lastTest) : ''}</div>
      </div>
    </article>`;
}

function testHtml(r) {
  return `<ul class="steps">${r.steps.map((st) => `
    <li class="${st.ok ? 'ok' : 'bad'}">${st.ok ? '✔' : '✘'} ${esc(st.name)} <span class="muted">${(st.ms / 1000).toFixed(1)} s</span>
      ${st.ok ? `<code>${esc(JSON.stringify(st.answer))}</code>` : `<div class="err">${esc(st.error ?? '')}</div>`}</li>`).join('')}</ul>
    ${r.ok ? '<div class="verdict ok">Works, including pictures.</div>' : '<div class="verdict bad">Not working yet.</div>'}`;
}

function chainLine(s) {
  const names = [s.primary, ...s.fallbacks].map((id) => INFO[id].name);
  $('#chainLine').innerHTML = `Order the game tries: <b>${names.map(esc).join(' → ')}</b>${s.fallbacks.length ? '' : ' (no backup)'}`;
}

function render() {
  const s = status.settings;
  // First choice on top, then backups, then the rest.
  const order = [s.primary, ...s.fallbacks, ...status.providers.map((p) => p.id)];
  const ids = [...new Set(order)];
  $('#providers').innerHTML = ids.map((id) => providerCard(status.providers.find((p) => p.id === id), s)).join('');
  chainLine(s);
  $('#concurrency').value = String(s.concurrency);
  $('#timeoutSec').value = String(s.timeoutSec);
  $('#startupCheck').checked = s.startupCheck;
  $('#enabled').checked = s.enabled !== false;
  $('#offNote').hidden = s.enabled !== false;
  renderStats();
}

function renderStats() {
  const st = status.stats;
  $('#stats').textContent = `This run: ${st.done} answered, ${st.fromCache} from the cache, ${st.fallbacksUsed} used a built-in fallback, ${st.failed} failed. ${st.cached} saved answers on disk.`;
}

async function load() {
  status = await api('/api/ai/status');
  render();
}

async function save(patch, quiet = false) {
  const res = await api('/api/ai/settings', patch);
  if (!res.ok) return toast(res.error, true);
  status.settings = res.settings;
  chainLine(res.settings);
  if (!quiet) toast('Saved');
  return res;
}

const debounce = new Map();
document.addEventListener('input', (e) => {
  const input = e.target;
  const card = input.closest('.prov');
  if (!card || !input.dataset.k || input.dataset.k === 'apiKey') return;
  const id = card.dataset.id;
  clearTimeout(debounce.get(id));
  debounce.set(id, setTimeout(() => save({ [CFG_KEY[id]]: { [input.dataset.k]: input.value } }), 600));
});

document.addEventListener('change', async (e) => {
  const el = e.target;
  const card = el.closest('.prov');
  if (el.name === 'primary') {
    await save({ primary: el.value });
    return load();
  }
  if (el.classList.contains('fb')) {
    const fallbacks = [...document.querySelectorAll('.prov')].filter((c) => $('.fb', c).checked).map((c) => c.dataset.id);
    await save({ fallbacks });
    return load();
  }
  if (card && el.dataset.k === 'apiKey' && el.value.trim()) {
    await save({ [CFG_KEY[card.dataset.id]]: { apiKey: el.value.trim() } });
    return load();
  }
  if (el.id === 'concurrency') return save({ concurrency: Number(el.value) });
  if (el.id === 'timeoutSec') return save({ timeoutSec: Math.min(600, Math.max(20, Number(el.value) || 180)) });
  if (el.id === 'startupCheck') return save({ startupCheck: el.checked });
  if (el.id === 'enabled') {
    $('#offNote').hidden = el.checked;
    return save({ enabled: el.checked });
  }
});

document.addEventListener('click', async (e) => {
  const clear = e.target.closest('[data-clear]');
  if (clear) {
    e.preventDefault();
    const id = clear.closest('.prov').dataset.id;
    await save({ [CFG_KEY[id]]: { clearKey: true } });
    return load();
  }
  const btn = e.target.closest('button.test');
  if (!btn) return;
  const card = btn.closest('.prov');
  const out = $('.test-out', card);
  btn.disabled = true;
  out.innerHTML = '<div class="muted">Testing… (a CLI can take 10 to 30 seconds the first time)</div>';
  try {
    const r = await api('/api/ai/test', { provider: card.dataset.id });
    out.innerHTML = testHtml(r);
  } catch (err) {
    out.innerHTML = `<div class="err">${esc(err.message)}</div>`;
  } finally {
    btn.disabled = false;
  }
});

// ------------------------------------------------------------------------- photo test

let photoUrl = null;

/** Shrinks the photo to at most 768 px as JPEG: plenty for the AI, and much faster to send. */
function shrink(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 768 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('That file is not a picture this browser can open.'));
    img.src = URL.createObjectURL(file);
  });
}

$('#photo').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    photoUrl = await shrink(file);
    $('#photoPreview').src = photoUrl;
    $('#photoPreview').hidden = false;
    $('#photoBtn').disabled = false;
    $('#photoResult').innerHTML = '';
  } catch (err) {
    toast(err.message, true);
  }
});

const swatch = (hex) => `<i class="sw" style="background:${esc(hex)}"></i>`;

$('#photoBtn').addEventListener('click', async () => {
  const btn = $('#photoBtn');
  btn.disabled = true;
  $('#photoResult').innerHTML = '<div class="muted">The AI is looking… (10 to 40 seconds)</div>';
  try {
    const r = await api('/api/ai/photo-test', { image: photoUrl, name: $('#photoName').value.trim() || 'Test player' });
    if (!r.ok) {
      $('#photoResult').innerHTML = `<div class="err">${esc(r.error)}</div>`;
      return;
    }
    const s = r.sheet;
    const who = r.source === 'fallback' ? 'built-in fallback' : INFO[r.source]?.name ?? r.source;
    const g = (label, x) => `<tr><th>${label}</th><td>${swatch(x.color)} ${esc(x.kind)}</td></tr>`;
    $('#photoResult').innerHTML = `
      ${s.usable ? '' : `<div class="verdict bad">Can't be a fighter: ${esc(s.reason)}</div>`}
      <table class="sheet">
        <tr><th>Shows</th><td>${esc(s.subject)}</td></tr>
        <tr><th>Body</th><td>${esc(s.bodyType)} ${swatch(s.skinTone)}</td></tr>
        <tr><th>Hair</th><td>${swatch(s.hair.color)} ${esc(s.hair.style)}</td></tr>
        ${g('Top', s.top)}${g('Bottom', s.bottom)}${g('Shoes', s.shoes)}
        <tr><th>Extras</th><td>${s.accessories.map((a) => `${swatch(a.color)} ${esc(a.kind)}`).join(' · ') || 'none'}</td></tr>
        <tr><th>Signature</th><td><b>${esc(s.signatureFeature)}</b></td></tr>
        <tr><th>Vibe</th><td>“${esc(s.vibe)}”</td></tr>
      </table>
      <div class="muted">Answered by ${esc(who)} in ${(r.ms / 1000).toFixed(1)} s${r.attempts.length > 1 ? ` after ${r.attempts.length} tries` : ''}.</div>`;
  } catch (err) {
    $('#photoResult').innerHTML = `<div class="err">${esc(err.message)}</div>`;
  } finally {
    btn.disabled = false;
    load().catch(() => {});
  }
});

load().catch((e) => e.message !== 'forbidden' && toast(e.message, true));
