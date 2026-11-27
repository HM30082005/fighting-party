import { t as tr } from '/i18n.js';
// Shared helpers for the stage 1 test pages.
export const $ = (sel) => document.querySelector(sel);
export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
export function emit(socket, event, ...args) {
  return new Promise((resolve) => socket.timeout(8000).emit(event, ...args, (err, res) => resolve(err ? { ok: false, error: tr("No answer from the host.") } : res)));
}
// Countdown that corrects for the difference between this device's clock and the server's.
let skew = 0;
export function noteServerTime(serverNow) { skew = serverNow - Date.now(); }
/** The server's clock, as far as this page knows it. */
export const serverTime = () => Date.now() + skew;
export function secondsLeft(deadline) {
  if (!deadline) return null;
  return Math.max(0, Math.ceil((deadline - (Date.now() + skew)) / 1000));
}
export const PHASE_LABEL = { lobby: 'Lobby', create: 'Round 1: Create your fighter', survey: 'Round 2: Roast survey', draft: 'Round 3: Blind draft', tournament: 'Round 4: Tournament', results: 'Results' };
