// What happens when a card is cast: free and other ways to pay, mana from spells like
// Dark Ritual, searches like Vampiric Tutor's, and untapping and drawing, like Frantic
// Search's. Then enter.js does what enters. Uses functions from app.js, cast.js, deck.js,
// mana.js, count.js, floating.js, enter.js, look.js and untap.js.

function isInstantOrSorcery(face) {
  return /\b(?:Instant|Sorcery)\b/.test(face.typeLine);
}

// A spell's text without reminders, quotes or abilities for later, split into
// { line, sentences }.
function spellLines(text) {
  return text.replace(/\([^)]*\)/g, '').replace(/"[^"]*"/g, '').split('\n')
    .map((line) => line.trim())
    .filter((line) => {
      const cost = line.match(/^(?:[^"{:]* \u2014 )?([^":]+): /)?.[1];
      return line && !(cost && COST_START.test(cost));
    })
    .map((line) => ({ line, sentences: line.split(/(?<=\.)\s+/) }));
}

// ---------- Other ways to pay ----------

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Keywords with another cost for casting the card, when it can be used, and what the
// player still does by hand. Casting face down, or from another zone, isn't covered.
const COST_KEYWORDS = {
  overload: { also: '"target" becomes "each"' },
  cleave: { also: 'ignore the words in [square brackets]' },
  evoke: { also: 'sacrifice it once it enters' },
  dash: { also: 'it has haste, and returns to hand at the end step' },
  blitz: { also: 'it has haste, sacrifice it at the end step, and draw a card when it dies' },
  warp: { also: 'exile it at the end step' },
  spectacle: { when: 'if an opponent lost life this turn' },
  surge: { when: 'if you cast another spell this turn' },
  prowl: { when: 'if the right creature type dealt combat damage to a player this turn' },
  freerunning: { when: 'if an Assassin or commander dealt combat damage to a player this turn' },
  miracle: { when: 'if it\'s the first card you drew this turn' },
  emerge: { also: 'sacrifice the creature' },
  bestow: { also: 'it\'s an Aura, so attach it to a creature' },
  mutate: { also: 'put it over or under a non-Human creature you own' },
  impending: { also: 'add its time counters, and it isn\'t a creature until they\'re gone' },
  awaken: { also: 'put its +1/+1 counters on a land, which becomes a creature' },
  prototype: { also: 'it has its smaller size' },
  sneak: { also: 'return an unblocked attacker to your hand' },
  'web-slinging': { also: 'return a tapped creature to its owner\'s hand' },
  'more than meets the eye': { also: 'turn it over (Ctrl + double-click)' },
};

// Reads lines like "Overload {6}{U}", "Impending 4\u2014{1}{G}{G}" or "Evoke\u2014Exile a green
// card from your hand."
function keywordCosts(text, isCommander) {
  return Object.entries(COST_KEYWORDS).flatMap(([keyword, { also, when }]) => {
    if (keyword === 'warp' && isCommander) return []; // only from the hand
    const line = text.match(new RegExp(`^${keyword}(?: \\d+| from \\w+)?(?: (?=\\{)|\\u2014)(.+)$`, 'im'));
    if (!line) return [];
    const cost = line[1].replace(/ \u2014 .*$/, '').replace(/\.?\s*$/, '');
    const { mana, others } = splitCost(cost); // see extras.js
    return [{
      keyword,
      label: `${capitalize(keyword)}: ${cost}${when ? ` (${when})` : ''}`,
      mana,
      also: [others, also].filter(Boolean).map(capitalize).join('. '),
    }];
  });
}

