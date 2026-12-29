// Reads what a card can do when it's tapped, and how other cards change that.
// Uses NUMBER_WORDS and readWord from deck.js.
//
// A "source" is a card whose effects count: one on the playmat, or another
// player's card from the World effects list, which has foreign set to true.

const MANA_COLORS = ['W', 'U', 'B', 'R', 'G', 'C'];
const BASIC_LAND_COLORS = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };

function currentFace(card) {
  return card.data.faces?.[card.flipped ? 1 : 0];
}

function isClass(card) {
  return /\bClass\b/.test(currentFace(card)?.typeLine);
}

// A Class only has the lines up to its level, then the ability that gains the next one.
// Another player's level isn't known, so theirs has every line.
const CLASS_LEVEL = /: Level (\d+)$/;

// Its own lines, and any abilities it was given until end of turn (see given.js).
function linesOf(card) {
  return [...printedLines(card), ...givenTo(card).flatMap(({ lines }) => lines)];
}

function printedLines(card) {
  const lines = (currentFace(card)?.text || '').split('\n');
  if (card.counters && isSaga(card)) return sagaLines(card, lines); // see sagas.js
  const levels = card.counters && readLevels(card);
  if (levels) return levels.lines;
  if (!card.classLevel || !isClass(card)) return lines;
  let level = 1;
  return lines.filter((line) => {
    const gained = line.match(CLASS_LEVEL);
    if (!gained) return level <= card.classLevel;
    level = Number(gained[1]);
    return level === card.classLevel + 1;
  });
}

// A land that was earthbent is also a creature.
function printedTypeLine(card) {
  const { typeLine } = currentFace(card);
  return card.earthbent ? `Creature ${typeLine}` : typeLine;
}

// How many of a counter are on a card, or of every kind without a name. Cards
// from the World effects list have none.
function counterCount(card, name) {
  const counters = card.counters || {};
  return name ? counters[name.toLowerCase()] || 0
    : Object.values(counters).reduce((sum, count) => sum + count, 0);
}

// ---------- A card's own abilities ----------

// A line whose cost, before the colon, includes the tap symbol.
const TAP_ABILITY = /^([^:"]*\{T\}[^:"]*): (.+)$/;

