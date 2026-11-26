/**
 * Plain-English text of what an ability really does, made from its building blocks. Phones show
 * it after the first use (the blind draft only shows the hint).
 */
import { STATUS_TEXT, type Ability, type Condition, type Effect, type StatusName } from '@fp/shared';

const s = (x: unknown) => {
  const v = Number(x);
  return `${Number.isInteger(v) ? v : v.toFixed(1).replace(/\.0$/, '')} s`;
};
const pc = (x: unknown) => `${Math.round(Number(x))}%`;

function cond(c: Condition | undefined): string {
  if (!c) return '';
  switch (c.kind) {
    case 'foeHas': return `if the opponent is ${c.status}, `;
    case 'selfHas': return `if you are ${c.status}, `;
    case 'selfHpBelow': return `if your HP is below ${c.value}%, `;
    case 'foeHpBelow': return `if their HP is below ${c.value}%, `;
    case 'selfAirborne': return 'if you are in the air, ';
    case 'foeAirborne': return 'if they are in the air, ';
    case 'chance': return `${c.value}% of the time, `;
  }
}

export function describeEffect(e: Effect): string {
  const d = e.duration;
  let t: string;
  switch (e.kind) {
    case 'strike': t = `hits in front of you for ${e.damage}`; break;
    case 'projectile': t = `throws ${e.path === 'straight' ? 'a' : e.path === 'arc' ? 'an arcing' : `a ${e.path === 'bounce' ? 'bouncing' : e.path}`} shot for ${e.damage}`; break;
    case 'beam': t = `fires a beam for ${e.dps} a second, for ${s(d)}`; break;
    case 'burst': t = `explodes ${e.at === 'self' ? 'around you' : 'on the opponent'} for ${e.damage}`; break;
    case 'multiHit': t = `hits ${e.hits} times for ${e.damage} each`; break;
    case 'bomb': t = `leaves a bomb ${e.at === 'self' ? 'at your feet' : 'under the opponent'} that blows up after ${s(e.fuse)} for ${e.damage}`; break;
    case 'dot': t = `sets them ${e.status} for ${e.dps} a second for ${s(d)}`; break;
    case 'execute': t = `deals ${e.damage}, +${pc(e.bonus)} if they are below 25% HP`; break;
    case 'percentDamage': t = `takes ${pc(e.pct)} of their current HP`; break;
    case 'counter': t = `parries for ${s(e.window)}: if they hit you, you take nothing and strike back for ${e.damage}`; break;
    case 'recoil': t = `deals ${e.damage} but you take ${pc(e.selfPct)} of it too`; break;
    case 'dash': t = Number(e.distance) >= 0 ? 'dashes forward' : 'dashes back'; break;
    case 'teleport': t = e.to === 'behindOpponent' ? 'teleports behind the opponent' : e.to === 'corner' ? 'teleports to the far corner' : 'teleports somewhere random'; break;
    case 'superJump': t = 'jumps extra high'; break;
    case 'airJump': t = `gives you ${e.count} extra air jump${e.count === 1 ? '' : 's'} for ${s(d)}`; break;
    case 'hover': t = `floats for ${s(d)}`; break;
    case 'groundPound': t = `slams the floor for ${e.damage} around you`; break;
    case 'wallBounce': t = `sends them flying; slamming into the wall hurts ${e.damage}`; break;
    case 'pull': t = 'yanks them toward you'; break;
    case 'push': t = 'shoves them away'; break;
    case 'swap': t = 'swaps places with them'; break;
    case 'intangible': t = `lets attacks pass through you for ${s(d)}`; break;
    case 'speedBurst': t = `makes you ${pc(e.pct)} faster for ${s(d)}`; break;
    case 'shield': t = `gives you a ${e.amount} HP shield for ${s(d)}`; break;
    case 'blockBoost': t = `blocks ${pc(e.pct)} better for ${s(d)}`; break;
    case 'invulnerable': t = `makes you invulnerable for ${s(d)}`; break;
    case 'reflect': t = `reflects projectiles for ${s(d)}`; break;
    case 'dodge': t = `gives a ${pc(e.chance)} chance to dodge for ${s(d)}`; break;
    case 'armor': t = `gives super armour (no flinching) for ${s(d)}`; break;
    case 'thorns': t = `hurts melee attackers by ${pc(e.pct)} of their damage for ${s(d)}`; break;
    case 'heal': t = `heals you ${e.amount}`; break;
    case 'regen': t = `heals you ${e.hps} a second for ${s(d)}`; break;
    case 'lifesteal': t = `heals you ${pc(e.pct)} of the damage you deal for ${s(d)}`; break;
    case 'cleanse': t = e.who === 'self' ? 'wipes your debuffs' : e.who === 'opponent' ? "wipes the opponent's statuses and buffs" : 'wipes every status off both of you'; break;
    case 'revive': t = `brings you back once with ${e.hp} HP after a K.O.`; break;
    case 'damageUp': t = `+${pc(e.pct)} damage for ${s(d)}`; break;
    case 'attackSpeed': t = `attack ${pc(e.pct)} faster for ${s(d)}`; break;
    case 'moveSpeed': t = `move ${pc(e.pct)} faster for ${s(d)}`; break;
    case 'jumpUp': t = `jump ${pc(e.pct)} higher for ${s(d)}`; break;
    case 'grow': t = `grows you ${pc(e.pct)} bigger (stronger, easier to hit) for ${s(d)}`; break;
    case 'shrink': t = `shrinks you ${pc(e.pct)} (faster, weaker) for ${s(d)}`; break;
    case 'cooldownDown': t = `recharges your abilities ${pc(e.pct)} faster for ${s(d)}`; break;
    case 'crit': t = `gives a ${pc(e.chance)} chance of double damage for ${s(d)}`; break;
    case 'nextHitDouble': t = `doubles your next hit (within ${s(d)})`; break;
    case 'rage': t = `up to +${pc(e.pct)} damage the lower your HP, for ${s(d)}`; break;
    case 'stealth': t = `fades you out for ${s(d)}`; break;
    case 'hyped': t = `makes you Hyped (+${pc(e.pct)} at everything) for ${s(d)}`; break;
    case 'knockbackImmune': t = `stops hits pushing you for ${s(d)}`; break;
    case 'slow': t = `slows them ${pc(e.pct)} for ${s(d)}`; break;
    case 'weaken': t = `weakens them ${pc(e.pct)} for ${s(d)}`; break;
    case 'vulnerable': t = `makes them take ${pc(e.pct)} more damage for ${s(d)}`; break;
    case 'heavy': t = `stops them jumping for ${s(d)}`; break;
    case 'silence': t = `silences them (no abilities) for ${s(d)}`; break;
    case 'disarm': t = `disarms them (no punches or kicks) for ${s(d)}`; break;
    case 'root': t = `roots them in place for ${s(d)}`; break;
    case 'cooldownUp': t = `slows their ability recharge ${pc(e.pct)} for ${s(d)}`; break;
    case 'shrinkFoe': t = `shrinks them ${pc(e.pct)} for ${s(d)}`; break;
    case 'mark': t = `marks them: the next hit does +${e.bonus}`; break;
    case 'confuse': t = `swaps their left and right for ${s(d)}`; break;
    case 'drunk': t = `makes them Drunk for ${s(d)}`; break;
    case 'slippery': t = `makes their floor slippery for ${s(d)}`; break;
    case 'sleep': t = `puts them to sleep for up to ${s(d)}`; break;
    case 'fear': t = `scares them away for ${s(d)}`; break;
    case 'taunt': t = `makes them walk toward you for ${s(d)}`; break;
    case 'stinky': t = `makes them Stinky (${e.dps} a second) for ${s(d)}`; break;
    case 'stun': t = `stuns them for ${s(d)}`; break;
    case 'freeze': t = `freezes them for ${s(d)}`; break;
    case 'knockUp': t = `launches them up${Number(e.damage) > 0 ? ` for ${e.damage}` : ''}`; break;
    case 'grab': t = `grabs and throws them for ${e.damage} (beats blocking)`; break;
    case 'trapZone': t = `sets a trap ${e.at === 'self' ? 'at your feet' : 'under them'} that roots for ${s(e.root)}`; break;
    case 'wall': t = `puts up a wall for ${s(d)}`; break;
    case 'timeStop': t = `stops time for them for ${s(d)}`; break;
    case 'gravityFlip': t = `makes them fall upward for ${s(d)}`; break;
    case 'minion': t = `summons a minion (${e.hp} HP, hits for ${e.damage}) for ${s(d)}`; break;
    case 'turret': t = `builds a turret that shoots for ${e.damage} every ${s(e.rate)} for ${s(d)}`; break;
    case 'decoy': t = `leaves a decoy and fades you out for ${s(d)}`; break;
    case 'hazard': t = `leaves a hazard ${e.at === 'self' ? 'around you' : 'under them'} (${e.dps} a second${e.status !== 'none' ? `, ${e.status}` : ''}) for ${s(d)}`; break;
    case 'healZone': t = `makes a healing spot (${e.hps} a second) for ${s(d)}`; break;
    case 'rain': t = `rains ${e.count} things on them for ${e.damage} each`; break;
    case 'cloud': t = `sends a cloud after them${Number(e.dps) > 0 ? ` (${e.dps} a second` : ' ('}${e.status !== 'none' ? `${Number(e.dps) > 0 ? ', ' : ''}${e.status}` : ''}) for ${s(d)}`; break;
    case 'roulette': t = `does one of these at random: ${(e.options ?? []).map(describeEffect).join('; or ')}`; break;
    case 'gamble': t = `50/50: ${e.options?.[0] ? describeEffect(e.options[0]) : '???'}, or it backfires on you`; break;
    case 'hpSwap': t = `swaps HP with them (up to ${e.max} points)`; break;
    case 'copycat': t = "copies the opponent's last ability"; break;
    case 'transform': t = `turns you ${e.form === 'alt' ? 'into your alter ego' : e.form} for ${s(d)}`; break;
    case 'arena': t = ({ lowGravity: 'makes gravity low', lightsOut: 'turns the lights out', shake: 'shakes the arena', tilt: 'tilts the floor', slowmo: 'slows everything down' } as Record<string, string>)[String(e.mode)] + ` for ${s(d)}`; break;
    case 'phone': t = ({ buzz: 'buzzes their phone', hideButton: 'hides one of their buttons', shuffle: 'shuffles their ability buttons', flipDpad: "flips their phone's D-pad", fakeMessage: `flashes "${e.text}" on their phone` } as Record<string, string>)[String(e.trick)] + ` for ${s(d)}`; break;
    case 'applyStatus': t = `makes ${e.on === 'self' ? 'you' : 'them'} ${e.status} (${STATUS_TEXT[e.status as StatusName]}) for ${s(d)}`; break;
    default: t = String(e.kind);
  }
  const delay = e.delay ? ` ${s(e.delay)} later` : '';
  return `${cond(e.if)}${t}${delay}`;
}

export function describeAbility(a: Ability): string {
  const how =
    a.activation === 'passive' ? `Passive: ${triggerText(a)}, it` :
    a.activation === 'charge' ? 'Hold to charge (up to 2 s), then it' :
    a.activation === 'toggle' ? 'Switch on/off; while on it pulses every second (costs 1 HP a second) and' :
    a.activation === 'channel' ? 'Hold it: while held (up to 3 s) it keeps going and' :
    a.activation === 'ultimate' ? 'Once per match: it' : 'It';
  const parts = a.effects.map(describeEffect);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]!;
  const cost = a.cost ? ` Costs ${[a.cost.hp ? `${a.cost.hp} HP` : '', a.cost.status ? `being ${a.cost.status} for ${s(a.cost.duration)}` : ''].filter(Boolean).join(' and ')}.` : '';
  return `${how} ${list}.${cost}`;
}

function triggerText(a: Ability): string {
  const t = a.trigger;
  switch (t?.on) {
    case 'onHit': return 'when you get hit';
    case 'onLandHit': return 'when you land a hit';
    case 'onBlock': return 'when you block';
    case 'onJump': return 'when you jump';
    case 'onLand': return 'when you land';
    case 'belowHp': return `once your HP drops below ${t.value}%`;
    case 'every': return `every ${t.value} s`;
    case 'onFoeAbility': return 'when the opponent uses an ability';
    case 'onStatus': return t.status ? `when you become ${t.status}` : 'when you get a status';
    default: return 'sometimes';
  }
}
