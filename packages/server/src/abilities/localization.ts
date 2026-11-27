import {
  EFFECT_SPECS, RUSSIAN_ACTIVATIONS, RUSSIAN_EFFECTS, RUSSIAN_STATUSES, RUSSIAN_TRIGGERS,
  type Ability, type Condition, type Effect, type StatusName,
} from '@fp/shared';

const numberFormat = new Intl.NumberFormat('ru', { maximumFractionDigits: 2 });
const number = (value: number) => numberFormat.format(value);
const PARAMS: Record<string, string> = {
  damage: 'урон', reach: 'дальность', speed: 'скорость', path: 'траектория', size: 'размер',
  dps: 'урон в секунду', duration: 'длительность', radius: 'радиус', at: 'место', hits: 'попаданий',
  fuse: 'до взрыва', status: 'статус', bonus: 'бонус', pct: 'изменение', window: 'окно',
  selfPct: 'отдача', distance: 'расстояние', to: 'куда', power: 'сила', count: 'количество',
  strength: 'сила', amount: 'объём', chance: 'шанс', hps: 'лечение в секунду', who: 'цель',
  hp: 'здоровье', height: 'высота', throw: 'бросок', width: 'ширина', root: 'обездвиживание',
  rate: 'интервал', max: 'предел', form: 'форма', mode: 'режим', trick: 'подстава', text: 'сообщение', on: 'цель',
};
const VALUES: Record<string, string> = {
  straight: 'по прямой', arc: 'по дуге', homing: 'самонаведение', bounce: 'отскок', boomerang: 'бумеранг',
  self: 'вы', opponent: 'соперник', behindOpponent: 'за соперником', random: 'случайно',
  corner: 'в угол', both: 'оба бойца', giant: 'гигант', tiny: 'малыш', alt: 'альтер эго',
  lowGravity: 'низкая гравитация', lightsOut: 'темнота', shake: 'тряска', tilt: 'наклон', slowmo: 'замедление',
  buzz: 'вибрация', hideButton: 'скрыть кнопку', shuffle: 'перемешать способности',
  flipDpad: 'перевернуть управление', fakeMessage: 'липовое сообщение',
};
const UNITS = { s: ' с', '%': '%', px: ' пикс.', hp: ' ОЗ', 'hp/s': ' ОЗ/с', '': '' };
const status = (value: unknown) => RUSSIAN_STATUSES[value as StatusName]?.[0] ?? String(value);

function condition(c: Condition): string {
  switch (c.kind) {
    case 'foeHas': return `если у соперника статус «${status(c.status)}»`;
    case 'selfHas': return `если у вас статус «${status(c.status)}»`;
    case 'selfHpBelow': return `если у вас меньше ${c.value}% ОЗ`;
    case 'foeHpBelow': return `если у соперника меньше ${c.value}% ОЗ`;
    case 'selfAirborne': return 'если вы в воздухе';
    case 'foeAirborne': return 'если соперник в воздухе';
    case 'chance': return `шанс ${c.value}%`;
  }
}

function describeRussianEffect(effect: Effect): string {
  const [name, explanation] = RUSSIAN_EFFECTS[effect.kind];
  const parameters = Object.entries(EFFECT_SPECS[effect.kind].params).flatMap(([key, spec]) => {
    const value = effect[key];
    if (value === undefined || value === 'none' || (key === 'text' && effect.trick !== 'fakeMessage')) return [];
    const display = spec.type === 'num' && typeof value === 'number'
      ? number(value) + UNITS[spec.unit ?? '']
      : spec.type === 'text'
        ? `«${value}»`
        : VALUES[String(value)] ?? status(value);
    return [`${PARAMS[key]}: ${display}`];
  });
  if (effect.delay) parameters.push(`задержка: ${number(effect.delay)} с`);
  if (effect.if) parameters.push(condition(effect.if));
  const detail = parameters.length ? ` (${parameters.join(', ')})` : '';
  const options = effect.options?.length ? ` Варианты: ${effect.options.map(describeRussianEffect).join(' / ')}` : '';
  return `${name}${detail}. ${explanation}${options}`;
}

export function describeRussianAbility(ability: Ability): string {
  const [activation, instructions] = RUSSIAN_ACTIVATIONS[ability.activation];
  const trigger = ability.trigger;
  let when = '';
  if (trigger) {
    when = trigger.on === 'belowHp' ? `один раз при ОЗ ниже ${trigger.value}%`
      : trigger.on === 'every' ? `каждые ${trigger.value} с`
      : trigger.on === 'onStatus' && trigger.status ? `при получении статуса «${status(trigger.status)}»`
      : RUSSIAN_TRIGGERS[trigger.on];
  }
  const cost = [
    ability.cost?.hp ? `${number(ability.cost.hp)} ОЗ` : '',
    ability.cost?.status ? `статус «${status(ability.cost.status)}» на ${number(ability.cost.duration ?? 0)} с` : '',
  ].filter(Boolean);
  return [
    `${activation}. ${instructions}`,
    when && `Условие: ${when}.`,
    ...ability.effects.map(describeRussianEffect),
    cost.length && `Цена: ${cost.join(', ')}.`,
  ].filter(Boolean).join(' ');
}