// Ways to cast a spell without its mana cost, like Force of Will's. Each is { label,
// mana, also }: mana is what it costs instead, and also is what the player does by hand.
function alternativeCosts({ data, isCommander }) {
  const text = data.faces[0].text.replace(/\([^)]*\)/g, '');
  const createWay = (cost, condition) => {
    const also = cost.replace(/^pay (?:\{[^}]+\})+(?:,? and |, )?/i, '');
    return {
      label: capitalize(cost) + (condition ? ` (${condition})` : ''),
      mana: also === cost ? '' : cost.match(/^pay ((?:\{[^}]+\})+)/i)[1],
      also: capitalize(also),
    };
  };

  const ways = [...text.matchAll(/(?:(if [^,.\n]+), )?you may cast this spell without paying its mana cost/gi)]
    .map(([, condition]) => createWay('cast free', condition?.toLowerCase()))
    .map((way) => ({ ...way, also: '' }));
  for (const [, condition, cost] of text.matchAll(
    /(?:(if [^,.\n]+), )?you may ([^.\n]+?) rather than pay this spell's mana cost/gi)) {
    ways.push(createWay(cost, condition?.toLowerCase()));
  }
  // Reverent Silence says it the other way around.
  for (const [, condition, cost] of text.matchAll(
    /(?:(if [^,.\n]+), )?rather than pay this spell's mana cost, you may ([^.\n]+)/gi)) {
    ways.push(createWay(cost, condition?.toLowerCase()));
  }
  return [...ways, ...keywordCosts(text, isCommander)];
}

// ---------- Mana from spells ----------

// Every "Add ..." that happens as the spell resolves, as { phrase, restriction, skip }.
// skip is a button's label for when it might not happen.
function readSpellMana(text, graveyardCount) {
  const added = [];
  for (const { line, sentences } of spellLines(text)) {
    const restriction = readRestriction(line);
    for (const sentence of sentences) {
      if (/\bat the beginning of\b/i.test(sentence)) continue;
      // Cabal Ritual's threshold
      const instead = sentence.match(/\badd (.+?) instead if there are (\w+) or more cards in your graveyard/i);
      if (instead) {
        if (graveyardCount >= NUMBER_WORDS[instead[2].toLowerCase()]) {
          added.splice(0, added.length, { phrase: instead[1], restriction });
        }
        continue;
      }
      const match = sentence.match(/^(\u2022 )?(?:[^.,\u2022]+ \u2014 )?(?:(if) [^,]+, |sacrifice [^,]+, )?(?:then )?add (.+)/i);
      if (!match) continue;
      const [, isMode, isConditional, phrases] = match;
      const skip = (isMode && 'Not this mode') || (isConditional && "Doesn't apply") || null;
      for (const phrase of phrases.split(/,? then add /i)) added.push({ phrase, restriction, skip });
    }
  }
  return added;
}

// The spell's mana as choices for chooseMana, with amounts filled in when possible.
function spellManaOptions({ phrase, restriction }, card, board) {
  // "seven {R}"
  const plain = phrase.replace(/^(\w+) (\{[WUBRGC]\})/, (whole, word, symbol) =>
    (NUMBER_WORDS[word.toLowerCase()] ? symbol.repeat(NUMBER_WORDS[word.toLowerCase()]) : whole));
  const named = plain.match(/\bfor each card named (.+?) in each graveyard/i);
  return readManaPhrase(plain, commanderColors).map((option) => {
    if (!option.variable) return { ...option, restriction };
    // The app can only see your graveyard, so Rite of Flame asks.
    const counted = named
      ? { amount: board.graveyard.filter((other) => nameKey(other.name) === nameKey(named[1])).length, isGuess: true }
      : countAmount(plain, card, Object.keys(option.mana)[0], board);
    if (!counted || counted.isGuess) return { ...option, restriction, guess: counted?.amount };
    return { mana: combineMana({}, option.mana, counted.amount), variable: false, restriction };
  });
}

// "Add two mana in any combination of colors", or "Add {B} or {G} for each permanent".
// Returns { colors, amount }, with no amount if the app can't tell, or null for others.
// chooseCombination then asks for one, starting from guess.
function readCombination(phrase) {
  const match = phrase.match(/^(\w+) mana in any combination of (.+)/i);
  if (match) {
    const colors = MANA_COLORS.filter((color) => match[2].split(',')[0].includes(`{${color}}`));
    return {
      colors: colors.length ? colors : MANA_COLORS.filter((color) => color !== 'C'),
      amount: NUMBER_WORDS[match[1].toLowerCase()],
    };
  }
  const each = phrase.match(/^\{([WUBRGC])\} or \{([WUBRGC])\} for each\b/i);
  return each ? { colors: [each[1], each[2]] } : null;
}

function chooseCombination(card, { colors, amount, guess = 1 }, onChosen, picked = {}) {
  if (amount === undefined) {
    showPrompt(card, `${card.name}: how much mana in total?`,
      [{ label: 'Continue', run: (total) => chooseCombination(card, { colors, amount: total }, onChosen) }], guess);
    return;
  }
  const left = amount - totalOf(picked);
  if (left <= 0) {
    onChosen(picked);
    return;
  }
  // Two colours only need one question.
  if (colors.length === 2 && left > 1) {
    const [first, second] = colors;
    showPrompt(card, `${card.name} adds ${amount}. How many {${first}}? The rest are {${second}}.`, [{
      label: 'Add mana',
      run: (typed) => {
        const firstAmount = Math.min(typed, amount);
        onChosen(combineMana(combineMana({}, { [first]: firstAmount }), { [second]: amount - firstAmount }));
      },
    }], amount);
    return;
  }
  showPrompt(card, `${card.name}: ${left} mana left to choose`, colors.map((color) => ({
    label: `{${color}}`,
    isMana: true,
    run: () => chooseCombination(card, { colors, amount }, onChosen, combineMana(picked, { [color]: 1 })),
  })));
}

function totalOf(mana) {
  return Object.values(mana).reduce((sum, amount) => sum + amount, 0);
}

// Adds each part in turn, asking when there's a choice, then calls onDone.
function addSpellMana(card, [part, ...rest], isKept, onDone) {
  if (!part) {
    onDone();
    return;
  }
  const next = () => addSpellMana(card, rest, isKept, onDone);
  const add = (mana) => {
    if (part.restriction) floatMana(card, mana, part.restriction);
    else {
      changeMana(mana);
      // Like Rousing Refrain's "Until end of turn, you don't lose this mana"
      if (isKept) Object.entries(mana).forEach(([color, amount]) => { keptThisTurn[color] += amount; });
    }
    if (totalOf(mana)) showManaNotes(card, [{ source: card, text: describeMana(mana) }]);
    next();
  };
  const combination = readCombination(part.phrase);
  if (combination) {
    chooseCombination(card, combination, add);
    return;
  }
  const options = spellManaOptions(part, card, currentBoard());
  if (!options.length) {
    next();
    return;
  }
  const isFixed = options.length === 1 && !options[0].variable;
  chooseMana(card, isFixed ? `${card.name}: add this mana?` : `${card.name}: ${part.phrase.split('.')[0]}`,
    options, part.skip ? { label: part.skip, run: next } : null, add);
}

// ---------- Searching ----------

// Whether this text searches your library: 'open' straight away, 'ask' if it depends
// on something, or null.
function searchStyle(text) {
  const styles = text.split(/(?<=\.)\s+/).map((sentence) => {
    if (!readSearchRule(sentence) || /^(?:at|when|whenever|until)\b/i.test(sentence)) return null;
    const before = sentence.slice(0, sentence.search(/\bsearch/i) + 'search'.length);
    return /^(?:\u2022|\+)|\bif\b|\bmay (?!search)/i.test(before) ? 'ask' : 'open';
  });
  return ['open', 'ask'].find((style) => styles.includes(style)) ?? null;
}

// Waits for any other search or question to finish first (see enter.js).
function offerSearch(card, style) {
  if (style === 'open') whenFree(card, () => searchWith(card));
  if (style !== 'ask') return;
  whenFree(card, () => showPrompt(card, `${card.name}: search your library?`,
    [{ label: 'Search', run: () => searchWith(card) }]));
}

// ---------- Untapping and drawing ----------

// Words that mean it happens later, or doesn't happen.
const HAPPENS_LATER = /\b(?:when|whenever|at the beginning of|the next time|would draw|can't draw)\b/i;
// Things to do by hand before drawing, like Wheel of Fortune's discard or Ponder's look.
const BEFORE_DRAWING = /\b(?:discards?|shuffles?|scry|surveil|look at|reveals?|library|hands?)\b/i;
const DRAW_PHRASE = /\b(draws?) (up to )?(?:(\w+|that many) )?(?:additional )?cards?\b((?: for each| equal to|,? where X is) [^.,;]+)?/gi;

// The spell's text as { sentence, line, isMode, isCost }, with X filled in and without parts
// that need a kicker that wasn't paid.
function spellSentences(card, face) {
  const knowsX = face.manaCost.includes('{X}') && card.castX !== null && !/\bwhere X is\b/i.test(face.text);
  return spellLines(face.text).flatMap(({ line }) => applyCastConditions(line, card).split(/(?<=\.)\s+/)
    .filter(Boolean).map((sentence) => ({
      sentence: knowsX ? sentence.replace(/\b(draws?|untap|up to) X\b/gi, `$1 ${card.castX}`) : sentence,
      line: knowsX ? line.replace(/\b(top|scry|surveil) X\b/gi, `$1 ${card.castX}`) : line,
      isMode: /^(?:\u2022|\+)/.test(line),
      isCost: /^as an additional cost\b/i.test(line),
    })));
}

// Whether words before "draw" or "draws" mean that someone else draws.
function isOthersDraw(before, verb) {
  if (/s$/i.test(verb)) {
    const who = [...before.matchAll(/\b(?:\w+ (?:other )?(?:player|opponent)|controller|owner)\b(?!')/gi)].at(-1)?.[0];
    return !/^(?:each|target) player$/i.test(who ?? '');
  }
  return /\b(?:opponents?|players?|controller|owner|they)(?: may)?(?: each)? $/i.test(before)
    && !/\b(?:you and|each player|target players?)\b[^.]*$/i.test(before);
}

// Every draw in a sentence that's for you, as { isInstead, run }. It asks first if it
// might not happen, or if something else has to be done by hand before it.
function spellDraws(card, { sentence, isMode }, earlier) {
  return [...sentence.matchAll(DRAW_PHRASE)].flatMap((match) => {
    const [part, verb, upTo, word = 'that many', rest = ''] = match;
    const before = sentence.slice(0, match.index);
    if (isOthersDraw(before, verb)) return [];
    const isInstead = /\binstead\b/i.test(sentence);
    const isConditional = /\b(?:if|may|unless)\b/i.test(before)
      || /^ (?:if|unless)\b/i.test(sentence.slice(match.index + part.length));
    const isAsked = isMode || isConditional
      || (/\btarget players?\b/i.test(before) && !/\byou $/i.test(before))
      || BEFORE_DRAWING.test(`${earlier} ${before}`.replace(/\bowners?['\u2019]s? hands?\b/gi, ''));
    const run = () => {
      const { amount, isSure } = readAmount(word, rest, card);
      const isKnown = isSure && !upTo && !(isInstead && isConditional);
      const draw = (count) => { if (count) drawCards(`${card.name}: drew`, count); };
      if (isKnown && (!isAsked || !amount)) {
        draw(amount);
        return;
      }
      showPrompt(card, `${card.name}: ${isKnown ? 'draw now?' : 'draw how many cards?'}`, [{
        label: isKnown ? `Draw ${amount}` : 'Draw',
        run: (typed) => draw(isKnown ? amount : typed),
      }], isKnown ? null : amount);
    };
    return [{ isInstead, run }];
  });
}

// Everything a sentence untaps, like Hidden Strings' two permanents. Choosing cards can
// be skipped, so only untapping all of something might ask first.
function spellUntaps(card, { sentence, isMode }) {
  return sentence.split(/,? then /i).flatMap((clause) => {
    const rule = readUntapRule(clause, card);
    if (!rule || (rule.target === undefined && !rule.all)) return [];
    const untap = () => useUntapRule(card, rule);
    const isAsked = rule.all && (isMode || /\b(?:if|may|unless)\b.*\buntap\b/i.test(clause));
    return [{
      run: isAsked ? () => showPrompt(card, `${card.name}: untap all ${rule.all}?`, [{ label: 'Untap', run: untap }]) : untap,
    }];
  });
}

// Looking at the top of your library, like Ponder. It asks first if it's a choice.
function spellLook(card, { line, isMode }) {
  const run = () => {
    if (handWindow) startLook(card, line, readLookRule(line, card)); // see look.js
    else announce('Open the hand window first');
  };
  return isMode ? () => showPrompt(card, `${card.name}: ${shorten(line, 160)}`, [{ label: 'Look', run }]) : run;
}

// Does what an instant or sorcery says, in order: searching, looking, untapping, drawing, counters,
// tokens and returning cards from the graveyard.
function useSpellText(card, face) {
  const styles = spellLines(face.text).map(({ line }) => searchStyle(line));
  let style = ['open', 'ask'].find((one) => styles.includes(one)); // null once it's in the list
  let actions = [];
  let earlier = '';
  const targets = spellTargets.get(card) ?? []; // chosen as it was cast, see targets.js
  let meant = null; // the target that "it" means
  let lookedFor = null; // the last line that looked, as it covers all of its sentences
  for (const entry of spellSentences(card, face)) {
    const { sentence, isCost } = entry;
    const own = targets.filter((target) => target.sentence === sentence);
    const isChosen = own.some((target) => target.cards.length);
    if (entry.isMode && own.length && !isChosen) { // this one wasn't chosen
      meant = null;
      continue;
    }
    meant = targetMeant(sentence, targets, meant);
    if (style && searchStyle(sentence) === style) {
      const found = style;
      actions.push({ start: () => offerSearch(card, found) });
      style = null;
    }
    if (!isCost && !HAPPENS_LATER.test(sentence)) {
      if (entry.line !== lookedFor && /\blook at the top\b|\bscry\b|\bsurveil\b/i.test(sentence) && readLookRule(entry.line, card)) {
        lookedFor = entry.line;
        actions.push({ run: spellLook(card, entry) });
      }
      const draws = spellDraws(card, entry, earlier);
      // "If this spell was kicked, draw three cards instead" replaces the draw before it.
      if (draws.some(({ isInstead }) => isInstead)) actions = actions.filter(({ isDraw }) => !isDraw);
      // Milling can say what to do with the cards in the next sentence.
      const mill = /\bmills?\b/i.test(sentence) && readMill(entry.line.slice(entry.line.indexOf(sentence)), card); // see mill.js
      const millAction = !mill || mill.start >= sentence.length ? [] : [{
        run: entry.isMode || /\b(?:if|may|unless)\b/i.test(sentence.slice(0, mill.start))
          ? () => showPrompt(card, `${card.name}: ${shorten(mill.part, 160)}`, [{ label: 'Do it', run: mill.run }]) : mill.run,
      }];
      const isMillFirst = sentence.search(/\bmills?\b/i) < sentence.search(/\bdraws?\b/i);
      const untaps = spellUntaps(card, entry);
      const isDrawFirst = sentence.search(/\bdraws?\b/i) < sentence.search(/\buntap\b/i);
      const drawActions = draws.map(({ run }) => ({ isDraw: true, run }));
      if (isMillFirst) actions.push(...millAction);
      actions.push(...(isDrawFirst ? [...drawActions, ...untaps] : [...untaps, ...drawActions]));
      if (!isMillFirst) actions.push(...millAction);
      const impulse = EXILES_TOP.test(sentence) && readImpulse(entry.line, card); // see zones.js
      if (impulse) {
        actions.push({ run: !entry.isMode ? impulse.run
          : () => showPrompt(card, `${card.name}: ${shorten(entry.line, 160)}`, [{ label: 'Do it', run: impulse.run }]) });
      }
      const isUnsure = entry.isMode && !/^(?:\u2022|\+)/.test(sentence); // a mode's later sentences
      const words = entry.isMode && isChosen ? sentence.replace(/^(?:\u2022|\+) ?/, '') : sentence;
      actions.push(...readOtherEffects(isUnsure && !isChosen ? `\u2022 ${sentence}` : words, card)); // see enter.js
      actions.push(...targetEffects(card, sentence, meant)); // see targets.js
      const given = meant && readGiven(face, entry); // see given.js
      const gainers = meant?.cards;
      if (given) actions.push({ run: () => gainers.filter(isOnBattlefield).forEach((to) => giveAbilities(card, to, given)) });
    }
    earlier += ` ${sentence}`;
  }
  if (style) offerSearch(card, style);
  actions.forEach(({ start, run }) => (start ? start() : whenFree(card, run)));
}

// ---------- After casting ----------

// Runs once a spell has been paid for.
function resolveSpell(card, spell, targets = []) {
  const face = spell.data.faces[0];
  cancelUntaps = false;
  if (!isInstantOrSorcery(face)) {
    const castTrigger = spellLines(face.text)
      .map(({ line }) => line.match(/^when you cast this spell,(.*)$/i)?.[1]).find((text) => text && searchStyle(text));
    if (castTrigger) offerSearch(card, searchStyle(castTrigger));
    useEnterAbilities(card);
    triggerOnEnter([card]); // see triggers.js
    return;
  }
  if (hasLostTargets(card, face, targets)) { // see targets.js
    announce(`${spell.name} has no target left, so it does nothing`, 5000);
    card.extraCosts = {};
    card.finishedAs = { name: spell.name, typeLine: '', text: '' };
    finishSpells();
    return;
  }
  spellTargets.set(card, targets.map((target) => ({ ...target })));
  startPermissions(card, face); // see zones.js
  readLaterEffects(card, face); // see events.js
  const graveyardCount = cards.filter((other) => other.pile === 'graveyard').length;
  const isKept = /\buntil end of turn, you don't lose this mana\b/i.test(face.text);
  addSpellMana(card, readSpellMana(face.text, graveyardCount), isKept, () => useSpellText(card, face));
  card.finishedAs = { name: spell.name, typeLine: face.typeLine, text: face.text };
  finishSpells();
}

// ---------- Leaving once it has resolved ----------

const SPELL_STAYS_MS = 2000; // so opponents can read it
const SPELL_PLACES = { graveyard: 'Graveyard', exile: 'Exile', hand: 'Hand', shuffle: 'Shuffle it in', bottom: 'Bottom of library' };

// "If a card would be put into your graveyard from anywhere, exile it instead", like Rest in
// Peace. The parts are which cards, and whose graveyard.
const EXILES_INSTEAD = /^if an? (card(?: or token)?|card you didn't control|instant or sorcery card|(\w+) or (\w+) permanent, spell, or card not on the battlefield) would be put into (a|your|an opponent's) graveyard(?: from anywhere)?(?: this turn)?, (?:instead )?exile (?:it|that card)\b/i;

// The card that sends this one to exile instead of the graveyard, if there is one. Other
// players' cards are the ones in World effects.
function exilesInstead(card) {
  const sources = effectSources().map((source) => ({
    source,
    lines: sentencesOf(source).filter((line) => !/\bthis turn\b/i.test(line)), // only once it's used, like Magus of the Will
    isTheirs: Boolean(source.foreign || source.given),
  }));
  sources.push(...turnPermissions.map(({ source, line }) => ({ source, lines: [line], isTheirs: false }))); // Yawgmoth's Will
  return sources.find(({ lines, isTheirs }) => lines.some((line) => {
    const [, , first, second, whose] = line.match(EXILES_INSTEAD) || [];
    if (!whose || (whose.toLowerCase() === 'your' && isTheirs) || (/opponent/i.test(whose) && !isTheirs)) return false;
    return !first || [first, second].some((color) => card.data.colors.includes(COLOR_LETTERS[color.toLowerCase()]));
  }))?.source;
}

// Where a resolved spell says it goes, as { place, isSure }. place is null if it's
// somewhere the app can't put it.
function spellPlace(card, { name, typeLine, text }) {
  if (card.extraCosts.buyback) return { place: 'hand', isSure: true };
  if (/\bAdventure\b/.test(typeLine)) return { place: 'exile', isSure: true };
  if (/\bOmen\b/.test(typeLine)) return { place: 'shuffle', isSure: true };
  const plain = text.replace(/\([^)]*\)/g, '');
  if (/^rebound\b/im.test(plain) && card.castFrom === 'hand') return { place: 'exile', isSure: true };
  const itself = `(?:this (?:spell|card)|${name.replace(/[^\p{L}\p{N}\s]/gu, '.')})`;
  const moves = new RegExp(`^([^:]*?)\\b(exile|shuffle|return|put) ${itself}(?! and\\b| from\\b)([^.]*)`, 'iu');
  const neverStays = new RegExp(`^if ${itself} would be put into a graveyard from anywhere, .*\\bshuffle\\b`, 'iu');
  for (const sentence of plain.split(/(?<=\.)\s+|\n/)) {
    if (neverStays.test(sentence)) return { place: 'shuffle', isSure: true }; // Nexus of Fate
    const [, before, verb, after] = sentence.match(moves) || [];
    const isSure = /^(?:then )?$/i.test(before ?? 'x');
    if (!verb || !(isSure || /\b(?:if|otherwise)\b/i.test(before))) continue;
    const place = { exile: 'exile', shuffle: 'shuffle', return: 'hand', put: /\bon the bottom\b/i.test(after) ? 'bottom' : null }[verb.toLowerCase()];
    return { place, isSure };
  }
  return { place: 'graveyard', isSure: true };
}

function isFinished(card) {
  return Boolean(card.finishedAs) && card.zone === 'playmat' && !card.pile;
}

// Moves every resolved spell off the playmat, one at a time, once nothing is being asked.
let finishTimer = 0;
function finishSpells() {
  clearTimeout(finishTimer);
  if (!cards.some(isFinished)) return;
  finishTimer = setTimeout(() => {
    const card = cards.find(isFinished);
    if (card && !isBusy() && !isWaiting && !cards.some((other) => other.drag)) keepWithLastAction(() => finishSpell(card)); // see undo.js
    finishSpells();
  }, SPELL_STAYS_MS);
}

function finishSpell(card) {
  const { place, isSure } = spellPlace(card, card.finishedAs);
  const { text } = card.finishedAs;
  card.finishedAs = null; // so it isn't asked about again
  spellTargets.delete(card);
  if (!isSure) {
    cancelUntaps = false;
    showPrompt(card, `${card.name}: where does it go?`, ['graveyard', place].filter(Boolean)
      .map((one) => ({ label: SPELL_PLACES[one], run: () => putSpell(card, one) })));
    return;
  }
  if (!place) return;
  putSpell(card, place);
  if (place === 'exile' && /^rebound\b/im.test(text) && cards.includes(card)) {
    const words = 'Rebound: you may cast it from exile without paying its mana cost.';
    doLater('Upkeep', card, words, () => showReminder(card, words)); // see events.js
  }
}

function putSpell(card, place) {
  if (place === 'hand') {
    returnCard(card, true, false); // see enter.js
    return;
  }
  if (place === 'shuffle' || place === 'bottom') {
    if (leavePlay(card)) return; // a copy, or another player's
    removeCard(card);
    library.push(card.data);
    updateLibrary();
    announce(`${card.name} ${place === 'bottom' ? 'put on the bottom of' : 'shuffled into'} the library`);
    if (place === 'shuffle') shuffleLibrary();
    return;
  }
  const exiler = place === 'graveyard' && !card.exiledNext && exilesInstead(card);
  raise(card);
  dropCard(card, { zone: 'playmat', ...spots[exiler ? 'exile' : place] });
  endDrag(card);
  if (exiler && cards.includes(card)) announce(`${exiler.name}: ${card.name} is exiled instead`);
}
