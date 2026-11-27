// Original music and sound effects synthesized locally through Web Audio.
const THEMES = {
  lobby: {
    bpm: 108,
    bass: [45, 45, 41, 41, 48, 48, 43, 43],
    lead: [69, 72, 76, 74, 72, 69, 67, null, 65, 69, 72, 74, 76, null, 72, null,
      67, 72, 76, 79, 77, 76, 72, null, 71, 74, 77, 74, 71, 67, 69, null],
  },
  fight: {
    bpm: 144,
    bass: [40, 40, 43, 43, 38, 38, 45, 45],
    lead: [64, null, 67, 64, 71, null, 67, 69, 67, 74, 72, null, 71, 67, 69, null,
      62, null, 65, 69, 72, 69, 65, null, 69, 72, 76, null, 74, 72, 71, null],
  },
  results: {
    bpm: 116,
    bass: [48, 48, 43, 43, 45, 45, 41, 43],
    lead: [72, 76, 79, null, 81, 79, 76, null, 74, 79, 83, null, 81, 79, 74, null,
      76, 72, 69, null, 72, 76, 79, null, 77, 72, 69, null, 71, 74, 79, null],
  },
};

const PREF = 'fp-stage-audio';
const hz = (note) => 440 * 2 ** ((note - 69) / 12);
const floor = 0.0001;

export function createStageAudio() {
  const settings = { music: true, effects: true };
  try {
    const saved = JSON.parse(localStorage.getItem(PREF) || '{}');
    for (const key of Object.keys(settings)) {
      if (typeof saved?.[key] === 'boolean') settings[key] = saved[key];
    }
  } catch { /* use defaults */ }

  let ctx;
  let music;
  let effects;
  let noise;
  let theme = 'lobby';
  let next = 0;
  let beat = 0;
  let scheduler = null;
  let recentImpact = -Infinity;

  function voice(bus, at, length, level, source, output = source) {
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(floor, at);
    envelope.gain.exponentialRampToValueAtTime(level, at + Math.min(0.012, length * 0.2));
    envelope.gain.exponentialRampToValueAtTime(floor, at + length);
    output.connect(envelope).connect(bus);
    source.start(at);
    source.stop(at + length + 0.015);
  }

  function tone(bus, at, length, from, level, type = 'triangle', to = from) {
    const source = ctx.createOscillator();
    source.type = type;
    source.frequency.setValueAtTime(from, at);
    if (to !== from) source.frequency.exponentialRampToValueAtTime(to, at + length * 0.8);
    voice(bus, at, length, level, source);
  }

  function hiss(at, length, level, frequency) {
    const source = ctx.createBufferSource();
    source.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    source.connect(filter);
    voice(effects, at, length, level, source, filter);
  }

  function scheduleMusic() {
    if (!ctx || ctx.state !== 'running' || !settings.music || !theme) return;
    const track = THEMES[theme];
    const step = 30 / track.bpm;
    if (next < ctx.currentTime) next = ctx.currentTime + 0.02;
    while (next < ctx.currentTime + 0.2) {
      const bass = track.bass[Math.floor(beat / 4) % track.bass.length];
      const note = track.lead[beat % track.lead.length];
      if (note !== null) tone(music, next, step * 0.78, hz(note), 0.11, 'triangle');
      if (beat % 2 === 0) tone(music, next, step * 1.45, hz(bass - 12), 0.29);
      if (beat % 4 === 2) {
        tone(music, next, step * 0.55, hz(bass + 7), 0.065, 'square');
        tone(music, next, 0.08, 115, 0.18, 'sine', 48);
      }
      if (theme === 'fight' && beat % 4 === 0) tone(music, next, 0.12, 99, 0.26, 'sine', 42);
      beat++;
      next += step;
    }
  }

  function syncMusic(restart = false) {
    if (!ctx) return;
    const at = ctx.currentTime;
    music.gain.setTargetAtTime(settings.music && theme ? 0.16 : 0, at, 0.028);
    if (restart) { beat = 0; next = at + 0.21; }
    if (settings.music && theme && scheduler === null) scheduler = setInterval(scheduleMusic, 80);
    if ((!settings.music || !theme) && scheduler !== null) {
      clearInterval(scheduler);
      scheduler = null;
    }
    scheduleMusic();
  }

  async function activate() {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio || (!settings.music && !settings.effects)) return false;
    try {
      if (!ctx) {
        ctx = new Audio();
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -18;
        limiter.ratio.value = 5;
        limiter.connect(ctx.destination);
        music = ctx.createGain();
        music.gain.value = 0;
        music.connect(limiter);
        effects = ctx.createGain();
        effects.gain.value = 0.34;
        effects.connect(limiter);
        noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.25), ctx.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      await ctx.resume();
      syncMusic();
      return ctx.state === 'running';
    } catch {
      return false;
    }
  }

  function cue(kind) {
    if (!settings.effects || ctx?.state !== 'running') return;
    const at = ctx.currentTime;
    if (kind === 'start') {
      tone(effects, at, 0.2, hz(69), 0.17, 'square');
      tone(effects, at + 0.08, 0.25, hz(76), 0.16);
    } else if (kind === 'end') {
      [64, 67, 72].forEach((note, i) => tone(effects, at + i * 0.09, 0.21, hz(note), 0.16));
    } else if (kind === 'count') {
      tone(effects, at, 0.095, hz(60), 0.17, 'square');
    }
  }

  function impact(fx) {
    if (!settings.effects || ctx?.state !== 'running') return;
    const at = ctx.currentTime;
    if (at - recentImpact < 0.035) return;
    recentImpact = at;
    if (fx.kind === 'block' || fx.kind === 'immune') {
      hiss(at, 0.07, 0.14, 1700);
      tone(effects, at, 0.12, 620, 0.25, 'triangle', 240);
    } else if (fx.kind === 'heal') {
      tone(effects, at, 0.13, hz(76), 0.16, 'sine', hz(84));
    } else if (fx.kind === 'dodge' || fx.kind === 'shatter') {
      hiss(at, 0.1, 0.34, 2250);
      tone(effects, at, 0.11, 825, 0.12, 'triangle', 425);
    } else {
      const heavy = fx.kind === 'boom' || fx.kind === 'trip' || fx.damage >= 8;
      hiss(at, heavy ? 0.14 : 0.075, heavy ? 0.48 : 0.25, heavy ? 720 : 1350);
      tone(effects, at, heavy ? 0.17 : 0.09, heavy ? 130 : 200, heavy ? 0.55 : 0.28, 'sine', 47);
    }
  }

  return {
    settings,
    activate,
    cue,
    impact,
    setTheme(nextTheme) {
      if (theme === nextTheme) return;
      theme = nextTheme;
      syncMusic(true);
    },
    async toggle(key) {
      settings[key] = !settings[key];
      try { localStorage.setItem(PREF, JSON.stringify(settings)); } catch { /* private mode */ }
      syncMusic();
      if (settings[key]) await activate();
    },
  };
}