// Reads the words after "Add". Each result is { mana, variable }: mana is like
// { G: 2 }, and variable means the amount depends on the game. combination is for a mix
// of colours.
function readManaPhrase(phrase, commanderColors) {
  // "three mana in any combination of {R} and/or {G}" is chosen one at a time.
  const combination = /\bin any combination\b/i.test(phrase) && readCombination(phrase); // see effects.js
  if (combination) {
    const mana = Object.fromEntries(combination.colors.map((color) => [color, 1]));
    return [{ mana, variable: false, combination: { ...combination, phrase } }];
  }
  const variable = /\bfor each\b|\bequal to\b|\bamount of\b|\bthat much\b|\bX\b/i.test(phrase);
  const options = [];

  // "{G} or {U}", or "{G}{G}, {G}{U}, or {U}{U}"
  for (const [symbols] of phrase.replace(/\bfor each\b.*$/i, '').matchAll(/(?:\{[WUBRGC]\})+/g)) {
    const mana = {};
    for (const [, color] of symbols.matchAll(/\{(.)\}/g)) mana[color] = (mana[color] || 0) + 1;
    options.push({ mana, variable });
  }

  // "one mana of any color", or "two mana of any one color"
  const anyColor = phrase.match(/\b(\w+) mana (?:of|in)\b.*\b(color|type)/i);
  if (anyColor) {
    const amount = NUMBER_WORDS[anyColor[1].toLowerCase()] ?? 1;
    let choices = MANA_COLORS.filter((color) => color !== 'C');
    if (/commander's color identity/i.test(phrase)) choices = commanderColors;
    else if (anyColor[2].toLowerCase() === 'type') choices = MANA_COLORS;
    choices.forEach((color) => options.push({ mana: { [color]: amount }, variable }));
  }
  return options;
}

// The colours of cards like "legendary creatures and planeswalkers", where the first word
// is about both.
function colorsAmong(subject, source, board) {
  const shared = subject.match(/^legendary /i)?.[0] ?? '';
  const kinds = subject.replace(shared, '').split(/ and /).map((kind) => shared + kind);
  return board.inPlay.filter((card) => kinds.some((kind) => isIncluded(card, kind, source)))
    .flatMap((card) => card.data.colors || []);
}

// Whether paying this cost sacrifices the card itself, not some other card.
function sacrificesItself(cost, name) {
  return /\bsacrifice (?:this|it)\b/i.test(cost)
    || cost.toLowerCase().includes(`sacrifice ${name.toLowerCase()}`);
}

// "If Gemstone Caverns has a luck counter on it, instead add one mana of any color."
const COUNTER_CONDITION = /\bif [^.]*? has (\w+)(?: or more)? (\S+) counters? on it, ([^.]*\.?)/i;

// Keeps only the part of an effect that applies with the card's counters.
function applyCounterCondition(effect, card) {
  const match = effect.match(COUNTER_CONDITION);
  if (!match || !/\binstead\b/i.test(match[3])) return effect;
  const [sentence, amount, name, instead] = match;
  return counterCount(card, name) >= (NUMBER_WORDS[amount.toLowerCase()] ?? 1)
    ? instead : effect.replace(sentence, '');
}

// For "for each charge counter on this artifact", how many there are. It's null
// when the amount isn't about the card's own counters.
function countOwnCounters(phrase, card) {
  const match = phrase.match(/\b(?:for each|number of) (\S+) counters? on (.+)/i);
  if (!match) return null;
  const target = match[2].toLowerCase();
  return /^(?:this|it)\b/.test(target) || target.startsWith(card.name.toLowerCase())
    ? counterCount(card, match[1]) : null;
}

// The mana symbols in a cost, like ['1'] for a Signet's "{1}, {T}".
function manaSymbols(cost) {
  return [...cost.matchAll(/\{([WUBRGCSX\d][^}]*)\}/g)].map(([, symbol]) => symbol);
}

// The colours that can pay for each mana in a cost, which must have no X. P means
// it can be paid with 2 life.
function colorsToPay(symbols) {
  return symbols.flatMap((symbol) => {
    if (/^\d+$/.test(symbol)) return Array(Number(symbol)).fill(MANA_COLORS);
    return symbol === 'S' ? [MANA_COLORS]
      : [[...MANA_COLORS, 'P'].filter((color) => symbol.split('/').includes(color))];
  });
}

