// Abilities of cards already in play that trigger when something else happens: another card
// enters, like Impact Tremors, you cast a spell, like Crystal, or a card deals damage to
// opponents, like Curiosity. Several at once wait on the stack, to be put in order.
// Uses functions from app.js, attach.js, count.js, deck.js, enter.js, mana.js, soulbond.js
// and stack.js.

const ENTERS_TRIGGER = /^(?:[^".]*? \u2014 )?when(?:ever|(?= (?:an?|another|one or more)\b)) ([^,]+?) enters?\b([^,]*), (.+)$/i;
// Also "When this creature enters and whenever you cast", and "Whenever you play a land or cast".
const CAST_TRIGGER = /^(?:[^".]*? \u2014 )?(?:(?:when|at) [^,"]*? and )?whenever (?:you|a player) (?:casts? (?:or copy )?|play (?:an? [^,]*?\bland\b[^,]*? or cast )?)([^,]*?\b(?:spells?|card)\b[^,]*), (.+)$/i;
const PLAY_TRIGGER = /^(?:[^".]*? \u2014 )?(?:(?:when|at) [^,"]*? and )?when(?:ever)? you play ((?:an?|another) [^,]+?)(?: or cast [^,]*)?, (.+)$/i;
// The parts are what deals it, which kind of damage, who to, and what happens.
const DAMAGE_TRIGGER = /^(?:[^".]*? \u2014 )?when(?:ever)? ([^,]+?) deals? (combat |noncombat )?(?:exactly \d+ |\d+ or more )?damage(?: to ([^,]+))?, (.+)$/i;
// An ability given to another card, like Snake Umbra's. The parts are who gets it, and what.
const GIVEN_TRIGGER = /([^".]*) (?:has|have)\b[^"]*"(whenever [^"]+)"/gi;
const ONCE_EACH_TURN = /\s*\b(?:this ability triggers|do this) only once each turn\.?/i;
const HITS_PLAYERS = /\b(?:each (?:other )?|that |target |an? )(?:opponent|player)\b(?! controls?\b)|\bany (?:other )?target\b|\bany number of (?:other )?targets\b/i;

let opponentCount = 3; // the last answer for "each opponent"

// ---------- Reading triggers ----------

// Commas in a list, like "a Cat, Dog, or Hero spell", would look like the end of what
// triggers it, so they become "or". With "noncreature, nonland", both words must fit.
function joinLists(line) {
  return line.replace(/^((?:[^".]*? \u2014 )?when(?:ever)? [^,"]*?\bnon[\w-]+), (?=non)/i, '$1 ')
    .replace(/^((?:[^".]*? \u2014 )?when(?:ever)? [^,"]*?)((?:[\w'-]+, )+)(?:and\/)?or /i,
      (whole, before, list) => before + list.replace(/, /g, ' or '));
}

function shownName(card) {
  return card.name.split(' // ')[card.flipped ? 1 : 0] ?? card.name;
}

// Which cards get an ability from this one, for words like "Enchanted creature gets +1/+1 and"
// or "Artifact creatures you control". isSure is false if it depends on something else.
function findReceivers(source, words, inPlay) {
  const host = source.attachedTo;
  const isColor = words.match(/^as long as enchanted creature is (\w+), it\b/i); // Helm of the Ghastlord
  if (isColor) return { receivers: host && fitsWords(host, [isColor[1]], source) ? [host] : [], isSure: true };
  if (/^(?:enchanted|equipped) \w+\b/i.test(words)) return { receivers: host ? [host] : [], isSure: true };

  const rest = words.replace(/^(?:as long as|if) .*, (?=[^,]+$)/i, '');
  const isSure = rest === words;
  if (isAboutItself(rest.trim(), shownName(source))) return { receivers: [source], isSure };
  // "each artifact and enchantment you control is a 4/4 creature and" is about what's before "is".
  const subject = rest.replace(/^during your turn, /i, '').replace(/^(?:each|all) /i, '')
    .replace(/ (?:is|are|gets?|loses?)\b.*$/i, '').replace(/,\s*(?:and )?| and /g, ' or ');
  return { receivers: inPlay.filter((card) => fitsSubject(card, `one or more ${subject}`, source)), isSure };
}

// Abilities in quotes that cards in play give to others, as { watcher, from, line, isSure }.
function givenTriggers(inPlay) {
  return inPlay.flatMap((from) => linesOf(from)
    // Soulbond is in soulbond.js, and a copy only has these once it's become something.
    .filter((line) => !/\bis paired with\b|\bcopy of\b/i.test(line))
    .flatMap((line) => [...line.replace(/\([^)]*\)/g, '').matchAll(GIVEN_TRIGGER)])
    .flatMap(([, words, ability]) => {
      const { receivers, isSure } = findReceivers(from, words.trim(), inPlay);
      return receivers.map((watcher) => ({ watcher, from, line: ability.replace(/,$/, '.'), isSure }));
    }));
}

// Every line in play matching the pattern, as { watcher, from, line, match, modes, isUnsure }.
// from is the card that gave watcher the ability, or watcher itself. A card that's only been
// revealed, or is still a spell on the stack, isn't in play yet. Instants and sorceries never are.
function findTriggers(pattern) {
  const inPlay = cards.filter((card) => isOnBattlefield(card) && !card.notEntered && currentFace(card)
    && !isInstantOrSorcery(currentFace(card)) && !stack.some((item) => item.spellCard === card));
  const given = givenTriggers(inPlay).flatMap(({ watcher, from, line, isSure }) => {
    const match = joinLists(line).match(pattern);
    return match ? [{ watcher, from, line, match, modes: [], isUnsure: !isSure }] : [];
  });
  // Eminence also works from the command zone.
  const eminent = cards.filter((card) => card.pile === 'command' && currentFace(card));
  const found = [...given, ...[...inPlay, ...eminent].flatMap((watcher) => {
    const lines = [...linesOf(watcher), ...pairedAbilities(watcher)]
      .map((line) => line.replace(/\([^)]*\)/g, '').trim()
        // A comma in the card's own name would look like the end of what triggers it.
        .replaceAll(shownName(watcher), shownName(watcher).split(',')[0]));
    return lines.flatMap((line, i) => {
      const match = joinLists(line).match(pattern);
      if (!match || (watcher.pile === 'command' && !/\bin the command zone or on the battlefield\b/i.test(line))) return [];
      const after = lines.slice(i + 1);
      const end = after.findIndex((other) => !other.startsWith('\u2022'));
      return [{ watcher, from: watcher, line, match, modes: after.slice(0, end === -1 ? undefined : end) }];
    });
  })];
  return found.filter(({ from }) => !isQuiet(from));
}

// Names of cards whose triggers are turned off, from the T menu. It lasts all game, for every
// card with that name, so ones that trigger as they enter stay off too.
let quietNames = new Set();

function isQuiet(card) {
  return quietNames.has(card.name);
}

function setQuiet(card, isOff) {
  if (isOff) quietNames.add(card.name);
  else quietNames.delete(card.name);
  cards.filter(({ name }) => name === card.name).forEach((other) => showSide(other, 'playmat')); // its label
  announce(isOff ? `${card.name}: triggers off, so they're done by hand` : `${card.name}: triggers back on`, 4000);
}

function readTriggerCondition(words) {
  const color = words.match(/^that's (white|blue|black|red|green|colorless|multicolored)$/i);
  if (color) return { fits: (target) => fitsWords(target, [color[1]], target) };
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
  const subject = fullSubject.replace(/^.+? or (?=another\b)/i, '') // "this creature or another"
    .replace(/\band\/or\b/gi, 'or');
  if (/\bopponents?\b/i.test(subject)) return false; // the app can't see their cards
  const [, kind, conditionWords] = subject
    .match(/^(.*?)(?:\s+((?:with|without|of|that|from|using|while|during|named|each|in|under)\b.*))?$/i);
  if (/\b(?:an)?other\b/i.test(kind) && target === watcher) return false;

  const isPlural = /^one or more\b/i.test(kind);
  const kinds = kind.replace(/^one or more\s+/i, '').replace(/\byou control\b|\b(?:spell|source|card)s?\b/gi, '')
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

// Triggers that have just happened, as { card, text, run, again }. card is shown, and is one of
// worldEffects if it's another player's. Those have no run, as the players do what they say.
let together = [];
let lastBatch = 0; // numbers each group of triggers that happened at the same time

// Everything that triggers from the same event is queued before any of it starts.
function queueTrigger(card, text, run, again = null) {
  if (isRepeating) return; // see loop.js
  if (!card.foreign) noteLoopStep(card, 'Trigger', text);
  together.push({ card, text, run, again });
  if (together.length === 1) Promise.resolve().then(() => placeTriggers());
}

// Starts what has just triggered, or puts it on the stack if there's an order to choose.
// spellItem is a spell that was just cast. It goes on the stack, under its triggers, and on top
// of anything already there.
// A Pact always does, even by itself, and so does King T'Challa (see draws.js). So do triggers from damage, with alwaysWait. Returns whether they're waiting on the stack.
function placeTriggers(spellItem = null, alwaysWait = Boolean(spellItem)) {
  const batch = together;
  together = [];
  if (!batch.length && !(spellItem && (stack.length || isPact(spellItem.again.spell)))) return false;
  const [first] = batch;
  const hasOrder = batch.some(({ card, text }) => card !== first.card || text !== first.text);
  if (!alwaysWait && !hasOrder && !stack.length && !batch.some(({ card }) => card.foreign || countsDraws(card))) {
    batch.forEach(({ run }) => run());
    return false;
  }
  lastBatch += 1;
  const items = batch.map(({ card, text, run, again }) => (
    { ...stackItem(card, shownName(card), 'Trigger'), text, batch: lastBatch, run, again }));
  // Whoever's turn it is puts theirs on first, then the others in turn order. The last one is on
  // top, so without any changes each player's resolve in the order they triggered.
  items.reverse();
  const inOrder = turnOrder().flatMap((player) => items.filter((item) => item.player === player));
  addWaiting([...(spellItem ? [spellItem] : []), ...inOrder], hasOrder);
  return true;
}

// Free but coloured, like Pact of Negation.
function isPact(spell) {
  return spell.manaCost === '{0}' && spell.data.colors?.length > 0;
}

function stackItem(card, name, kind) {
  return { card, name, image: (card.flipped && card.data.backImage) || card.image, kind, player: card.foreign ? card.player : 0 };
}

// Resolves a spell that's been paid for, after choosing its targets and anything that casting
// it triggered. With overload it has no targets.
function resolveAfterTriggers(card, spell, isOverloaded = false) {
  const cast = (targets) => {
    triggerOnCast(card, spell);
    const run = () => resolveSpell(card, spell, targets); // see effects.js
    const names = targetNames(targets);
    const item = { ...stackItem(card, spell.name, 'Spell'), ...(names && { text: `Targets ${names}` }) };
    if (!placeTriggers({ ...item, spellCard: card, run, again: { spell, targets } })) run();
  };
  if (isOverloaded) cast([]);
  else chooseTargets(card, spell, cast); // see targets.js
}

// ---------- Triggering ----------

// Does what a trigger says. it is the card that words like "it" mean. If the app isn't sure
// that it triggers, the whole ability is only shown as a reminder. cause is what happened (see
// events.js), and isOff says if it was taken back before this starts.
function startTrigger({ watcher, from, line, modes, isUnsure }, fullEffect, it, isSure, { cause, isOff } = {}) {
  const effect = applyStateCondition(fullEffect, watcher); // see events.js
  if (effect === null) return;
  if (!isSure || isUnsure) {
    queueTriggered(watcher, from, line, () => { if (!isOff?.()) showReminder(watcher, line); }, cause);
    return;
  }
  if (turn && /\btriggers only once each turn\b/i.test(line)) {
    watcher.triggeredOn ??= {};
    if (watcher.triggeredOn[line] === turnMark()) return;
    watcher.triggeredOn[line] = turnMark();
  }
  const text = effect.replace(ONCE_EACH_TURN, '');
  if (!text) return;
  const run = () => useTriggerText(watcher, text, modes, shownName(watcher), it); // see enter.js
  queueTriggered(watcher, from, [text, ...modes].join(' '),
    isOff ? () => whenFree(watcher, () => { if (!isOff()) run(); }) : run, cause, { watcher, text, modes, it });
}

// Runs when cards enter the battlefield together, however they got there. A card's
// abilities about itself entering are in enter.js.
function triggerOnEnter(entered) {
  // Clones trigger once they've become something, and cards like Deadpool once they've swapped.
  const arrived = entered.filter((card) => isOnBattlefield(card) && currentFace(card) && !linesOf(card).some(readClone) && !exchangesFirst(card));
  if (!arrived.length) return;
  theirsOnEnter(arrived); // see theirs.js
  for (const trigger of findTriggers(ENTERS_TRIGGER)) {
    const { watcher, match: [, subject, rest, effect] } = trigger;
    if (/\bthis card from your graveyard\b/i.test(effect)) continue; // only works from there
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
      if (text) startTrigger(trigger, text, card, Boolean(fits) && isClear, { cause: { kind: 'enters', card } });
    }
  }
}

function colorCount(spell) {
  if (/^devoid\b/im.test(spell.data.faces[0].text)) return 0;
  // Only from its cost, so Pact of Negation has none, by the user's choice. It's really blue.
  return MANA_COLORS.filter((color) => color !== 'C'
    && manaSymbols(spell.manaCost).some((symbol) => symbol.includes(color))).length;
}

// ---------- Which spells fit ----------

let spellsThisTurn = []; // in whoever's turn it is, as { card, spell }

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];

// Whether what's being cast targets something, like "this creature" or "a creature you
// control". Only an Aura's target is known, once it's attached. It's null if it's unclear.
function fitsTarget(card, spell, words, watcher) {
  const { typeLine, text } = spell.data.faces[0];
  const isAura = /\bAura\b/.test(typeLine);
  if (!isAura && !(isInstantOrSorcery(spell.data.faces[0]) && /\btargets?\b/i.test(text))) return false;
  if (!isAura || !card.attachedTo) return null;
  const target = words.replace(/^only (?:a single )?/i, '');
  if (isAboutItself(target, shownName(watcher))) return card.attachedTo === watcher;
  return fitsSubject(card.attachedTo, target, watcher);
}

// Like fitsSubject, with conditions about how it was cast or played.
function fitsCast(card, spell, subject, watcher) {
  const from = card.playedFrom ?? card.castFrom;
  if (/\byou don't own\b/i.test(subject)) return false;
  if (/\bfrom exile$/i.test(subject) && from !== 'exile') return false;
  if (/\bfrom (?:your|a) graveyard$/i.test(subject) && from !== 'graveyard') return false;
  const isFromHand = !['command', 'exile', 'graveyard', 'library'].includes(from);
  if (/ from your hand$/i.test(subject) && !isFromHand) return false;
  if (/ from anywhere other than your hand$/i.test(subject) && isFromHand) return false;
  if (/ with \{X\} in its mana cost\b/i.test(subject) && !spell.manaCost?.includes('{X}')) return false;
  if (/\bkicked\b/i.test(subject) && !timesKicked(card)) return false;
  const whose = subject.match(/ during [^,]+$/i)?.[0] ?? '';
  const isTheTurn = whose ? fitsTurn(whose, watcher.player ?? 0) : true; // see theirs.js
  if (isTheTurn === false) return false;
  const left = subject.replace(whose, '').replace(/ from (?:your hand|anywhere other than your hand|exile|(?:your|a) graveyard)$/i, '')
    .replace(/ with \{X\} in its mana cost\b/i, '').replace(/\bkicked /i, '');
  const [, kind, targets] = left.match(/^(.*?)(?: that targets (.+))?$/i);
  const fits = fitsSubject(spell, kind, watcher);
  const fitsIt = targets ? fitsTarget(card, spell, targets, watcher) : true;
  if (fits === false || fitsIt === false) return false;
  return isTheTurn && fits && fitsIt;
}

// "Your second spell each turn" counts the ones in this player's turn. Before turn 1 it's null
// after that many, as the app doesn't know when a turn starts.
function fitsCastCount(card, spell, subject, watcher) {
  const match = subject.match(/^(?:your|their) (first|second|third|fourth|fifth) (.+?) (?:each|this) turn$/i);
  if (!match) return fitsCast(card, spell, subject, watcher);
  const words = `a ${match[2]}`;
  const fits = fitsCast(card, spell, words, watcher);
  if (fits === false) return false;
  const count = spellsThisTurn.filter((cast) => fitsCast(cast.card, cast.spell, words, watcher) !== false).length;
  const wanted = ORDINALS.indexOf(match[1].toLowerCase()) + 1;
  if (count < wanted) return false;
  if (count === wanted) return fits;
  return turn ? false : null;
}

// Runs when a land is played from the hand. Other cards that enter from there are cast.
function triggerOnPlay(card) {
  landsPlayed += 1; // see lands.js
  showLandsLeft();
  theirsOnPlay(card); // see theirs.js
  for (const trigger of findTriggers(PLAY_TRIGGER)) {
    const { watcher, match: [, subject, effect] } = trigger;
    if (watcher === card) continue;
    // In "play a land or cast a spell from exile", both are from there.
    const from = trigger.match[0].match(/ or cast [^,]*?( from [^,]+), /i)?.[1] ?? '';
    const fits = fitsCast(card, card, subject + from, watcher);
    if (fits !== false) startTrigger(trigger, effect, watcher, Boolean(fits));
  }
}

// Runs once a spell has been paid for, before it resolves.
function triggerOnCast(card, spell) {
  spellsThisTurn = [...spellsThisTurn, { card, spell }];
  theirsOnCast(card, spell); // see theirs.js
  for (const trigger of findTriggers(CAST_TRIGGER)) {
    const { watcher, match: [, subject, effect] } = trigger;
    if (watcher === card) continue;
    const fits = fitsCastCount(card, spell, subject, watcher);
    if (fits === false) continue;
    let text = applyCastConditions(effect, card);
    // Like Crystal, Inhuman Princess
    const byColors = /,? where X is the number of colors that spell is/i;
    if (byColors.test(text)) {
      const amount = colorCount(spell);
      if (!amount) continue;
      text = text.replace(byColors, '').replace(/\bX\b/g, amount);
    }
    if (text) startTrigger(trigger, text, watcher, Boolean(fits), { cause: { kind: 'cast', card: spell } });
  }
}

// ---------- Damage ----------

// Everything that triggers when this card damages opponents: its own abilities, Auras on
// it, and cards about any source.
function damageTriggers(source, isCombat) {
  if (!cards.includes(source) || !isOnBattlefield(source)) return [];
  return findTriggers(DAMAGE_TRIGGER).flatMap((trigger) => {
    const { watcher, match: [, fullSubject, kind = '', target] } = trigger;
    const subject = fullSubject.replace(/ (?:enters|attacks|blocks|dies) or$/i, ''); // "enters or deals"
    if (/^combat/i.test(kind) && !isCombat) return [];
    if (/^noncombat/i.test(kind) && isCombat) return [];
    if (target && (!/\b(?:opponent|player)s?\b/i.test(target) || /\bcontrols?\b/i.test(target))) return [];
    let fits;
    if (/^(?:enchanted|equipped) \w+$/i.test(subject)) fits = watcher.attachedTo === source;
    else if (/ or (?:enchanted|equipped) creature$/i.test(subject)) fits = watcher === source || watcher.attachedTo === source;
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
  if (damage?.isAll && damage.amount) addPings(damage.source, damage.amount);
  if (damage) askAboutDamage(damage.source, damage.amount, false, damage.isAll);
}

// "Damage to an opponent" triggers for each one. Otherwise it's once for all the damage.
function isForEachOpponent({ match }) {
  return /^an? /i.test(match[3] ?? '');
}

// Whether it was enough, like "5 or more damage". It's null if the app doesn't know.
function isEnoughDamage({ line }, amount) {
  const [, exact, least] = line.match(/\bdeals? (?:combat |noncombat )?(?:exactly (\d+)|(\d+) or more) damage\b/i) || [];
  if (!exact && !least) return true;
  if (amount === null) return null;
  return exact ? amount === Number(exact) : amount >= Number(least);
}

// The app can't see the other players, so it asks how many were hit, which is how many
// triggers go on the stack.
function askAboutDamage(source, amount, isCombat, isAll) {
  const findThem = () => damageTriggers(source, isCombat).filter((trigger) => isEnoughDamage(trigger, amount) !== false);
  const triggers = findThem();
  if (!triggers.length) return;
  const names = [...new Set(triggers.filter(isForEachOpponent).map(({ from }) => shownName(from)))];
  const question = names.length
    ? `${source.name} dealt damage: how many ${names.join(' and ')} triggers go on the stack?${names.length > 1 ? ' (Of each.)' : ''} One for each opponent hit.`
    : `${source.name}: how many opponents were dealt damage?`;
  whenFree(source, () => showPrompt(source, question, [{
    label: 'Continue',
    run: (hit) => {
      if (!hit) return;
      if (isAll) opponentCount = hit;
      findThem().forEach((trigger) => useDamageTrigger(trigger, source, amount, hit));
      placeTriggers(null, true);
    },
  }], isAll ? opponentCount : 1));
}

function useDamageTrigger(trigger, source, amount, hit) {
  const effect = trigger.match[4];
  const times = isForEachOpponent(trigger) ? hit : 1;
  const dealt = amount === null || times > 1 ? amount : amount * hit;
  const text = dealt === null ? effect : effect.replace(/\bthat (?:many|much)\b/gi, dealt);
  for (let i = 0; i < times; i++) startTrigger(trigger, text, source, trigger.isSure && isEnoughDamage(trigger, amount) === true);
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
