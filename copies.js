// Tokens that are copies of another card, like Kiki-Jiki's, and cards that change how many
// tokens are made, like Chatterfang. Uses functions from app.js, effects.js, enter.js,
// events.js, tokens.js and untap.js.

// The parts are how many, whether tapped, what's copied, and what's different.
const COPIES = /\bcreate (that many|\w+) (tapped )?(?:and attacking )?tokens? that(?:'s a copy| are copies) of ([^.,]+)([^.]*)/i;
const GONE_AT_END = /\b(sacrifice|exile) (?:it|them|that token|those tokens|the tokens?) at the beginning of (?:the|your) next end step|\bat the beginning of the end step, (sacrifice|exile) this token/i;

// ---------- Copying ----------

// Read like the effects in enter.js. ask has the card chosen, and use makes the copies.
function readCopy(text, card, name, it = card) {
  const match = text.match(COPIES);
  if (!match) return null;
  const [part, word, tapped, what, differences] = match;
  const rules = `${text}\n${currentFace(card)?.text ?? ''}`;
  const end = rules.match(GONE_AT_END);
  const isEach = /\bfor each token you control, $/i.test(text.slice(0, match.index)); // Second Harvest
  const isHost = /^(?:equipped|enchanted) creature$/i.test(what) || /\battached to a creature\b/i.test(text); // Springheart Nantuko
  const target = what.match(/^(?:up to (\w+) )?(?:(another|other) )?target (.+)$/i)
    // Twinflame: "Choose any number of target creatures you control. For each of them, ..."
    ?? (it === card && /^(?:that|those) /i.test(what) && rules.match(/\bchoose (any number) of ()target ([^.]+)\./i));
  if (!target && !isEach && !isHost && !/^(?:it|that|this|those|them|him|her)\b/i.test(what) && !isAboutItself(what, name)) return null;

  const use = (other) => withAmount(card, 'create how many copies?', copyAmount(word, differences, card), async (amount) => {
    const data = changeCopy(printedData(other.data), differences);
    const made = await createTokens(card, data, amount, { token: true, tapped: Boolean(tapped), flipped: other.flipped });
    if (end) loseAtEnd(card, made, (end[1] ?? end[2]).toLowerCase());
  });
  const ask = (run) => {
    if (isEach) {
      cards.filter((other) => other.token && isOnBattlefield(other)).forEach(run);
      return;
    }
    if (!target) {
      const other = isHost ? card.attachedTo : it;
      if (other) run(other);
      return;
    }
    const [, count, other, kind] = target;
    if (useChosenTargets(card, kind, run)) return; // see targets.js
    pickCards(card, cardsInPlay(trimSubject(kind.replace(/, (?:or )?/g, ' or ')), card, Boolean(other)).filter((one) => one !== spellBeingUsed(card)),
      /any number/i.test(count) ? Infinity : 1, 'to copy', run,
      /\byou control\b/i.test(kind) ? null : { label: "Another player's card", run: () => findTheirCard(card) });
  };
  return { start: match.index, part, ask, use, run: () => ask(use) };
}

function copyAmount(word, differences, card) {
  // Rionya
  if (/\bwhere X is one plus the number of instant and sorcery spells you've cast this turn\b/i.test(differences)) {
    return { amount: 1 + spellsThisTurn.filter(({ spell }) => isInstantOrSorcery(spell.data.faces[0])).length, isSure: true };
  }
  return readAmount(word, '', card);
}

// The copied card with changes like "except it's a 1/1 red Balloon creature in addition to
// its other colors and types".
function changeCopy(data, differences) {
  const [front, ...others] = data.faces;
  const size = differences.match(/\b(\d+)\/(\d+)\b/);
  const phrase = differences.match(/\b(?:it's|they're) (?:an? )?([^.,"]*)/i)?.[1] ?? '';
  const isAdded = /\bin addition to\b/i.test(phrase);
  const words = phrase.replace(/ in addition to\b.*| and (?:it|they|has|have)\b.*/i, '').split(/\s+/);
  const colors = words.map((word) => COLOR_LETTERS[word.toLowerCase()]).filter(Boolean);
  const types = words.filter((word) => /^(?:artifact|enchantment)$/i.test(word)).map(capitalize);
  const subtypes = words.filter((word) => /^[A-Z][a-z]/.test(word));

  let [main, sub = ''] = front.typeLine.split(' \u2014 ');
  if (/\bisn't legendary\b|\bnonlegendary\b/i.test(differences)) main = main.replace(/\bLegendary /, '');
  types.filter((type) => !main.includes(type)).forEach((type) => { main = `${type} ${main}`; });
  if (subtypes.length) sub = (isAdded ? [sub, ...subtypes] : subtypes).filter(Boolean).join(' ');
  const typeLine = sub ? `${main} \u2014 ${sub}` : main;
  const isHalf = /\bpower is half\b/i.test(differences);
  const change = (stat, i) => (size && size[i]) || (isHalf ? String(Math.ceil((Number.parseFloat(stat) || 0) / 2)) : stat);
  const face = { ...front, typeLine, power: change(front.power, 1), toughness: change(front.toughness, 2) };
  return {
    ...data,
    typeLine,
    colors: colors.length ? [...new Set([...(isAdded ? data.colors : []), ...colors])] : data.colors,
    power: face.power,
    toughness: face.toughness,
    faces: [face, ...others],
  };
}

// Copies that only last until the end step. Without turns, it's only a reminder.
function loseAtEnd(card, made, action) {
  if (!made.length) return;
  const text = `${capitalize(action)} ${made.length > 1 ? `the ${made.length} copies` : made[0].name} at the end step`;
  if (!turn) {
    showReminder(card, text);
    return;
  }
  doLater('End step', card, text, () => made.filter((token) => isStillInPlay(token)).forEach((token) => {
    if (action === 'sacrifice') sacrificeCard(token);
    else moveToExile(token);
  }));
}

function moveToExile(card) {
  raise(card);
  dropCard(card, { zone: 'playmat', ...spots.exile });
  endDrag(card);
}

// ---------- Making more tokens ----------

const ADDS_TOKENS = /^if (?:one or more (?:(\w+) )?tokens would be created under your control|you would create one or more (?:(\w+) )?tokens), (?:instead create )?those tokens plus (an additional|that many|an?) (.*?)\btokens?\b/i;
const ONE_OF_EACH = /^if you would create a Clue, Food, or Treasure token, instead create one of each/i;
const MULTIPLIES_TOKENS = /^if (?:an effect|you|one or more) [^,]*?(creature )?tokens\b[^,]*, (?:it creates |instead create )?(twice|three times) that many/i;

// Your cards that change how many tokens are made, in the order that makes the most.
function tokenChanges() {
  return cards.filter((card) => isOnBattlefield(card) && !card.notEntered && currentFace(card))
    .flatMap((source) => linesOf(source).flatMap((line) => {
      const adds = line.match(ADDS_TOKENS);
      if (adds) {
        const isSame = /that many/i.test(adds[3]);
        return [{ source, order: isSame ? 2 : 0, only: adds[1] || adds[2], words: adds[4], isSame }];
      }
      if (ONE_OF_EACH.test(line)) return [{ source, order: 1, isEach: true }];
      const times = line.match(MULTIPLIES_TOKENS);
      return times ? [{ source, order: 3, onlyCreatures: Boolean(times[1]), times: /twice/i.test(times[2]) ? 2 : 3 }] : [];
    })).sort((a, b) => a.order - b.order);
}

// Creates tokens for a card's effect, with any more that other cards add. Ones made by hand
// from the T menu are only what was asked for. Returns every token made.
async function createTokens(source, data, amount, options = {}) {
  makingTokens += 1; // so Undo waits for them, see undo.js
  try {
    return await createWithExtra(source, data, amount, options);
  } finally {
    makingTokens -= 1;
  }
}

async function createWithExtra(source, data, amount, options) {
  const groups = [{ data, amount }];
  const isKind = (group, kind) => new RegExp(`\\b${kind}\\b`, 'i').test(`${group.data.name} ${group.data.typeLine}`);
  const findExtra = async (card, words) => {
    const same = groups.find((group) => isKind(group, words.trim().split(/\s+/).at(-1)) && /^\w+ $/.test(words));
    if (same) return same.data;
    try {
      return matchingTokens(await loadTokens(card.data.tokens || []), words)[0];
    } catch {
      return undefined; // offline
    }
  };
  for (const change of tokenChanges()) {
    const before = groups.map((group) => ({ ...group }));
    if (change.times) {
      const changed = groups.filter((group) => !change.onlyCreatures || isKind(group, 'Creature'));
      changed.forEach((group) => { group.amount *= change.times; });
      if (changed.length) showManaNotes(change.source, [{ source: change.source, text: `\u00d7${change.times} tokens` }]);
      continue;
    }
    const kinds = change.isEach ? ['Clue ', 'Food ', 'Treasure '] : [change.words];
    for (const words of kinds) {
      const counted = before.filter((group) => (change.isEach
        ? kinds.some((kind) => isKind(group, kind.trim())) && !isKind(group, words.trim())
        : !change.only || isKind(group, change.only))).reduce((sum, group) => sum + group.amount, 0);
      if (!counted) continue;
      const extra = await findExtra(change.source, words);
      if (!extra) {
        showReminder(change.source, `Also create ${words.trim()}`);
        continue;
      }
      const more = change.isEach || change.isSame ? counted : 1;
      const group = groups.find((one) => one.data.name === extra.name && one.data.typeLine === extra.typeLine);
      if (group) group.amount += more;
      else groups.push({ data: extra, amount: more });
      showManaNotes(change.source, [{ source: change.source, text: `+${more} ${extra.name}` }]);
    }
  }
  const made = groups.flatMap((group) => {
    group.amount = Math.min(group.amount, MAX_TOKENS);
    return addCards(source, group.data, group.amount, group === groups[0] ? options : { ...options, flipped: false }) ?? [];
  });
  announce(`Created ${groups.map((group) => `${group.amount} \u00d7 ${group.data.name}`).join(', ')}`);
  return made;
}
