// Works out amounts of mana that depend on the game, like Gaea's Cradle's "for each
// creature you control". Uses functions from deck.js and mana.js.
//
// A board is { inPlay, graveyard, sources }: the player's cards in each place, and
// every card whose effects count.

// Subtypes a changeling doesn't have, as they aren't creature types.
const NONCREATURE_TYPES = [
  'Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Gate', 'Locus', "Urza's", 'Desert', 'Cave', 'Sphere',
  'Town', 'Food', 'Clue', 'Treasure', 'Blood', 'Map', 'Gold', 'Powerstone', 'Equipment', 'Vehicle', 'Aura',
  'Saga', 'Shrine', 'Room', 'Background', 'Class', 'Case', 'Curse',
];

// ---------- One card's values ----------

// A detail of the face that's showing. Decks saved before faces had their own
// details only know the front's.
function faceDetail(card, name) {
  return currentFace(card)?.[name] ?? (card.flipped ? null : card.data[name]);
}

// Power or toughness with counters and its own bonus, or null if the card has none. It
// leaves out other effects, such as Equipment, so it's only a good guess.
function statNow(card, name) {
  const printed = levelStat(card, name) ?? faceDetail(card, name) ?? (card.earthbent ? 0 : null);
  if (printed === null) return null;
  const start = (Number.parseFloat(printed) || 0) + ownBonus(card)[name];
  return Object.entries(card.counters || {}).reduce((total, [counter, count]) => {
    const change = counter.match(/^([+-]\d+)\/([+-]\d+)$/);
    return change ? total + Number(change[name === 'power' ? 1 : 2]) * count : total;
  }, start);
}

