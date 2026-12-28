// Abilities of cards already in play that trigger when something else happens: another card
// enters, like Impact Tremors, you cast a spell, like Crystal, or a card deals damage to
// opponents, like Curiosity. Several at once wait on the stack, to be put in order.
// Uses functions from app.js, attach.js, count.js, deck.js, enter.js, mana.js, soulbond.js
// and stack.js.

const ENTERS_TRIGGER = /^(?:[^".]*? \u2014 )?whenever ([^,]+?) enters?\b([^,]*), (.+)$/i;
const CAST_TRIGGER = /^(?:[^".]*? \u2014 )?whenever you cast (?:or copy )?([^,]*?\bspells?\b[^,]*), (.+)$/i;
// The parts are what deals it, which kind of damage, who to, and what happens.
const DAMAGE_TRIGGER = /^(?:[^".]*? \u2014 )?whenever ([^,]+?) deals? (combat |noncombat )?damage(?: to ([^,]+))?, (.+)$/i;
const ONCE_EACH_TURN = /\s*\b(?:this ability triggers|do this) only once each turn\.?/i;
const HITS_PLAYERS = /\b(?:each (?:other )?|that |target |an? )(?:opponent|player)\b(?! controls?\b)|\bany (?:other )?target\b|\bany number of (?:other )?targets\b/i;

let opponentCount = 3; // the last answer for "each opponent"

// ---------- Reading triggers ----------

function shownName(card) {
  return card.name.split(' // ')[card.flipped ? 1 : 0] ?? card.name;
}

// Every line in play matching the pattern, as { watcher, line, match, modes }. A card that's
// only been revealed, or is still a spell on the stack, isn't in play yet.
function findTriggers(pattern) {
  return cards.filter((card) => isOnBattlefield(card) && !card.notEntered && currentFace(card)
    && !stack.some((item) => item.spellCard === card)).flatMap((watcher) => {
    const lines = [...linesOf(watcher), ...pairedAbilities(watcher)]
      .map((line) => line.replace(/\([^)]*\)/g, '').trim());
    return lines.flatMap((line, i) => {
      const match = line.match(pattern);
      if (!match) return [];
      const after = lines.slice(i + 1);
      const end = after.findIndex((other) => !other.startsWith('\u2022'));
      return [{ watcher, line, match, modes: after.slice(0, end === -1 ? undefined : end) }];
    });
  });
}

function readTriggerCondition(words) {
  const value = words.match(/^with mana value (\d+)(?: or (less|greater))?$/i);
  if (!value) return readGroupCondition(words); // see count.js
  const limit = Number(value[1]);
  return {
    fits: ({ data }) => {
      if (!value[2]) return data.manaValue === limit;
      return value[2].toLowerCase() === 'less' ? data.manaValue <= limit : data.manaValue >= limit;
    },
  };
}

// Whether a card or spell fits words like "another nontoken Elf you control" or "a
// noncreature spell". It's null if that depends on something the app can't check.
function fitsSubject(target, fullSubject, watcher) {
  const subject = fullSubject.replace(/^.+? or (?=another\b)/i, ''); // "this creature or another"
  if (/\bopponents?\b/i.test(subject)) return false; // the app can't see their cards
  const [, kind, conditionWords] = subject
    .match(/^(.*?)(?:\s+((?:with|of|that|from|using|while|during|named|each|in|under)\b.*))?$/i);
  if (/\b(?:an)?other\b/i.test(kind) && target === watcher) return false;

  const isPlural = /^one or more\b/i.test(kind);
  const kinds = kind.replace(/^one or more\s+/i, '').replace(/\byou control\b|\bspells?\b|\bsources?\b/gi, '')
    .split(/\s+or\s+/).map((words) => words.replace(/^\s*(?:an?|another)\b/i, '').split(/\s+/)
      .filter((word) => word && !/^other$/i.test(word)).map((word) => (isPlural ? singular(word) : word)));
  const results = kinds.map((words) => {
    const known = words.filter((word) => /^(?:non)?token$/i.test(word) || readWord(word));
    if (known.length && !fitsWords(target, known, watcher)) return false;
    return known.length === words.length ? true : null;
  });
  const fits = results.includes(true) || (results.includes(null) ? null : false);
  if (fits === false || !conditionWords) return fits;

  const condition = readTriggerCondition(conditionWords);
  if (!condition) return null;
  return condition.fits(target) ? fits : false;
}

// ---------- Several at once ----------

let together = []; // triggers that have just happened, as { card, text, run }
let lastBatch = 0; // numbers each group of triggers that happened at the same time

// Everything that triggers from the same event is queued before any of it starts.
function queueTrigger(card, text, run) {
  together.push({ card, text, run });
  if (together.length === 1) Promise.resolve().then(() => placeTriggers());
}

// Starts what has just triggered, or puts it on the stack if there's an order to choose.
// spellItem is a spell that was just cast. It always goes on the stack, under its triggers.
// So do triggers from damage, with alwaysWait. Returns whether they're waiting on the stack.
function placeTriggers(spellItem = null, alwaysWait = Boolean(spellItem)) {
  const batch = together;
  together = [];
  if (!batch.length) return false;
  const [first] = batch;
  const hasOrder = batch.some(({ card, text }) => card !== first.card || text !== first.text);
  if (!alwaysWait && !hasOrder && !stack.some(({ run }) => run)) {
    batch.forEach(({ run }) => run());
    return false;
  }
  lastBatch += 1;
  const items = batch.map(({ card, text, run }) => (
    { ...stackItem(card, shownName(card), 'Trigger'), text, batch: lastBatch, run }));
  // The last one is on top, so without any changes they resolve in the order they triggered.
  addWaiting([...(spellItem ? [spellItem] : []), ...items.reverse()], hasOrder);
  return true;
}

function stackItem(card, name, kind) {
  return { name, image: (card.flipped && card.data.backImage) || card.image, kind, player: 0 };
}

// Resolves a spell that's been paid for, after anything that casting it triggered.
function resolveAfterTriggers(card, spell) {
  triggerOnCast(card, spell);
  const run = () => resolveSpell(card, spell); // see effects.js
  if (!placeTriggers({ ...stackItem(card, spell.name, 'Spell'), spellCard: card, run })) run();
}

// ---------- Triggering ----------

// Does what a trigger says. it is the card that words like "it" mean. If the app isn't sure
// that it triggers, the whole ability is only shown as a reminder.
function startTrigger({ watcher, line, modes }, effect, it, isSure) {
  if (!isSure) {
    queueTrigger(watcher, line, () => showReminder(watcher, line));
    return;
  }
  if (turn && /\btriggers only once each turn\b/i.test(line)) {
    watcher.triggeredOn ??= {};
    if (watcher.triggeredOn[line] === turn) return;
    watcher.triggeredOn[line] = turn;
  }
  const text = effect.replace(ONCE_EACH_TURN, '');
  if (!text) return;
  queueTrigger(watcher, [text, ...modes].join(' '),
    () => useTriggerText(watcher, text, modes, shownName(watcher), it)); // see enter.js
}

// Runs when cards enter the battlefield together, however they got there. A card's
// abilities about itself entering are in enter.js.
function triggerOnEnter(entered) {
  // Clones trigger once they've become something.
  const arrived = entered.filter((card) => isOnBattlefield(card) && currentFace(card) && !linesOf(card).some(readClone));
  if (!arrived.length) return;
  for (const trigger of findTriggers(ENTERS_TRIGGER)) {
    const { watcher, match: [, subject, rest, effect] } = trigger;
    const isShared = / or another\b/i.test(subject);
    if (isAboutItself(subject, shownName(watcher)) && !isShared) continue;
    const how = rest.trim();
    const isClear = /^(?:the battlefield)?\s*(?:under your control)?$|^(?:un)?tapped$|^(?:or|and)\b/i.test(how);
    const found = arrived.map((card) => ({ card, fits: fitsSubject(card, subject, watcher) }))
      .filter(({ card, fits }) => fits !== false
        && !(/^tapped$/i.test(how) && !card.tapped) && !(/^untapped$/i.test(how) && card.tapped));
    // "One or more creatures" triggers once for all of them.
    for (const { card, fits } of /^one or more\b/i.test(subject) ? found.slice(0, 1) : found) {
      const text = applyCastConditions(effect, card);
      if (text) startTrigger(trigger, text, card, Boolean(fits) && isClear);
    }
  }
}

function colorCount(spell) {
  if (/^devoid\b/im.test(spell.data.faces[0].text)) return 0;
  return MANA_COLORS.filter((color) => color !== 'C'
    && manaSymbols(spell.manaCost).some((symbol) => symbol.includes(color))).length;
}

// Runs once a spell has been paid for, before it resolves.
function triggerOnCast(card, spell) {
  for (const trigger of findTriggers(CAST_TRIGGER)) {
    const { watcher, match: [, subject, effect] } = trigger;
    if (watcher === card) continue;
    const fits = fitsSubject(spell, subject, watcher);
    if (fits === false) continue;
    let text = applyCastConditions(effect, card);
    // Like Crystal, Inhuman Princess
    const byColors = /,? where X is the number of colors that spell is/i;
    if (byColors.test(text)) {
      const amount = colorCount(spell);
      if (!amount) continue;
      text = text.replace(byColors, '').replace(/\bX\b/g, amount);
    }
    if (text) startTrigger(trigger, text, watcher, Boolean(fits));
  }
}

// ---------- Damage ----------

// Everything that triggers when this card damages opponents: its own abilities, Auras on
// it, and cards about any source.
function damageTriggers(source, isCombat) {
  if (!cards.includes(source) || !isOnBattlefield(source)) return [];
  return findTriggers(DAMAGE_TRIGGER).flatMap((trigger) => {
    const { watcher, match: [, subject, kind = '', target] } = trigger;
    if (/^combat/i.test(kind) && !isCombat) return [];
    if (/^noncombat/i.test(kind) && isCombat) return [];
    if (target && (!/\b(?:opponent|player)s?\b/i.test(target) || /\bcontrols?\b/i.test(target))) return [];
    let fits;
    if (/^(?:enchanted|equipped) \w+$/i.test(subject)) fits = watcher.attachedTo === source;
    else if (isAboutItself(subject, shownName(watcher))) fits = watcher === source;
    else fits = fitsSubject(source, subject, watcher);
    return fits === false ? [] : [{ ...trigger, isSure: Boolean(fits) }];
  });
}

// Finds damage to players in an effect, as { source, amount, isAll }, or null. amount is
// null if the app can't tell.
function readDamage(text, card, it) {
  const match = text.replace(/"[^"]*"/g, '').match(/^(.*?)\bdeals? ([^.]*?)\bdamage\b([^.]*)/i);
  if (!match || !HITS_PLAYERS.test(match[3])) return null;
  const who = match[1].trim().toLowerCase();
  const shortName = shownName(card).split(',')[0].toLowerCase();
  let source = null;
  if (/\b(?:it|that (?:creature|permanent|token))$/.test(who)) source = it;
  else if (/\bthis \w+$/.test(who) || who.endsWith(shortName)) source = card;
  if (!source) return null;
  const amount = match[2].trim();
  return {
    source,
    amount: /^\d+$/.test(amount) ? Number(amount) : null,
    isAll: /\beach (?:other )?(?:opponent|player)\b/i.test(match[3]),
  };
}

function hasDamageTriggers(card, text) {
  const damage = readDamage(text, card, card);
  return Boolean(damage) && damageTriggers(damage.source, false).length > 0;
}

// For an effect that deals damage. Does nothing unless something triggers from it.
function offerDamage(card, text, it = card) {
  const damage = readDamage(text, card, it);
  if (damage) askAboutDamage(damage.source, damage.amount, false, damage.isAll);
}

// "Damage to an opponent" triggers for each one. Otherwise it's once for all the damage.
function isForEachOpponent({ match }) {
  return /^an? /i.test(match[3] ?? '');
}

// The app can't see the other players, so it asks how many were hit, which is how many
// triggers go on the stack.
function askAboutDamage(source, amount, isCombat, isAll) {
  const triggers = damageTriggers(source, isCombat);
  if (!triggers.length) return;
  const names = [...new Set(triggers.filter(isForEachOpponent).map(({ watcher }) => shownName(watcher)))];
  const question = names.length
    ? `${source.name} dealt damage: how many ${names.join(' and ')} triggers go on the stack?${names.length > 1 ? ' (Of each.)' : ''} One for each opponent hit.`
    : `${source.name}: how many opponents were dealt damage?`;
  whenFree(source, () => showPrompt(source, question, [{
    label: 'Continue',
    run: (hit) => {
      if (!hit) return;
      if (isAll) opponentCount = hit;
      damageTriggers(source, isCombat).forEach((trigger) => useDamageTrigger(trigger, source, amount, hit));
      placeTriggers(null, true);
    },
  }], isAll ? opponentCount : 1));
}

function useDamageTrigger(trigger, source, amount, hit) {
  const effect = trigger.match[4];
  const times = isForEachOpponent(trigger) ? hit : 1;
  const dealt = amount === null || times > 1 ? amount : amount * hit;
  const text = dealt === null ? effect : effect.replace(/\bthat (?:many|much)\b/gi, dealt);
  for (let i = 0; i < times; i++) startTrigger(trigger, text, source, trigger.isSure);
}

// For the T menu, as the app doesn't follow combat.
function damageButtons(card) {
  if (!damageTriggers(card, true).length) return [];
  return [createButton('It dealt combat damage', () => {
    closeTokenMenu();
    cancelUntaps = false;
    askAboutDamage(card, null, true, false);
  })];
}
