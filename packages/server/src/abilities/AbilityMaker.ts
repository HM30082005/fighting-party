/**
 * Stage 9: survey stories → a fighter's 5 abilities, their icons and (after the draft) effect art.
 *
 *   roll roles ──make-abilities──▶ 5 abilities ──parse + kit rules──▶ balanceToRole ──▶ draft cards
 *   draft cards ──draw-icons──▶ 24x24 icons            picked 3 ──draw-effects──▶ 16x16 + 32x32 sprites
 *
 * Every call goes through AIService (Claude Code on the host by default). Nothing here falls back
 * by itself: the room deals a library kit when makeKit throws, and plays with generic visuals
 * when the art calls fail.
 */
import { ICON_SIZE, IMPACT_SIZE, THING_SIZE, runDrawCommands, type Ability, type SpiceLevel, type RoomLanguage } from '@fp/shared';
import type { AIService } from '../ai/AIService.ts';
import { drawEffectsTask, drawIconsTask, makeAbilitiesTask, parseKit, type MakeAbilitiesInput } from '../ai/abilityTasks.ts';
import { cardFor, type DraftEntry } from './library.ts';
import { balanceToRole, rollKitRoles } from './power.ts';

export interface KitRequest {
  name: string;
  about: string;
  signature: string;
  spice: SpiceLevel;
  language?: RoomLanguage;
  stories: MakeAbilitiesInput['stories'];
  random: () => number;
}

export interface EffectSprites {
  thing: string[] | null;
  impact: string[] | null;
}

export interface AbilityAI {
  /** 5 balanced abilities from the stories. Throws when no AI could make a valid kit. */
  makeKit(req: KitRequest): Promise<DraftEntry[]>;
  /** A 24x24 icon per ability (palette grid rows). Throws on failure. */
  drawIcons(abilities: Ability[]): Promise<string[][]>;
  /** Effect sprites per ability. Throws on failure. */
  drawEffects(abilities: Ability[]): Promise<EffectSprites[]>;
}

/** Balances parsed AI abilities into their rolled roles and makes the draft cards. */
export function kitFromAbilities(abilities: Ability[], roles: string[], language?: RoomLanguage): DraftEntry[] {
  return abilities.map((a, i) => {
    const role = (roles[i] ?? 'normal') as DraftEntry['role'];
    const bal = balanceToRole(a, role);
    return { card: cardFor(bal.ability, i, language), ability: bal.ability, role, score: bal.score };
  });
}

export function createAbilityAI(ai: AIService, log: (m: string) => void = () => {}): AbilityAI {
  const secs = (t0: number) => ((Date.now() - t0) / 1000).toFixed(1);
  return {
    async makeKit(req) {
      const t0 = Date.now();
      const roles = rollKitRoles(req.random);
      const res = await ai.run(makeAbilitiesTask({ name: req.name, about: req.about, signature: req.signature, spice: req.spice, language: req.language, stories: req.stories, roles }));
      const { abilities } = parseKit(res.value);
      if (abilities.some((a) => !a)) throw new Error('the kit had an unusable ability');
      const kit = kitFromAbilities(abilities as Ability[], roles, req.language);
      log(`Abilities for ${req.name} made by ${res.source} in ${secs(t0)} s (roles ${roles.join(', ')}): ${kit.map((k) => `${k.ability.name} ${Math.round(k.score)}`).join(', ')}`);
      return kit;
    },
    async drawIcons(abilities) {
      const t0 = Date.now();
      const res = await ai.run(drawIconsTask(abilities));
      log(`Icons for ${abilities.length} abilities drawn by ${res.source} in ${secs(t0)} s`);
      return res.value.icons.map((ic) => runDrawCommands(ic.commands, ICON_SIZE, ICON_SIZE));
    },
    async drawEffects(abilities) {
      const t0 = Date.now();
      const res = await ai.run(drawEffectsTask(abilities));
      log(`Effect art for ${abilities.map((a) => a.name).join(', ')} drawn by ${res.source} in ${secs(t0)} s`);
      return res.value.effects.map((e) => ({ thing: runDrawCommands(e.thing, THING_SIZE, THING_SIZE), impact: runDrawCommands(e.impact, IMPACT_SIZE, IMPACT_SIZE) }));
    },
  };
}