// "Sisay gets +1/+1 for each color among other legendary permanents you control."
const OWN_BONUS = /^(?:[^".:]* \u2014 )?([^".:]+?) gets ([+-]\d+)\/([+-]\d+) (for each [^".]+)\./i;
let isCountingBonus = false; // so two cards that count each other's power can't go round forever

// What a card in play adds to its own size. It leaves out amounts the app can't be sure
// of, like ones that count opponents' cards.
function ownBonus(card) {
  const bonus = { power: 0, toughness: 0 };
  if (isCountingBonus || !currentFace(card) || !cards.includes(card) || !isOnBattlefield(card)) return bonus;
  isCountingBonus = true;
  try {
    for (const line of linesOf(card)) {
      const [, subject, power, toughness, phrase] = line.match(OWN_BONUS) || [];
      if (!subject || !isAboutItself(subject, card.name)) continue;
      const board = currentBoard();
      board.inPlay = board.inPlay.filter((other) => !other.notEntered); // not ones only being shown
      const counted = countAmount(phrase, card, null, board);
      if (!counted || counted.isGuess) continue;
      bonus.power += Number(power) * counted.amount;
      bonus.toughness += Number(toughness) * counted.amount;
    }
  } finally {
    isCountingBonus = false;
  }
  return bonus;
}

// Shows the bonus and the size it makes on the card, over its printed size. On a
// planeswalker, it's the loyalty instead, and on a Class it's the level.
function showBonus(card) {
  const label = card.elements.playmat?.querySelector('.card-size');
  if (!label) return;
  const hasLoyalty = isPlaneswalker(card) && isOnBattlefield(card);
  label.classList.toggle('loyalty', hasLoyalty);
  if (hasLoyalty) {
    label.hidden = false;
    label.textContent = counterCount(card, 'loyalty');
    return;
  }
  if (isClass(card) && isOnBattlefield(card)) {
    label.hidden = false;
    label.textContent = `Level ${card.classLevel}`;
    return;
  }
  const { power, toughness } = ownBonus(card);
  const signed = (number) => (number < 0 ? number : `+${number}`);
  label.hidden = !power && !toughness && levelStat(card, 'power') === undefined; // see sagas.js
  label.textContent = label.hidden ? ''
    : `${signed(power)}/${signed(toughness)}\n${statNow(card, 'power')}/${statNow(card, 'toughness')}`;
}

// Runs whenever a card moves, turns over, leaves or gets counters. Several changes at once
// are only counted once, after the last.
let bonusesQueued = false;
function updateBonuses() {
  if (bonusesQueued) return;
  bonusesQueued = true;
  Promise.resolve().then(() => {
    bonusesQueued = false;
    cards.forEach(showBonus);
    showLandsLeft(); // see lands.js
  });
}

// How many mana symbols of any of these colours are in the costs of cards in play.
function devotionTo(colors, inPlay) {
  return inPlay.reduce((total, card) => {
    const cost = (faceDetail(card, 'manaCost') || '').split(' // ')[0];
    const symbols = cost.match(/\{[^}]+\}/g) || [];
    return total + symbols.filter((symbol) => colors.some((color) => symbol.includes(color))).length;
  }, 0);
}

// Gods like Purphoros aren't creatures until there's enough devotion.
const GOD_CONDITION = /\byour devotion to (\w+)(?: and (\w+))? is less than (\w+), [^.]*\bisn't a creature\b/i;

function isSleepingGod(card, inPlay) {
  const match = currentFace(card)?.text.match(GOD_CONDITION);
  if (!match) return false;
  const colors = [match[1], match[2]].filter(Boolean).map(colorLetter);
  return devotionTo(colors, inPlay) < NUMBER_WORDS[match[3].toLowerCase()];
}

// ---------- Groups of cards ----------

// Reads what comes after a group, like "with defender". Returns null if the app
// doesn't understand it. isGuess means the answer could be wrong.
function readGroupCondition(words) {
  if (!words) return { fits: () => true };
  const stat = words.match(/^with (power|toughness) (\d+) or (less|greater)$/i);
  if (stat) {
    const limit = Number(stat[2]);
    return {
      isGuess: true,
      fits: (card) => {
        const value = statNow(card, stat[1].toLowerCase());
        return value !== null && (stat[3].toLowerCase() === 'less' ? value <= limit : value >= limit);
      },
    };
  }
  const named = words.match(/^named (.+)$/i);
  if (named) return { fits: (card) => nameKey(card.name) === nameKey(named[1]) };
  const counter = words.match(WITH_COUNTER);
  if (counter && counter[0] === words) return { fits: (card) => counterCount(card, counter[1]) > 0 };
  const keyword = words.match(/^with(?:out)? (defender|flying|trample|vigilance|haste|deathtouch|lifelink|reach|menace)$/i);
  if (keyword) {
    const hasKeyword = new RegExp(`(?:^|, )${keyword[1]}\\b`, 'im');
    const isWithout = /^without/i.test(words);
    return {
      fits: (card) => (hasKeyword.test(currentFace(card).text) || counterCount(card, keyword[1].toLowerCase()) > 0) !== isWithout,
    };
  }
  return null;
}

// Finds the cards in a group, like "other Elves you control". Returns null if the
// app doesn't understand it, otherwise { found, isGuess }. The cards' types are
// passed to read, as effects like Urborg's only change them while this runs.
function findGroup(subject, isPlural, card, board, read = () => {}) {
  const match = subject.trim()
    .match(/^(.+?)(?: (with .+?))? (you control|on the battlefield|in your graveyard)(?: (.+))?$/i);
  if (!match) return null;
  const [, kind, firstCondition, place, lastCondition] = match;
  const condition = readGroupCondition(firstCondition || lastCondition);
  if (!condition || (firstCondition && lastCondition)) return null;

  const words = kind.split(/\s+/)
    .map((word) => (isPlural ? singular(word) : word))
    .filter((word) => !/^card$/i.test(word));
  if (!words.every((word) => /^(?:other|token|nontoken)$/i.test(word) || readWord(word))) return null;

  const isGraveyard = /graveyard/i.test(place);
  const group = (isGraveyard ? board.graveyard : board.inPlay).filter(currentFace);
  const typesBefore = group.map((other) => other.typeLineNow);
  group.forEach((other) => { other.typeLineNow = null; });
  const typeLines = group.map((other) => {
    let typeLine = isGraveyard ? other.data.typeLine : withLandTypes(other, board.sources).typeLine;
    if (!isGraveyard && isSleepingGod(other, group)) typeLine = typeLine.replace(/\bCreature\b/, '');
    if (/^changeling\b/im.test(currentFace(other).text)) {
      typeLine += ` ${words.filter((word) => /^[A-Z]/.test(word) && !NONCREATURE_TYPES.includes(word)).join(' ')}`;
    }
    return typeLine;
  });
  group.forEach((other, i) => { other.typeLineNow = typeLines[i]; });
  const found = group.filter((other) =>
    (!words.length || fitsWords(other, words, card)) && condition.fits(other));
  read(found.map((other) => other.typeLineNow));
  group.forEach((other, i) => { other.typeLineNow = typesBefore[i]; });

  // The app can't see most of the other players' cards.
  return { found, isGuess: Boolean(condition.isGuess) || /battlefield/i.test(place) };
}

// ---------- Amounts ----------

// Works out the amount in words after "Add", for mana of this colour. Returns null
// if the app can't, otherwise { amount, isGuess }.
function countAmount(phrase, card, color, board) {
  const devotion = phrase.match(/\b(?:equal to|where X is) your devotion to (?:that color|(\w+))/i);
  if (devotion) {
    const letter = devotion[1] ? colorLetter(devotion[1]) : color;
    return letter ? { amount: devotionTo([letter], board.inPlay), isGuess: false } : null;
  }

  const words = phrase.match(/\b(?:equal to|where X is) (.+)$/i)?.[1];
  const own = words?.match(/^(.+)'s (power|toughness)$/i);
  if (own) {
    const isItself = /^this \w+$/i.test(own[1]) || card.name.toLowerCase().startsWith(own[1].toLowerCase());
    const stat = isItself ? statNow(card, own[2].toLowerCase()) : null;
    return stat === null ? null : { amount: Math.max(0, stat), isGuess: true };
  }

  const among = phrase.match(/\b(greatest|different) (power|toughness) among (.+)$/i);
  if (among) {
    const group = findGroup(among[3], true, card, board);
    if (!group) return null;
    const stats = group.found.map((other) => statNow(other, among[2].toLowerCase()))
      .filter((stat) => stat !== null);
    return {
      amount: among[1].toLowerCase() === 'greatest' ? Math.max(0, ...stats) : new Set(stats).size,
      isGuess: true,
    };
  }

  const domain = phrase.match(/\b(?:the number of|for each) basic land types? among (.+)$/i);
  if (domain) {
    let amount = 0;
    const group = findGroup(domain[1], true, card, board, (typeLines) => {
      amount = Object.keys(BASIC_LAND_COLORS)
        .filter((type) => typeLines.some((line) => new RegExp(`\\b${type}\\b`).test(line))).length;
    });
    return group && { amount, isGuess: group.isGuess };
  }

  const colorsAmong = phrase.match(/\b(?:the number of|for each) colors? among (.+)$/i);
  if (colorsAmong) {
    const group = findGroup(colorsAmong[1], true, card, board);
    const colorsFound = group && new Set(group.found.flatMap((other) => other.data.colors || []));
    return group && { amount: colorsFound.size, isGuess: group.isGuess };
  }

  const each = phrase.match(/\bfor each (.+)$/i);
  const subject = each?.[1] ?? words?.match(/^the number of (.+)$/i)?.[1];
  const group = subject && findGroup(subject, !each, card, board);
  return group ? { amount: group.found.length, isGuess: group.isGuess } : null;
}