// "Spend this mana only to cast creature spells", or undefined without a limit.
function readRestriction(effect) {
  return effect.match(/\b(?:spend this mana only|this mana can't be spent)\b[^.]*/i)?.[0];
}

// "Activate only if you control three or more artifacts", when the app is sure that you don't.
function isConditionUnmet(card, effect) {
  const needed = effect.match(/\bactivate only if ([^.]+)/i)?.[1].replace(/ and only (?:once|as)\b.*$/i, '');
  return Boolean(needed) && meetsCondition(card, needed) === false; // see enter.js
}

// Returns the mana a card can add, and its other abilities that need it tapped.
// Both say whether they sacrifice it, and mana says what it costs.
// colorsInPlay is for cards like Bloom Tender, and board is for count.js.
function readTapAbilities(text, card, commanderColors, colorsInPlay, board) {
  const options = new Map(); // keyed by content, so repeats are dropped
  const abilities = [];
  const addOption = (option) => options.set(JSON.stringify(option), option);

  for (const line of text.split('\n')) {
    const match = line.replace(/^\(|\)$/g, '').match(TAP_ABILITY);
    if (!match) continue;
    const [, cost, fullEffect] = match;
    const effect = applyCounterCondition(fullEffect, card);
    const sacrifice = sacrificesItself(cost, card.name);
    const { manaCost, otherCosts } = readCost(cost, card.name);
    const restriction = readRestriction(effect);
    const exiles = effect.match(EXILES_CARD)?.[1]; // like Deathrite Shaman's, see exiled.js
    if (isConditionUnmet(card, effect)) continue; // like Mox Opal's
    if (/^for each color among permanents you control, add one mana of that color/i.test(effect)) {
      const mana = Object.fromEntries(colorsInPlay.map((color) => [color, 1]));
      addOption({ mana, variable: false, sacrifice, manaCost, otherCosts });
      continue;
    }
    const adds = [...effect.matchAll(/\badd ([^.]*)/gi)];
    if (!adds.length) abilities.push({ text: effect, ...readCost(cost, card.name) });
    for (const [, phrase] of adds) {
      // An effect that adds a counter first changes the amount, so that one asks.
      const count = /^put\b/i.test(effect) ? 0 : countOwnCounters(phrase, card);
      for (const { mana, variable, combination } of readManaPhrase(phrase, commanderColors)) {
        // Chrome Mox only adds the colours of the card it exiled (see exiled.js).
        if (EXILED_COLORS.test(phrase) && !isExiledColor(card, mana)) continue;
        // Mox Amber only adds the colours of your legendary creatures and planeswalkers.
        const among = phrase.match(/\bcolor among (.+?) you control\b/i)?.[1];
        if (among && !colorsAmong(among, card, board).includes(Object.keys(mana)[0])) continue;
        const counted = variable && !count ? countAmount(phrase, card, Object.keys(mana)[0], board) : null;
        if (count || (counted && !counted.isGuess)) {
          const total = combineMana({}, mana, count || counted.amount);
          addOption({ mana: total, variable: false, sacrifice, manaCost, otherCosts, restriction, exiles, isCounted: true });
        } else {
          addOption({ mana, variable, combination, sacrifice, manaCost, otherCosts, restriction, exiles, guess: counted?.amount });
        }
      }
    }
  }
  // Colours that would add nothing are only offered when there's nothing else.
  const all = [...options.values()];
  const useful = all.filter(({ mana }) => Object.keys(mana).length);
  return { options: useful.length ? useful : all, abilities };
}

// ---------- Which cards an effect is about ----------

// Whether every word, like "nonland" and "permanent", describes this card.
// Words the app doesn't understand, like "modified", never do.
function fitsWords(card, words, source) {
  const details = {
    typeLine: card.typeLineNow ?? printedTypeLine(card),
    colors: card.data.colors || [],
  };
  return words.length > 0 && words.every((word) => {
    if (/^(?:enchanted|equipped)$/i.test(word)) return source.attachedTo === card;
    if (/^other$/i.test(word)) return card !== source;
    if (/^token$/i.test(word)) return card.token;
    if (/^nontoken$/i.test(word)) return !card.token;
    return Boolean(readWord(word)?.(details));
  });
}

// "Each creature you control with a counter on it", or "with +1/+1 counters on them"
const WITH_COUNTER = /\s*\bwith (?:(?:an?|one or more) )?(?:(\S+) )?counters? on (?:it|them)\b/i;

// "Elves" is Elf, "Allies" is Ally, and "Zombies" is Zombie.
function singular(word) {
  if (/^(?:Plains|Locus|colorless)$/i.test(word)) return word;
  if (/^(?:Zombies|Faeries|Genies)$/i.test(word)) return word.slice(0, -1);
  return word.replace(/ves$/, 'f').replace(/ies$/, 'y').replace(/s$/, '');
}

// For plural phrases, like "Creatures" or "Other Elf creatures".
function isIncluded(card, fullSubject, source) {
  const withCounter = fullSubject.match(WITH_COUNTER);
  if (withCounter && !counterCount(card, withCounter[1])) return false;
  const subject = fullSubject.replace(WITH_COUNTER, '');
  // "Enchanted creature gets +1/+1 and" is only about the enchanted creature.
  const phrase = subject.split(',').pop().trim().replace(/\s+(?:you control|gets?|loses?|enters)\b.*$/i, '');
  if (/^(?:and it|this \w+)$/i.test(phrase)) return card === source;
  const words = phrase
    .split(/\s+/)
    .filter((word) => word && !/^(?:all|each)$/i.test(word))
    .map(singular);
  return fitsWords(card, words, source);
}

// For single phrases, like "a nonland permanent" or "a Mountain, Forest, or Plains".
function isOneOf(card, subject, source) {
  if (/^this \w+$/i.test(subject)) return card === source;
  return subject.split(/,\s*(?:or\s+)?|\s+or\s+/).some((phrase) =>
    fitsWords(card, phrase.replace(/^an?\s+/i, '').split(/\s+/).filter(Boolean), source));
}

// On another player's card, "you" means them, so those effects don't count here.
function isOnlyForOwner(source, words) {
  return Boolean(source.foreign) && /\byou\b/i.test(words);
}

// ---------- Land types ----------

// "Each land is a Forest in addition to its other land types.", or
// "Nonbasic lands are Mountains.", which replaces what the land was.
const LAND_TYPES = /^([^.,"]+?) (?:is|are) ([^."]*?)( in addition to [^."]*)?\.(?:\s|$)/i;

function landTypeEffects(source) {
  return linesOf(source).flatMap((line) => {
    const match = line.match(LAND_TYPES);
    if (!match || isOnlyForOwner(source, match[1])) return [];
    const [, subject, words, isAdded] = match;
    const types = Object.keys(BASIC_LAND_COLORS).filter((type) =>
      /\bevery (?:basic )?land type\b/i.test(words) || new RegExp(`\\b${type}s?\\b`).test(words));
    if (!types.length) return [];
    // Ashaya makes creatures into "Forest lands".
    const added = /\blands\b/i.test(words) ? ['Land', ...types] : types;
    return [{ source, subject, types, added, replaces: !isAdded }];
  });
}

// The card's types and rules text after effects like Yavimaya or Blood Moon, and with
// any ability it has from soulbond or from cards exiled with Agatha's Soul Cauldron.
function withLandTypes(card, sources) {
  const effects = sources.flatMap(landTypeEffects);
  const replacing = effects.filter((effect) => effect.replaces);
  const isReplaced = (target, { subject, source }) =>
    !(target.foreign && !source.foreign && /\byou control\b/i.test(subject))
    && isIncluded(target, subject, source);

  let typeLine = printedTypeLine(card);
  let text = linesOf(card).join('\n');
  const abilitiesFor = (types) => types.map((type) => `{T}: Add {${BASIC_LAND_COLORS[type]}}.`);
  const replacement = replacing.filter((effect) => isReplaced(card, effect)).at(-1);
  if (replacement) {
    typeLine = `${typeLine.split(' \u2014 ')[0]} \u2014 ${replacement.types.join(' ')}`;
    text = abilitiesFor(replacement.types).join('\n');
  }
  for (const effect of effects) {
    if (effect.replaces || !isIncluded(card, effect.subject, effect.source)) continue;
    // Under Blood Moon, Yavimaya is only a Mountain and does nothing.
    if (replacing.some((other) => isReplaced(effect.source, other))) continue;
    typeLine += ` ${effect.added.join(' ')}`;
    text += `\n${abilitiesFor(effect.types).join('\n')}`;
  }
  return { typeLine, text: [text, ...pairedAbilities(card), ...exiledAbilities(card, sources)].join('\n') };
}

// ---------- Granted abilities ----------

// Abilities given to other cards, like Cryptolith Rite's
// 'Creatures you control have "{T}: Add one mana of any color."'
const GRANTED_ABILITY = /([^".\u2014\n]*?)(?: you control)? (?:have|has|gain|gains) (?:[\w, ]+ and )?"([^"]*\{T\}[^"]*)"/g;

function grantsFrom(source) {
  return linesOf(source)
    .flatMap((line) => [...line.matchAll(GRANTED_ABILITY)])
    .filter(([whole]) => !isOnlyForOwner(source, whole.split('"')[0]))
    .map(([, subject, ability]) => ({ subject, ability }));
}

// The abilities a card gets from other cards, one per line.
function grantedAbilities(card, sources) {
  return sources.flatMap((source) => grantsFrom(source)
    .filter(({ subject }) => isIncluded(card, subject, source))
    .map(({ ability }) => ability)
  ).join('\n');
}

// ---------- Extra mana ----------

// Extra mana, like Kinnan's "Whenever you tap a nonland permanent for mana, add
// one mana of any type that permanent produced." The parts are what is tapped
// (in either wording), any condition, and what is added.
const EXTRA_MANA = /^(?:until end of turn, )?whenever (?:(?:you tap|a player taps) ([^.]+?)|([^.,]+?)(?: you control)? is tapped) for mana([^."]*?), (?:(?:that player|its controller) )?(?:may )?adds? ([^.]*)/i;

// Mana Reflection and Nyxbloom Ancient multiply what the card itself makes.
const MORE_MANA = /^if you tap ([^.]+?) for mana, it produces (twice|three times) as much/i;

// Returns a { source, times } for each card that multiplies this card's mana.
function findMultipliers(card, sources) {
  const multipliers = [];
  for (const source of sources) {
    for (const line of linesOf(source)) {
      const match = line.match(MORE_MANA);
      if (match && !source.foreign && isOneOf(card, match[1], source)) {
        multipliers.push({ source, times: match[2].toLowerCase() === 'twice' ? 2 : 3 });
      }
    }
  }
  return multipliers;
}

function extrasFrom(source) {
  return linesOf(source)
    .map((line) => line.match(EXTRA_MANA))
    .filter((match) => match && !isOnlyForOwner(source, match[0].split(' for mana')[0]))
    .map(([, tapped, isTapped, condition, phrase]) => ({ subject: tapped || isTapped, condition, phrase }));
}

// Everything that adds mana when this card makes mana of the produced colours.
// Conditional ones depend on something the app can't check.
function findExtraMana(card, sources, produced, commanderColors) {
  const extras = [];
  for (const source of sources) {
    for (const { subject, condition, phrase } of extrasFrom(source)) {
      if (!isOneOf(card, subject, source)) continue;
      let options = readManaPhrase(phrase, commanderColors);
      if (/\btype\b.*\bproduced\b/i.test(phrase)) {
        options = options.filter(({ mana }) => Object.keys(mana).every((color) => produced.includes(color)));
      }
      if (options.length) extras.push({ source, options, conditional: condition !== '' });
    }
  }
  return extras;
}

// ---------- Untapping ----------

// "This artifact doesn't untap during your untap step.", or "Enchanted creature
// doesn't untap during its controller's untap step." The parts are what stays
// tapped, and any condition.
const STAYS_TAPPED = /^([^"]+?) (?:doesn't|don't) untap during (?:your|its controller's|their controllers') untap steps?\b([^"]*)/i;
const UNTAP_LIMIT = /\b(?:players|you) can't untap more than (\w+) (.+?) during (?:your|their) untap steps?\b/i;

function sentencesOf(source) {
  return linesOf(source)
    .flatMap((line) => line.split(/(?<=\.)\s+/))
    // On another player's card, "your untap step" is theirs.
    .filter((sentence) => !(source.foreign && /\byour?\b/i.test(sentence)));
}

// Whether the source stops this card untapping. If it has a condition the app
// can't check, the card stays tapped, as it's easy to untap by hand.
function keepsTapped(source, card) {
  return sentencesOf(source).some((sentence) => {
    const match = sentence.match(STAYS_TAPPED);
    if (!match) return false;
    const [, subject, condition] = match;
    const counter = condition.match(/\bif (it|this \w+) has an? (\S+) counter/i);
    if (counter && !counterCount(counter[1].toLowerCase() === 'it' ? card : source, counter[2])) return false;
    // Legendary cards use their own name, as in "Traxos enters tapped and".
    const name = subject.replace(/ enters tapped and$/i, '').toLowerCase();
    if (source.name.toLowerCase().startsWith(name)) return card === source;
    return isIncluded(card, subject, source);
  });
}

// Limits like Winter Orb's "players can't untap more than one land".
function untapLimits(source) {
  return sentencesOf(source).flatMap((sentence) => {
    const match = sentence.match(UNTAP_LIMIT);
    if (!match || (source.tapped && /^as long as this \w+ is untapped/i.test(sentence))) return [];
    return [{ source, amount: NUMBER_WORDS[match[1].toLowerCase()] ?? 1, subject: match[2] }];
  });
}

function skipsUntapSteps(source) {
  return sentencesOf(source).some((sentence) => /^players skip their untap steps/i.test(sentence));
}

// ---------- Keeping mana ----------

const KEEPS_MANA = /^(?:you|players) don't lose unspent (?:(\w+) )?mana as steps and phases end/i;
const CHANGES_MANA = /^if (?:you|a player) would lose unspent mana, that mana becomes (\w+) instead/i;
const SPENDS_AS_ANY = /^(?:you|players) may spend mana as though it were mana of any (?:color|type)\.?$/i;

function colorLetter(word) {
  return word.toLowerCase() === 'colorless' ? 'C' : COLOR_LETTERS[word.toLowerCase()];
}

// The colours of unspent mana a card keeps, like green for Omnath, Locus of Mana.
function colorsKept(source) {
  return sentencesOf(source).flatMap((sentence) => {
    const match = sentence.match(KEEPS_MANA);
    if (!match) return [];
    return match[1] ? [colorLetter(match[1])].filter(Boolean) : MANA_COLORS;
  });
}

// What a card turns unspent mana into, like 'C' for Kruphix, or undefined.
function unspentManaBecomes(source) {
  return sentencesOf(source)
    .map((sentence) => sentence.match(CHANGES_MANA))
    .filter(Boolean)
    .map(([, color]) => colorLetter(color))
    .find(Boolean);
}

// Cards like Chromatic Orrery, for spending mana as any colour.
function spendsAsAnyColor(source) {
  return sentencesOf(source).some((sentence) => SPENDS_AS_ANY.test(sentence));
}

// Cards like Agatha's Soul Cauldron, which only allow it for abilities of some cards.
const SPENDS_AS_ANY_FOR = /^(?:you|players) may spend mana as though it were mana of any (?:color|type) to activate abilities of ([^.]+)\.?$/i;

function spendsAsAnyFor(source, card, ability) {
  if (ability.spell || !isOnBattlefield(card)) return false;
  return sentencesOf(source).some((sentence) => {
    const subject = sentence.match(SPENDS_AS_ANY_FOR)?.[1];
    return Boolean(subject) && isIncluded(card, subject, source);
  });
}

// Whether the app can apply any of this card's effects to other cards.
function hasKnownEffect(source) {
  return landTypeEffects(source).length + grantsFrom(source).length + extrasFrom(source).length
    + untapLimits(source).length + colorsKept(source).length > 0
    || Boolean(unspentManaBecomes(source))
    || spendsAsAnyColor(source)
    || skipsUntapSteps(source)
    || costChangesFrom(source).length > 0
    || sentencesOf(source).some((sentence) => STAYS_TAPPED.test(sentence));
}
