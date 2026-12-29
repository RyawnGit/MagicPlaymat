// Other players' cards from the table (see world.js): what makes them trigger, which goes on the
// stack, and what stops you casting something. Their "you" is them, and "an opponent" is you.
// Uses functions from app.js, count.js, deck.js, enter.js, events.js, mana.js, stack.js,
// triggers.js, turns.js and undo.js.

const THEIR_CAST = /^(?:[^".]*? \u2014 )?whenever (?:an opponent|a player|another player) casts ([^,]+), (.+)$/i;
const THEIR_LAND = /^(?:[^".]*? \u2014 )?whenever (?:an opponent|a player|another player) plays ([^,]*\bland\b[^,]*), (.+)$/i;
const THEIR_DRAW = /^(?:[^".]*? \u2014 )?(?:when [^,"]*? and )?whenever (?:an opponent|a player|another player) draws ([^,]+), (.+)$/i;
const EXCEPT_FIRST = / except the first one they draw in each of their draw steps$/i;

let drawStepTurn = 0; // the last turn with a card drawn in its draw step

// Whether it's the turn words like "during your turn" mean, for a card this player controls.
// It's null if the words aren't clear, or turns aren't being used yet.
function fitsTurn(words, player) {
  if (!turn) return null;
  if (/\byour (?:own )?turns?\b/i.test(words)) return turnOwner === player;
  if (/\bopponents?['\u2019]s? turns?\b/i.test(words)) return turnOwner !== player;
  if (/\btheir (?:own )?turns?\b/i.test(words)) return turnOwner === 0; // whoever did it, which is you
  return null;
}

// ---------- Their triggers ----------

// Every line of their cards matching the pattern, as { source, match }.
function theirTriggers(pattern) {
  return worldEffects.flatMap((source) => linesOf(source).flatMap((line) => {
    const words = line.replace(/\([^)]*\)/g, '').trim()
      .replaceAll(shownName(source), shownName(source).split(',')[0]); // like in findTriggers
    const match = joinLists(words).match(pattern);
    return match ? [{ source, match }] : [];
  }));
}

function queueTheirs(source, text) {
  logEvent(`${players[source.player]}'s ${source.name} triggered: ${shorten(text, LOG_LENGTH)}`);
  queueTrigger(source, capitalize(text), null); // what it does is up to them
}

function theirsOnCast(card, spell) {
  for (const { source, match: [, subject, effect] } of theirTriggers(THEIR_CAST)) {
    if (fitsCastCount(card, spell, subject, source) === false) continue;
    const text = applyCastConditions(effect, card);
    if (text) queueTheirs(source, text);
  }
}

function theirsOnPlay(card) {
  for (const { source, match: [, subject, effect] } of theirTriggers(THEIR_LAND)) {
    if (fitsCast(card, card, subject, source) !== false) queueTheirs(source, effect);
  }
}

// before is how many cards were already drawn this turn.
function theirsOnDraw(amount, before) {
  const isDrawStep = turn > 0 && turnOwner === 0 && PHASES[phase] === 'Draw';
  const hasFirst = isDrawStep && drawStepTurn !== turn; // Orcish Bowmasters leaves that one out
  if (isDrawStep) drawStepTurn = turn;
  for (const { source, match: [, words, effect] } of theirTriggers(THEIR_DRAW)) {
    const nth = ORDINALS.indexOf(words.match(/^their (\w+) card each turn$/i)?.[1].toLowerCase()) + 1;
    let times = 1; // "one or more cards", or something unclear
    if (nth) times = before < nth && before + amount >= nth ? 1 : 0;
    else if (/^a card$/i.test(words)) times = amount;
    else if (EXCEPT_FIRST.test(words)) times = amount - (hasFirst ? 1 : 0);
    for (let i = 0; i < times; i++) queueTheirs(source, effect);
  }
}

// What their words for a card mean for one of yours, or null if it can't be yours.
function yourSideOf(subject, source) {
  const words = subject.replace(/ (?:an opponent|your opponents|opponents|another player|a player) controls?\b/i, '');
  if (/\byour?\b/i.test(words)) return null;
  if (isAboutItself(words, shownName(source)) && !/ or another\b/i.test(words)) return null;
  return words;
}

function theirsOnEnter(entered) {
  for (const { source, match: [, subject, rest, effect] } of theirTriggers(ENTERS_TRIGGER)) {
    const words = yourSideOf(subject, source);
    const how = rest.replace(/^\s*(?:the battlefield )?under an opponent's control\b/i, '').trim();
    if (words === null || /\byour\b/i.test(how)) continue;
    const found = entered.filter((card) => fitsSubject(card, words, source) !== false
      && !(/^tapped$/i.test(how) && !card.tapped) && !(/^untapped$/i.test(how) && card.tapped));
    for (const card of /^one or more\b/i.test(words) ? found.slice(0, 1) : found) {
      const text = applyCastConditions(effect, card);
      if (text) queueTheirs(source, text);
    }
  }
}

function theirsOnDeath(card) {
  for (const { source, match: [, happened, effect] } of theirTriggers(EVENT_TRIGGER)) {
    const subject = happened.match(EVENT_HEADS.dies)?.[1];
    const words = subject && yourSideOf(subject, source);
    if (words && fitsSubject(card, words, source) !== false) queueTheirs(source, effect);
  }
}

// Like "At the beginning of each player's upkeep", in your turn.
function theirsOnPhase() {
  for (const { source, match: [, words, effect] } of theirTriggers(PHASE_TRIGGER)) {
    if (/\byour\b/i.test(words)) continue;
    if (phasesFor(words.replace(/\bopponent/gi, 'player')).includes(phase)) queueTheirs(source, effect);
  }
}

// ---------- What stops you casting ----------

// What a sentence like "Each player can't cast more than one noncreature spell each turn" stops,
// or null if it isn't about that. It's a function that takes { spell, from } and returns why it
// can't be cast, or ''. from is where it's cast from, like in castCard.
function readCastLimit(sentence, source) {
  const own = source.foreign ? source.player : 0;
  let text = sentence.replace(/\.$/, '');
  let when = '';
  const during = text.match(/^during ([^,]+), (.+)$/i);
  if (during) [, when, text] = during;
  else {
    const last = text.match(/^(?!.*\bonly during\b)(.+) during (your turn|(?:their|(?:an|each) opponent's) turns?)$/i);
    if (last) [, text, when] = last;
  }
  const isStopped = (test, why = capitalize(sentence)) => (cast) =>
    ((!when || fitsTurn(when, own) === true) && test(cast) ? why : '');
  const fits = (words, spell) => fitsSubject(spell, `a ${words.trim()} spell`.replace(/\s+/g, ' '), source) === true;
  const fitsWith = (words, condition, spell) => fits(words, spell) && (!condition
    || (/\{X\}/.test(condition) ? Boolean(spell.manaCost?.includes('{X}')) : fitsSubject(spell, `a spell ${condition}`, source) === true));

  const banned = text.match(/^(.*?)\bspells?(?: (with .+))? can't be cast$/i);
  if (banned) return isStopped(({ spell }) => fitsWith(banned[1], banned[2], spell));

  const who = source.foreign ? /^(?:each (?:other )?player|players|each opponent|your opponents|opponents)\b/i : /^(?:each player|players|you)\b/i;
  if (!who.test(text)) return null;
  const rest = text.replace(who, '').trim();
  const most = rest.match(/^can't cast more than (\w+) (.*?)spells? each turn$/i);
  const again = rest.match(/^who (?:has|have) cast an? (.*?)spell this turn can't cast additional /i); // Ethersworn Canonist
  if (most || again) {
    const kind = most ? most[2] : again[1];
    const limit = most ? NUMBER_WORDS[most[1].toLowerCase()] ?? 1 : 1;
    const amount = limit === 1 ? `a ${kind}spell` : `${limit} ${kind}spells`;
    return isStopped(({ spell }) => fits(kind, spell) && spellsThisTurn.filter((cast) => fits(kind, cast.spell)).length >= limit,
      `You've already cast ${amount} this turn.`);
  }
  if (/^can't cast spells from anywhere other than (?:their|your) hands?\b/i.test(rest)) return isStopped(({ from }) => from !== 'hand');
  const places = rest.match(/^can't cast spells from (.+)$/i)?.[1];
  if (places) return isStopped(({ from }) => new RegExp(`\\b${from}`, 'i').test(places));
  if (/^can't cast spells(?: or\b.*)?$/i.test(rest)) return isStopped(() => true);
  const kind = rest.match(/^can't cast (.+?) spells?(?: (with .+))?$/i);
  if (kind) return isStopped(({ spell }) => fitsWith(kind[1], kind[2], spell));
  if (/^can cast spells only any time they could cast a sorcery$/i.test(rest)) {
    return isStopped(() => turn > 0 && !(turnOwner === 0 && PHASES[phase].startsWith('Main') && !stack.length));
  }
  if (/^can cast spells\b.*\bonly during their own turns?$/i.test(rest)) return isStopped(() => turn > 0 && turnOwner !== 0);
  return null;
}

function castLimitsOf(source) {
  return linesOf(source).flatMap((line) => line.replace(/\([^)]*\)/g, '').trim().split(/(?<=\.)\s+/))
    .map((sentence) => readCastLimit(sentence, source)).filter(Boolean);
}

// Asks before casting something a card in play doesn't allow. Yours count too, like your own
// Deafening Silence. What's allowed is still up to the table, so it can go ahead.
function checkCastLimits(card, spell, from, goAhead) {
  const inPlay = cards.filter((other) => other !== card && isOnBattlefield(other) && !other.notEntered && !other.given
    && currentFace(other) && !stack.some((item) => item.spellCard === other));
  for (const source of [...worldEffects, ...inPlay]) {
    const why = castLimitsOf(source).map((limit) => limit({ spell, from })).find(Boolean);
    if (!why) continue;
    const whose = source.foreign ? `${players[source.player]}'s ` : '';
    showPrompt(card, `${whose}${source.name}: ${why}`, [
      { label: 'Take it back', run: undo },
      { label: 'Cast it anyway', run: goAhead },
    ], null, false);
    return;
  }
  goAhead();
}

// Whether the app does anything with one of their cards by itself.
function isReadByApp(source) {
  return hasKnownEffect(source) || castLimitsOf(source).length > 0
    || theirTriggers(/^/).some((other) => other.source === source
      && ([THEIR_CAST, THEIR_LAND, THEIR_DRAW].some((pattern) => pattern.test(other.match.input))
        || yourSideOf(other.match.input.match(ENTERS_TRIGGER)?.[1] ?? 'your', source) !== null
        || yourSideOf(other.match.input.match(EVENT_TRIGGER)?.[1].match(EVENT_HEADS.dies)?.[1] ?? 'your', source) !== null
        || /\b(?:each|every)\b/i.test(other.match.input.match(PHASE_TRIGGER)?.[1] ?? '')));
}
