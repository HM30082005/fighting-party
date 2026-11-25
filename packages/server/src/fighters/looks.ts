/**
 * Stage 6: building FighterLooks without the AI's drawing.
 *  - lookFromSheet: the photo's character sheet mapped onto the parts library by keywords.
 *    It is the fallback when the dress-fighter step fails, so a photo always gives a fighter.
 *  - randomLook: a random fighter for players who skip the photo (or when the AI is off).
 *  - compileDress: the AI's answer (parts + drawing commands) turned into a finished look.
 */
import {
  CHEST_SIZE,
  EXTRAS,
  FIGHTER_PALETTE,
  ITEM_SIZE,
  SKIN_IDS,
  gridPixels,
  nearestPaletteId,
  runDrawCommands,
  type FighterLook,
} from '@fp/shared';
import type { CharacterSheet } from '../ai/tasks.ts';
import type { DressAnswer } from '../ai/tasks.ts';

type Extra = FighterLook['extras'][number]['kind'];

const NON_SKIN = FIGHTER_PALETTE.map((_, i) => i).filter((i) => i >= 6);
const HAIR_IDS = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 23, 24, 25, 27, 28];

const pid = (hex: string) => nearestPaletteId(hex, NON_SKIN);
const has = (text: string, ...words: string[]) => words.some((w) => new RegExp(`\\b${w}`, 'i').test(text));

/** First rule whose words appear in the text wins. */
function pick<T extends string>(text: string, rules: [T, string[]][], dflt: T): T {
  for (const [v, words] of rules) if (has(text, ...words)) return v;
  return dflt;
}