const RUSSIAN_LIBRARY: Record<string, [string, string, string?]> = {
  'Spilled Drink': ['Компот мимо стакана', 'Кто ближе, тот и мокрый.'],
  'Karaoke Mic': ['Караоке на всю улицу', 'Сделайте погромче.'],
  'Cold Shower': ['Бодрящий душ', 'Сразу все проснутся.'],
  'Rage Quit': ['Ливнул с катки', 'Геймпад отправляется в полёт.'],
  'Second Wind': ['Второе дыхание', 'Рано списывать со счетов.'],
  'Late Again': ['Я уже выхожу', 'Где-то рядом. Минут через сорок.', 'Опаздывает на сорок минут, даже если встреча у него дома.'],
  'Group Chat Spam': ['Чат на беззвучном', 'Вам 99 новых сообщений.'],
  Hangover: ['Утро после', 'Только не включайте свет.'],
  'Wrong Way': ['Свернул не туда', 'Точно налево. Или направо?'],
  'Power Nap': ['Ещё пять минуточек', 'Будильник уже звонил.'],
  'Hands Off': ['Руки убрал', 'Держит крепко.'],
  'Mic Drop': ['Микрофон на пол', 'Занавес.'],
  'Brain Freeze': ['Мороженое в висок', 'Съел слишком быстро.'],
  'Ice Breaker': ['Ледокол', 'На морозе особенно больно.'],
  'Stink Bomb': ['Душок из подъезда', 'Все сразу выходят.'],
  'Lighter Trick': ['Зажигательный номер', 'Дома не повторять.'],
  'Hype Man': ['Зал, руки вверх!', 'Ну-ка, все вместе!'],
  Bouncer: ['Фейсконтроль', 'В списке вас нет.'],
  'Bubble Wrap': ['Пупырка', 'Хлоп, хлоп, хлоп.'],
  'Mirror Selfie': ['Селфи в лифте', 'Хороший ракурс.'],
  'Drama Queen': ['Драма на весь чат', 'На меня смотрим.'],
  Ghosted: ['Прочитано', 'Ответа не будет.'],
  'Last Orders': ['Закрываемся', 'Последний заказ уже был.'],
  'Sore Loser': ['Это была разминка', 'Давайте до трёх побед.'],
  'Mystery Shot': ['Что налили?', 'Состав в секрете.'],
  'Double or Nothing': ['Пан или пропал', 'Сегодня везёт?'],
  'Charged Rant': ['Голосовое на семь минут', 'Сейчас всё объяснит.'],
  'Vibe Check': ['Вайб не прошёл', 'Атмосфера подозрительная.'],
  'Spilled Ice': ['Каток без коньков', 'Смотрите под ноги.'],
  'Trust Fall': ['Падай, ловлю', 'Обещали поймать.'],
  Wingman: ['Позвал кореша', 'Подмога уже здесь.'],
  'Takeaway Rain': ['Доставка с неба', 'Ваш заказ летит.'],
  'Lights Out': ['Вырубили свет', 'Кто трогал выключатель?'],
  'Moon Walk': ['Лунная походка', 'Скользит красиво.'],
  'Hot Take': ['Горячий тейк', 'Чат сейчас взорвётся.'],
  'Gym Bro': ['Сегодня день ног', 'Режим качалки.'],
  'Petty Revenge': ['Я запомнил', 'Ничего не забылось.'],
  'Copy Homework': ['Дай списать', 'Я чуть-чуть поменяю.'],
  'Giant Mode': ['Большой человек', 'Дайте пройти.'],
  'Freeze Frame': ['Стоп-кадр', 'Так и стойте.'],
  'Wall of Text': ['Простыня в чате', 'Много букв.'],
  'Fake Notification': ['Пуш из ниоткуда', 'Гляньте в телефон.'],
};

const ENGLISH_MESSAGES: Record<string, string> = {
  'Low battery': 'Батарея разряжена',
  'Your mum is calling': 'Входящий звонок: мама',
};

export function localizeLibraryAbility(ability: Ability): Ability {
  const words = RUSSIAN_LIBRARY[ability.name];
  if (!words) return ability;
  const [name, vague, story] = words;
  return {
    ...ability, name, story, hint: { ...ability.hint, vague },
    effects: ability.effects.map((effect) => effect.kind === 'phone' && typeof effect.text === 'string'
      ? { ...effect, text: ENGLISH_MESSAGES[effect.text] ?? effect.text }
      : effect),
  };
}