/** The sheet mapped onto the parts library (no AI drawing: chest and item stay empty). */
export function lookFromSheet(s: CharacterSheet): FighterLook {
  const all = [s.subject, s.hair.style, s.top.kind, s.bottom.kind, s.shoes.kind, s.signatureFeature, ...s.accessories.map((a) => a.kind)].join(' | ');
  const accText = s.accessories.map((a) => a.kind).join(' | ') + ' | ' + s.signatureFeature;
  const accColor = (...words: string[]) => {
    const a = s.accessories.find((x) => has(x.kind, ...words));
    return a ? pid(a.color) : null;
  };

  const body = s.bodyType === 'broad' ? 'broad' : s.bodyType === 'round' ? 'round' : s.bodyType === 'average' ? 'average' : 'slim';
  const hairStyle = pick(s.hair.style, [
    ['bald', ['bald', 'none', 'shaved head', 'no hair']],
    ['afro', ['afro']],
    ['mohawk', ['mohawk', 'mohican']],
    ['ponytail', ['ponytail', 'pony']],
    ['bun', ['bun', 'top knot', 'topknot']],
    ['bob', ['bob', 'chin']],
    ['long', ['long', 'shoulder', 'braid', 'dread', 'locs']],
    ['curly', ['curl', 'wav', 'fro']],
    ['spiky', ['spik', 'messy', 'tousled', 'quiff']],
    ['buzz', ['buzz', 'crew', 'shaved', 'very short', 'cropped']],
    ['sidepart', ['side', 'parted', 'swept', 'slick']],
  ], 'short');

  const headwear = pick(accText + ' | ' + s.hair.style, [
    ['backwardsCap', ['backwards cap', 'backward cap', 'reversed cap']],
    ['cap', ['cap', 'baseball']],
    ['beanie', ['beanie', 'woolly', 'wooly', 'knit hat', 'toque']],
    ['hood', ['hood up', 'hooded', 'hood ']],
    ['brimHat', ['hat', 'fedora', 'cowboy', 'sun hat', 'bucket']],
    ['headband', ['headband', 'sweatband', 'hairband']],
    ['bandana', ['bandana', 'durag', 'head scarf', 'headscarf']],
    ['crown', ['crown', 'tiara']],
    ['helmet', ['helmet']],
    ['animalEars', ['ears', 'cat ear', 'bunny']],
  ], 'none');
  const headColor = accColor('cap', 'beanie', 'hat', 'hood', 'headband', 'bandana', 'crown', 'tiara', 'helmet', 'ears', 'durag', 'scarf') ?? pid(s.top.color);

  const facial = pick(accText + ' | ' + s.subject, [
    ['longBeard', ['long beard', 'big beard', 'huge beard', 'bushy beard']],
    ['beard', ['beard']],
    ['moustache', ['moustache', 'mustache', 'tache']],
    ['stubble', ['stubble', 'five o', 'scruff']],
  ], 'none');
  const eyewear = pick(accText, [['sunglasses', ['sunglasses', 'shades', 'sunnies']], ['glasses', ['glasses', 'specs', 'spectacles']]], 'none');

  const topStyle = s.top.kind.trim().toLowerCase() === 'none' ? 'none' : pick(s.top.kind, [
    ['hoodie', ['hood', 'hoodie']],
    ['suit', ['suit', 'blazer', 'tux']],
    ['jacket', ['jacket', 'coat', 'parka', 'cardigan', 'fleece', 'puffer', 'gilet']],
    ['dress', ['dress', 'gown', 'robe', 'onesie', 'jumpsuit', 'overall']],
    ['jersey', ['jersey', 'football', 'kit', 'soccer', 'basketball', 'sports top', 'rugby']],
    ['tank', ['tank', 'vest', 'sleeveless', 'singlet', 'crop']],
    ['longsleeve', ['long sleeve', 'long-sleeve', 'sweater', 'jumper', 'sweatshirt', 'shirt', 'blouse', 'turtleneck', 'polo neck']],
    ['tshirt', ['t-shirt', 'tee', 'tshirt', 'polo', 'top']],
    ['none', ['shirtless', 'bare', 'fur', 'none']],
  ], 'tshirt');
  const bottomStyle = pick(s.bottom.kind, [
    ['shorts', ['short', 'trunks']],
    ['skirt', ['skirt', 'kilt']],
    ['jeans', ['jean', 'denim']],
    ['leggings', ['legging', 'tights', 'yoga']],
    ['none', ['none', 'bare', 'fur']],
  ], topStyle === 'dress' ? 'none' : 'trousers');
  const shoeStyle = pick(s.shoes.kind, [
    ['barefoot', ['none', 'bare', 'socks', 'paws', 'not visible']],
    ['boots', ['boot', 'wellies', 'docs']],
    ['sandals', ['sandal', 'flip', 'slide', 'crocs']],
    ['smart', ['smart', 'dress shoe', 'oxford', 'loafer', 'heel', 'brogue', 'leather shoe']],
  ], 'trainers');

  const extraRules: [Extra, string[]][] = [
    ['cape', ['cape', 'cloak']],
    ['scarf', ['scarf']],
    ['chain', ['chain', 'necklace', 'pendant', 'medal', 'lanyard']],
    ['backpack', ['backpack', 'rucksack', 'bag']],
    ['belt', ['belt']],
    ['gloves', ['glove', 'mitten']],
    ['tie', ['tie']],
    ['headphones', ['headphone', 'headset', 'earmuff']],
    ['wristbands', ['watch', 'bracelet', 'wristband']],
    ['tail', ['tail']],
    ['earrings', ['earring', 'piercing']],
    ['mask', ['mask']],
  ];
  const extras: FighterLook['extras'] = [];
  for (const a of s.accessories) {
    for (const [kind, words] of extraRules) {
      if (extras.length < 3 && has(a.kind, ...words) && !extras.some((e) => e.kind === kind)) {
        if (kind === 'scarf' && headwear === 'bandana') continue;
        extras.push({ kind, color: pid(a.color) });
        break;
      }
    }
  }

  const topColor = pid(s.top.color);
  const bottomColor = pid(s.bottom.color);
  const trim = topStyle === 'suit' || topStyle === 'jacket' ? 12 : topColor === 12 ? 6 : 12;
  return {
    v: 1,
    body,
    tall: s.bodyType === 'tall',
    skin: nearestPaletteId(s.skinTone, SKIN_IDS),
    hair: { style: hairStyle, color: nearestPaletteId(s.hair.color, HAIR_IDS) },
    headwear: { style: headwear, color: headColor },
    facialHair: { style: facial, color: nearestPaletteId(s.hair.color, HAIR_IDS) },
    eyewear: { style: eyewear, color: accColor('glasses', 'specs', 'sunglasses', 'shades') ?? (eyewear === 'sunglasses' ? 6 : 15) },
    top: { style: topStyle, color: topColor, trim },
    bottom: { style: bottomStyle, color: bottomColor },
    shoes: { style: shoeStyle, color: pid(s.shoes.color) },
    extras,
    chest: null,
    item: null,
    signature: s.signatureFeature.slice(0, 60),
  };
}

/** A small seeded random generator (mulberry32), so a seed always gives the same fighter. */
export function seeded(seed: string): () => number {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random fighter in roughly the player's colour (for "Surprise me" or when the AI is unavailable). */
export function randomLook(seed: string, playerColor = '#e74c3c'): FighterLook {
  const r = seeded(seed);
  const one = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const shirt = nearestPaletteId(playerColor, NON_SKIN);
  const hairStyle = one(['short', 'spiky', 'curly', 'afro', 'long', 'ponytail', 'bun', 'bob', 'buzz', 'sidepart', 'bald', 'mohawk'] as const);
  const extra = one([...EXTRAS, null, null, null]);
  return {
    v: 1,
    body: one(['slim', 'average', 'broad', 'round'] as const),
    tall: r() < 0.2,
    skin: one(SKIN_IDS),
    hair: { style: hairStyle, color: one([6, 7, 8, 9, 10, 15]) },
    headwear: { style: r() < 0.3 ? one(['cap', 'beanie', 'headband', 'bandana', 'brimHat'] as const) : 'none', color: one([6, 15, 25, 16, 21, 11]) },
    facialHair: { style: r() < 0.2 ? one(['stubble', 'moustache', 'beard'] as const) : 'none', color: 7 },
    eyewear: { style: r() < 0.2 ? one(['glasses', 'sunglasses'] as const) : 'none', color: 6 },
    top: { style: one(['tshirt', 'tshirt', 'hoodie', 'jacket', 'longsleeve', 'tank', 'jersey'] as const), color: shirt, trim: 12 },
    bottom: { style: one(['jeans', 'trousers', 'shorts', 'leggings'] as const), color: one([31, 26, 15, 30, 6, 7]) },
    shoes: { style: one(['trainers', 'trainers', 'boots', 'smart'] as const), color: one([12, 6, 16, 25, 8]) },
    extras: extra ? [{ kind: extra, color: one([10, 16, 6, 25, 21, 27]) }] : [],
    chest: null,
    item: null,
    signature: 'a mystery fighter',
  };
}

/** The AI's parts + drawing commands → a finished look (grids drawn, tiny pieces dropped). */
export function compileDress(a: DressAnswer): FighterLook {
  const chest = a.chestCommands.length ? runDrawCommands(a.chestCommands, CHEST_SIZE, CHEST_SIZE) : null;
  const itemGrid = a.item.anchor !== 'none' && a.item.commands.length ? runDrawCommands(a.item.commands, ITEM_SIZE, ITEM_SIZE) : null;
  const extras = a.extras.filter((e, i) => a.extras.findIndex((x) => x.kind === e.kind) === i).slice(0, 3);
  return {
    v: 1,
    body: a.body,
    tall: a.tall,
    skin: a.skin,
    hair: a.hair,
    headwear: a.headwear,
    facialHair: a.facialHair,
    eyewear: a.eyewear,
    top: a.top,
    bottom: a.bottom,
    shoes: a.shoes,
    extras,
    chest: chest && gridPixels(chest) >= 3 ? chest : null,
    item: itemGrid && gridPixels(itemGrid) >= 8 && a.item.anchor !== 'none' ? { anchor: a.item.anchor, grid: itemGrid } : null,
    signature: a.signature.slice(0, 60),
  };
}
