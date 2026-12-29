// What happens when a card enters: "When this creature enters, ..." abilities, counters
// it enters with, and clones. Anything the app can't do is shown as a reminder.
// Uses functions from app.js, effects.js, untap.js, look.js, tokens.js, counters.js and
// soulbond.js.

const WAIT_MS = 150;
const REMINDER_MS = 9000;
const ANSWER_LENGTH = 60; // of a button's text

// ---------- One thing at a time ----------

const waiting = []; // { card, run }, in order
let isWaiting = false;

function isBusy() {
  return Boolean(shuffling || search || look || promptCard || picking || pairing || exchanging);
}

// A token that died is gone, but what it triggered still happens.
function isAround(card) {
  return cards.includes(card) || Boolean(card.hasLeft);
}

// Runs this once every question, search and look before it is finished. It's skipped if
// the card is gone by then.
async function whenFree(card, run) {
  waiting.push({ card, run });
  if (isWaiting) return;
  isWaiting = true;
  try {
    await null; // lets a soulbond question, asked at the same moment, go first
    while (waiting.length) {
      if (isBusy()) {
        await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
        continue;
      }
      const next = waiting.shift();
      cancelUntaps = false;
      isRunningEffect = true; // see undo.js
      try {
        if (isAround(next.card)) await next.run();
      } finally {
        isRunningEffect = false;
      }
    }
  } finally {
    isWaiting = false;
  }
}

// ---------- Reminders ----------

const reminders = new Map(); // card -> { note, text, times }

// Shows a trigger's text over its card for a while. Clicking it closes it. If the same one
// is still showing, it says how many times it triggered. With "Resolve all" (see stack.js),
// a card's next trigger is added to it, so neither is missed. stays keeps it until it's closed.
function showReminder(card, newText, stays = false) {
  logEvent(`By hand, ${card.name}: ${newText}`); // see log.js
  const previous = reminders.get(card);
  const text = resolvingAll && previous && !previous.text.includes(newText) ? `${previous.text} ${newText}` : newText;
  const times = previous?.text === text ? previous.times + 1 : 1;
  previous?.note.remove();
  const note = document.createElement('div');
  note.className = 'reminder';
  const title = document.createElement('strong');
  title.textContent = card.name + (times > 1 ? ` \u00d7${times}` : '');
  const words = document.createElement('p');
  showWithSymbols(words, text);
  note.append(title, words);
  homes.set(note, { // see boxes.js
    left: clamp(card.x + CARD_WIDTH / 2 - 120, 10, PLAYMAT_WIDTH - 250),
    top: clamp(card.y + 30, 60, 520),
  });
  const close = () => {
    note.remove();
    if (reminders.get(card)?.note === note) reminders.delete(card);
    arrangeBoxes();
  };
  note.addEventListener('click', close);
  if (!stays) setTimeout(close, REMINDER_MS);
  reminders.set(card, { note, text, times });
  playmat.append(note);
  arrangeBoxes();
}

function shorten(text, length) {
  return text.length > length ? `${text.slice(0, length)}...` : text;
}

// ---------- Amounts ----------

// Reads "two", or "a" with "for each creature you control" after it. isSure is false if
// the player has to check it.
function readAmount(word, rest, card) {
  const known = NUMBER_WORDS[word.toLowerCase()] ?? (/^\d+$/.test(word) ? Number(word) : null);
  if (/\bfor each time (?:it|he|she|they|this \w+) was kicked\b/i.test(rest)) {
    return { amount: (known ?? 1) * timesKicked(card), isSure: true };
  }
  // X in its mana cost is what was paid, or 0 if it wasn't cast.
  if (/^X$/i.test(word) && !/\bwhere X is\b/i.test(rest) && currentFace(card)?.manaCost?.includes('{X}')) {
    return { amount: (card.castFrom && card.castX) || 0, isSure: true };
  }
  if (!/\bfor each\b|\bequal to\b|\bwhere X is\b/i.test(rest)) return { amount: known ?? 1, isSure: known !== null };
  const own = countOwnCounters(rest, card); // see mana.js
  if (own !== null) return { amount: (known ?? 1) * own, isSure: true };
  const counted = countAmount(rest, card, null, currentBoard());
  return { amount: (known ?? 1) * (counted?.amount ?? 1), isSure: Boolean(counted && !counted.isGuess) };
}

function withAmount(card, question, { amount, isSure }, run) {
  if (isSure) {
    if (amount) run(amount);
  } else showPrompt(card, `${card.name}: ${question}`, [{ label: 'Continue', run }], amount);
}

// ---------- Each kind of effect ----------

// Each reader takes the words after "When this creature enters," and returns null, or
// { start, part, run }: where it is in the text, the words it covers, and what to do.

function readDraw(text, card) {
  const match = text.match(/\bdraws? (?:(\w+|that many) )?cards?\b((?: for each| equal to) [^.,]+)?/i);
  if (!match || !readDrawRule(text, card)) return null;
  const before = text.slice(0, match.index);
  if (/\b(?:opponent|player|controller|they)(?: may)? $/i.test(before) && !/\beach player $/i.test(before)) return null;
  return {
    start: match.index,
    part: match[0],
    run: () => withAmount(card, 'draw how many cards?', readAmount(match[1] ?? 'X', match[2] ?? '', card),
      (amount) => drawCards(`${card.name}: drew`, amount)),
  };
}

// Cards in play that fit words like "another target creature you control".
function cardsInPlay(subject, source, isOther) {
  const isClear = isClearSubject(subject);
  return cards.filter((card) => isOnBattlefield(card) && currentFace(card) && !(isOther && card === source)
    && (!isClear || isOneOf(card, subjectWords(subject).join(' '), source)));
}

// it is the card that words like "it" and "that creature" mean, for triggers.js.
function readCounters(text, card, name, it = card) {
  const match = text.match(/\bput (a number of|\w+) (?:additional )?((?:first|double) strike|\S+) counters? on ([^.,;]+)([^.;]*)/i);
  if (!match || !COUNTER_NAMES.includes(match[2].toLowerCase())) return null;
  const [part, word, counterName, place, after] = match;
  const rest = after.replace(/,? then\b.*$/i, ''); // like The One Ring's draw
  const counter = counterName.toLowerCase();
  const add = (run) => ({
    start: match.index,
    part,
    run: () => withAmount(card, `how many ${counter} counters?`, readAmount(word, `${place}${rest}`, card), run),
  });

  const isSelf = /^this \w+/i.test(place) || place.toLowerCase().startsWith(name.split(',')[0].toLowerCase());
  if (isSelf) return add((amount) => putCounters(card, counter, amount));
  const isIt = (/^(?:it|him|her)\b/i.test(place) || (it !== card && /^that (?:creature|permanent|token|land|artifact)\b/i.test(place)))
    && !/\btarget\b/i.test(text.slice(0, match.index));
  if (isIt) return add((amount) => { if (cards.includes(it)) putCounters(it, counter, amount); });
  if (/\bopponent|\bdon't control/i.test(place)) return null; // the app can't see those

  const each = place.match(/^each (other )?(.+?) you control/i);
  if (each && isClearSubject(each[2])) {
    return add((amount) => cardsInPlay(each[2], card, Boolean(each[1]))
      .forEach((other) => putCounters(other, counter, amount)));
  }
  const target = place.match(/^(?:each of )?((?:[\w-]+ ){0,4}?)target (.+)/i);
  if (!target) return null;
  return add((amount) => {
    const put = (other) => putCounters(other, counter, amount);
    if (useChosenTargets(card, target[2], put)) return; // see targets.js
    pickCards(card, cardsInPlay(trimSubject(target[2]), card, /\bother|\banother/i.test(target[1])),
      readTargetCount(target[1]), `for ${amount} ${counter} counter${amount === 1 ? '' : 's'}`, put);
  });
}

function readEarthbend(text, card) {
  const match = text.match(/\bearthbend (\w+)/i);
  return match && {
    start: match.index,
    part: match[0],
    run: () => withAmount(card, 'earthbend how much?', readAmount(match[1], '', card), (amount) =>
      pickCards(card, cardsInPlay('land', card, false), 1, `to earthbend ${amount}`, (land) => earthbend(land, amount))),
  };
}

function readUntap(text, card, name, it = card) {
  const own = text.match(/\buntap (?:it|that (?:creature|permanent|land))\b/i);
  if (own && (it !== card || own.index === 0)) {
    return { start: own.index, part: own[0], run: () => { if (cards.includes(it) && it.tapped) untapCard(it); } };
  }
  const rule = readUntapRule(text, card);
  const match = text.match(/\b(?:tap or )?untap [^.]+/i);
  return rule && match && { start: match.index, part: match[0], run: () => useUntapRule(card, rule) };
}

// "Return target card from your graveyard to your hand", or "to the battlefield". "All land
// cards", like Lumra's, come back without asking.
function readReturn(text, card) {
  const match = text.match(/\b(?:return|put) ((?:[\w-]+ ){0,4}?)(target|an?|all) ((?:[\w/,-]+ )*?)cards?((?: with| named) [^.]*?)? from (?:your|a) graveyard (?:on)?to (your hand|the battlefield)( tapped)?/i);
  if (!match) return null;
  const [part, count, which, kind, condition = '', place, tapped] = match;
  const isAll = /^all$/i.test(which);
  if (isAll && condition) return null; // the app might read it wrongly
  const { canFind } = readRequirements([`a ${kind}card${condition}`]);
  const isHand = /hand/i.test(place);

  const findCards = () => cards.filter((other) => other.pile === 'graveyard' && other !== card && canFind(other.data));
  if (isAll) {
    return { start: match.index, part, run: () => findCards().forEach((other) => returnCard(other, isHand, Boolean(tapped))) };
  }
  const ask = (left) => {
    const found = findCards();
    if (!left || !found.length) return;
    showPrompt(card, `${card.name}: return which card?`, found.sort((a, b) => a.name.localeCompare(b.name)).map((other) => ({
      label: other.name,
      run: () => {
        returnCard(other, isHand, Boolean(tapped));
        ask(left - 1);
      },
    })));
  };
  return { start: match.index, part, run: () => ask(readTargetCount(count)) };
}

// "Return it to the battlefield", for a card in the graveyard or exile, like one that died.
function readReturnIt(text, card, name, it = card) {
  const match = text.match(/\breturn (?:it|him|her|that card|this card)(?: from your graveyard)? to (the battlefield|(?:its|their) owner's hand|your hand)( tapped)?([^.]*)/i);
  if (!match || !it.pile || EXILES_AND_RETURNS.test(text)) return null;
  const isHand = /hand/i.test(match[1]);
  const counter = match[3].match(/\bwith an? (\S+) counter on (?:it|him|her)\b/i)?.[1].toLowerCase();
  return {
    start: match.index,
    part: match[0],
    run: () => {
      if (!it.pile || !cards.includes(it)) return;
      returnCard(it, isHand, Boolean(match[2]));
      if (counter && COUNTER_NAMES.includes(counter)) putCounters(it, counter, 1);
    },
  };
}

// "Exile Jace, then return him to the battlefield transformed".
const EXILES_AND_RETURNS = /\bexile ([^.,]+?), then return (?:it|him|her) to the battlefield( transformed)?[^.]*/i;

function readBlinkItself(text, card, name) {
  const match = text.match(EXILES_AND_RETURNS);
  if (!match || !isAboutItself(match[1], name)) return null;
  return {
    start: match.index,
    part: match[0],
    ...(/\b(?:if|may)\b/i.test(text.slice(0, match.index)) && { isAsked: true }),
    run: () => blinkCard(card, { isFlipped: Boolean(match[2]) }), // see soulbond.js
  };
}

// "Return target nonland permanent to its owner's hand", for an activated ability. Done is for
// another player's.
function readBounce(text, card) {
  const match = text.match(/\breturn ((?:[\w-]+ ){0,4}?)target ([^.]+?) to (?:its|their) owners?'s? hands?\b/i);
  if (!match || /\b(?:cards?|spells?)\b|\bopponent|\bdon't control/i.test(match[2])) return null;
  return {
    start: match.index,
    part: match[0],
    run: () => pickCards(card, cardsInPlay(trimSubject(match[2]), card, /\b(?:another|other)\b/i.test(match[1])), readTargetCount(match[1]),
      "to return to hand. Done if it's another player's", (other) => returnCard(other, true, false)),
  };
}

function returnCard(card, isHand, isTapped) {
  if (isHand && !handWindow) {
    announce('Open the hand window first');
    return;
  }
  raise(card);
  dropCard(card, isHand ? { zone: 'hand', x: handWidth(), y: HAND_TOP } : { zone: 'playmat', x: freeSpot(TUTOR_Y), y: TUTOR_Y });
  if (!isHand) card.tapped = isTapped;
  endDrag(card);
  announce(`${card.name} returned to ${isHand ? 'hand' : 'the battlefield'}`);
  if (!isHand) cardsEntered([card]);
}

function readMana(text, card) {
  const parts = readSpellMana(text, cards.filter((other) => other.pile === 'graveyard').length);
  // Birgi's mana stays until end of turn.
  const match = text.match(/\badd [^.]+(\. Until end of turn, you don't lose this mana[^.]*)?/i);
  return parts.length && match
    ? { start: match.index, part: match[0], run: () => addSpellMana(card, parts, Boolean(match[1]), () => {}) } : null;
}

// ---------- Tokens ----------

// The card's tokens that fit words like "1/1 green Saproling creature".
function matchingTokens(tokens, words) {
  const size = words.match(/\b(\w+)\/(\w+)\b/);
  const fits = tokens.filter((token) => {
    const names = [...token.name.split(/\s+/), ...(token.typeLine.split(' \u2014 ')[1] || '').split(/\s+/)];
    return names.some((name) => name && new RegExp(`\\b${name.replace(/[^\p{L}\p{N}]/gu, '.')}\\b`, 'i').test(words))
      && (!size || /X/i.test(size[0]) || (token.power === size[1] && token.toughness === size[2]));
  });
  const kinds = new Map(fits.map((token) => [[token.name, token.power, token.toughness, token.text].join('|'), token]));
  return [...kinds.values()];
}

function readTokens(text, card) {
  const match = text.match(/\bcreate (that many|a number of|\w+) ((?:(?!\btokens?\b).)*)\btokens?\b(?! that's a copy| that are copies)([^.]*)/i)
    ?? text.match(/\b(investigate)()()\b/i);
  const ids = [...new Set(card.data.tokens || [])];
  if (!match || !ids.length) return null;
  const isClue = /^investigate$/i.test(match[1]);
  const words = isClue ? 'Clue' : match[2];
  const isForEach = /\bfor each opponent, $/i.test(text.slice(0, match.index));
  const isTapped = /\btapped\b/i.test(`${words} ${match[3]}`);

  return {
    start: match.index,
    part: match[0],
    run: async () => {
      let tokens;
      try {
        tokens = matchingTokens(await loadTokens(ids), words);
      } catch (error) {
        announce(errorMessage(error));
        return;
      }
      if (!isAround(card)) return;
      if (!tokens.length) {
        showReminder(card, text);
        return;
      }
      const make = (token) => withAmount(card, `create how many ${token.name} tokens?`,
        isForEach ? { amount: opponentCount, isSure: false } : readAmount(isClue ? 'a' : match[1], match[3], card),
        (amount) => createTokens(card, token, amount, { token: true, tapped: isTapped })); // see copies.js
      if (tokens.length === 1) make(tokens[0]);
      else {
        showPrompt(card, `${card.name}: create which token?`, tokens.map((token) => ({
          label: [token.name, token.power && `${token.power}/${token.toughness}`].filter(Boolean).join(' '),
          run: () => make(token),
        })));
      }
    },
  };
}

// ---------- Clones and swaps ----------

let enteringCopy = null; // a clone whose choice is still to come

// The T menu's search, for cards other players control.
function findTheirCard(card) {
  openTokenMenu(card);
  window.focus();
  tokenSearch.focus();
}

// "You may have this creature enter as a copy of any creature on the battlefield".
function readClone(line) {
  const match = line.match(/\bhave [^.]+? enter(?: tapped)? as a copy of (?:any|an?|another) ([^,.]*?)(?: (on the battlefield|you control|an opponent controls))\b/i);
  return match && { subject: trimSubject(match[1]), isTheirs: /opponent/i.test(match[2]) };
}

function askWhatToCopy(card, { subject, isTheirs }) {
  const choose = (data) => {
    enteringCopy = card;
    becomeCard(card, data); // then its own enter abilities happen
  };
  pickCards(card, isTheirs ? [] : cardsInPlay(subject, card, true), 1, 'to copy', (other) => choose(printedData(other.data)), {
    label: "Another player's card",
    run: () => {
      findTheirCard(card);
      enteringCopy = card;
    },
  });
}

// ---------- Reading a card ----------

function isAboutItself(subject, name) {
  const words = subject.toLowerCase().replace(/ or another\b.*$/, '');
  return /^this \w+$/.test(words) || name.toLowerCase().startsWith(words);
}

// Conditions on how the card got here, like "if you cast it from your hand". Others, like
// casting it from the graveyard, are left for the player to check.
const CAST_CONDITION = /\bif (?:you cast (?:it|him|her|them)|(?:it|he|she|they|this \w+) (was|were|wasn't|weren't) cast)( from your hand| from anywhere other than your hand|(?: during| using) [^,.]+)?(?=,| and |\.|$)(, | and )?/i;

// The same for extra costs: which one in card.extraCosts counts for each word.
const KICKED_CONDITION = /\bif [^,.]+? (was|wasn't) (kicked|bargained|promised)(?=,|\.|$)(?:, )?/i;
const timesPaid = {
  kicked: timesKicked,
  bargained: (card) => card.extraCosts.bargain || 0,
  promised: (card) => card.extraCosts.gift || 0,
};
// "If {G}{G} was spent to cast it" is left to check, but can't be true if it wasn't cast.
const SPENT_CONDITION = /\bif (?!no\b)[^,.]*\bspent to cast\b/i;

// Leaves out the conditions that are met. From one that isn't, the rest doesn't happen.
// card.castFrom is 'hand', 'command' or 'library', or null if the card wasn't cast.
function applyCastConditions(text, card) {
  const { castFrom } = card;
  const kept = [];
  for (const fullSentence of text.split(/(?<=\.)\s+/)) {
    let sentence = fullSentence;
    const kicked = sentence.match(KICKED_CONDITION);
    if (kicked) {
      if ((kicked[1].toLowerCase() === 'was') !== timesPaid[kicked[2].toLowerCase()](card) > 0) {
        if (!kept.length) break;
        continue; // the rest doesn't need it
      }
      sentence = sentence.replace(kicked[0], '').replace(/ +\.$/, '.');
    }
    if (!castFrom && SPENT_CONDITION.test(sentence)) break;
    const free = sentence.match(/^if no mana was spent to cast (?:it|that spell|them), /i)?.[0]; // Vexing Bauble
    if (free) {
      if (castFrom && card.paidMana) break;
      sentence = sentence.slice(free.length);
    }
    const match = sentence.match(CAST_CONDITION);
    if (!match) {
      kept.push(sentence);
      continue;
    }
    const [whole, verb = '', where = '', joint] = match;
    let isMet = Boolean(castFrom);
    if (/n't$/i.test(verb)) isMet = !castFrom;
    else if (/^ from your hand/i.test(where)) isMet = castFrom === 'hand';
    else if (/^ from anywhere/i.test(where)) isMet = Boolean(castFrom) && castFrom !== 'hand';
    if (!isMet) break;
    const isUnsure = /^ (?:during|using)/i.test(where);
    kept.push(isUnsure ? sentence : sentence.replace(whole, joint === ' and ' ? 'if ' : '').replace(/ +\.$/, '.'));
  }
  return kept.join(' ');
}

// The words after "When this creature enters,", each with any choices listed below it.
function readEnterTriggers(lines, name, isTapped = false) {
  return lines.flatMap((line, i) => {
    const match = line.match(/^(?:[^".]*? \u2014 )?when(?:ever)? (.+?) enters\b([^,]*), (.+)$/i);
    if (!match || !isAboutItself(match[1], name)) return [];
    if (/^ untapped\b/i.test(match[2]) && isTapped) return []; // like Mystic Sanctuary's
    const after = lines.slice(i + 1);
    const end = after.findIndex((other) => !other.startsWith('\u2022'));
    return [{ text: match[3], modes: after.slice(0, end === -1 ? undefined : end) }];
  });
}

// Everything the app can do for this text, in order. Searches and looks cover the
// rest of the text too.
function readEnterActions(fullText, card, name, it) {
  const text = fullText.replace(/"[^"]*"/g, '');
  const style = searchStyle(text);
  if (style) return [{ start: 0, part: text, isAsked: style === 'ask', run: () => searchWith(card, text) }];
  if (readLookRule(text, card)) {
    // "Scry 1 and create a Treasure token"
    const others = /\blook at the top\b|\bif\b|\bfor each\b/i.test(text) ? []
      : [readCounters, readTokens].map((read) => read(text, card, name, it)).filter(Boolean);
    return [...others, {
      start: text.search(/\blook at the top\b|\bscry\b|\bsurveil\b/i),
      part: text.replace(/[^.]*\bwin the game\b.*$/i, ''),
      run: () => {
        if (handWindow) startLook(card, text, readLookRule(text, card)); // counts X again
        else announce('Open the hand window first');
      },
    }].sort((a, b) => a.start - b.start);
  }
  return [readDraw, readCounters, readEarthbend, readUntap, readReturn, readReturnIt, readBlink, readBlinkItself, readMana, readTokens, readCopy, readCastCopy, readExtraLands, readImpulse, readMill]
    .map((read) => read(text, card, name, it)).filter(Boolean)
    .sort((a, b) => a.start - b.start);
}

// The parts of an activated ability or a spell that nothing else does, as { start, part, run }.
function readOtherEffects(fullText, card) {
  const text = fullText.replace(/\([^)]*\)|"[^"]*"/g, '')
    .replace(/(?:^|(?<=\.\s))(?:when|whenever|at the beginning)\b[^.]*\.?/gi, ''); // happens later
  const isSpell = Boolean(spellBeingUsed(card)); // see soulbond.js
  const itself = BLINKS_ITSELF.test(text) ? [] : [readBlinkItself]; // that one is done in abilities.js
  return [readCounters, readEarthbend, readReturn, readBlink, ...itself, readTokens, readCopy, readCastCopy, readExtraLands, ...(isSpell ? [] : [readImpulse, readMill, readBounce])]
    .map((read) => read(text, card, shownName(card), card)).filter(Boolean)
    // "Put a +1/+1 counter on it" is about the spell's target, like Essence Flux's.
    .filter(({ part }) => !(isSpell && /^put\b.*\bcounters? on (?:it|him|her)\b/i.test(part)))
    .sort((a, b) => a.start - b.start)
    // Asks first if it depends on something.
    .map((action) => {
      const before = text.slice(0, action.start);
      const after = text.slice(action.start + action.part.length);
      const isAsked = /^\s*(?:\u2022|\+)|\bif\b|\bmay\b/i.test(before) || /^ (?:if|unless)\b/i.test(after);
      return isAsked ? { run: () => showPrompt(card, `${card.name}: ${shorten(action.part, 160)}`, [{ label: 'Do it', run: action.run }]) } : { run: action.run };
    });
}

// Words that mean something still has to be done by hand.
const LEFT_TO_DO = /\b(?:add|amass|copy|counters?|create|damage|destroy|discard|draws?|each|exchange|exile|fights?|gains?|gets?|loses?|mills?|opponents?|put|return|reveal|sacrifice|taps?|target|tokens?|win)\b/i;

function useEnterText(card, text, name, it = card) {
  const actions = readEnterActions(text, card, name, it);
  const left = actions.reduce((rest, { part }) => rest.replace(part, ''), text.replace(/"[^"]*"/g, ''));
  if (!actions.length || LEFT_TO_DO.test(left)) showReminder(card, capitalize(text));
  if (!actions.length) {
    offerDamage(card, text, it); // for cards like Curiosity, see triggers.js
    return;
  }

  const runAll = () => actions.forEach(({ run }) => whenFree(card, run));
  // Asks first if it's optional or depends on something. Choosing a target can be
  // skipped anyway, so those don't ask twice.
  const before = text.slice(0, actions[0].start);
  const isAsked = actions[0].isAsked ?? (/\bif\b/i.test(before)
    || (/\bmay $/i.test(before) && !/^(?:tap|untap|return|exile)\b/i.test(text.slice(actions[0].start)))
    || /\bmay (?=\S)/i.test(before)
    || /^ (?:if|unless)\b/i.test(text.slice(actions[0].start + actions[0].part.length)));
  if (!isAsked) runAll();
  else whenFree(card, () => showPrompt(card, `${card.name}: ${shorten(text, 160)}`, [{ label: 'Do it', run: runAll }]));
  offerDamage(card, text, it);
}

// Whether something like "there are seven or more cards in your graveyard" is true. It's
// null if the app can't tell.
function meetsCondition(card, words) {
  const inGraveyard = cards.filter((other) => other.pile === 'graveyard').length;
  const least = (count, word) => (NUMBER_WORDS[word.toLowerCase()] ? count >= NUMBER_WORDS[word.toLowerCase()] : null);
  const graveyard = words.match(/^there are (\w+) or more cards in your graveyard$/i);
  if (graveyard) return least(inGraveyard, graveyard[1]);
  const types = words.match(/^there are (\w+) or more card types among cards in your graveyard$/i);
  if (types) return least(cardTypesInGraveyard(), types[1]);
  const none = words.match(/^there are no (\S+) counters on this \w+$/i);
  if (none) return !counterCount(card, none[1]);
  const total = words.match(/^creatures you control have total power (\d+) or greater$/i);
  if (total) {
    const power = cardsInPlay('creature', card, false).reduce((sum, other) => sum + (statNow(other, 'power') ?? 0), 0);
    return power >= Number(total[1]) || (isPowerSure() ? false : null);
  }
  const strong = words.match(/^you control an? (.+?) with power (\d+) or greater$/i);
  if (strong && isClearSubject(strong[1])) {
    return cardsInPlay(strong[1], card, false).some((other) => (statNow(other, 'power') ?? 0) >= Number(strong[2]))
      || (isPowerSure() ? false : null);
  }
  return meetsControl(card, words);
}

// The app doesn't count what Equipment, Auras and cards like Glorious Anthem add to power.
function isPowerSure() {
  return !cards.some((card) => isOnBattlefield(card) && (card.attachedTo
    || /\b(?:creatures?|tokens?|[A-Z]\w+s) you control gets? \+/.test(currentFace(card)?.text)));
}

// Whether you control "a Forest or a Plains", "two or fewer other lands" or "three or more
// artifacts". It's null if the app can't tell.
function meetsControl(card, words) {
  const match = words.match(/^you control (?:(\w+) or (more|fewer) )?(.+)$/i);
  if (!match) return null;
  const [, number, direction, subject] = match;
  const kind = subject.replace(/\bother /i, '').split(/\s+/).map(singular).join(' ');
  if (!kind.split(/\s+/).every((word) => /^(?:an?|or)$/i.test(word) || readWord(word))) return null;
  const count = cards.filter((other) => isOnBattlefield(other) && !other.notEntered && currentFace(other)
    && !(other === card && /\bother /i.test(subject)) && isOneOf(other, kind, card)).length;
  if (number && !NUMBER_WORDS[number.toLowerCase()]) return null; // like thirty
  const limit = NUMBER_WORDS[number?.toLowerCase()] ?? 1;
  return direction?.toLowerCase() === 'fewer' ? count <= limit : count >= limit;
}

// "This land enters tapped", with "unless you control two or more basic lands", or
// "you may pay 2 life. If you don't, it enters tapped".
function enterTapped(card, line, name) {
  const tapIt = () => {
    if (!isOnBattlefield(card) || card.tapped) return;
    card.tapped = true;
    settle(card);
    render(card);
    arrangeAttached(card);
  };
  const choice = line.match(/\byou may ([^.]+)\. If you don't, (?:it|this \w+) enters tapped\b/i);
  if (choice) {
    whenFree(card, () => showPrompt(card, `${name}: ${choice[1]}?`, [
      { label: capitalize(choice[1]), run: () => {} },
      { label: 'It enters tapped', run: tapIt },
    ]));
    return;
  }
  const match = line.match(/^([^.,]+?) enters tapped\b(?: with [^.]*?)?(?: unless ([^.]+))?\.?$/i);
  if (!match || !isAboutItself(match[1], name)) return;
  const [, , unless] = match;
  if (!unless) {
    tapIt();
    return;
  }
  if (/^you have two or more opponents$/i.test(unless)) return;
  const isMet = /^it's your first, second, or third turn\b/i.test(unless) ? turn <= 3 : meetsControl(card, unless);
  if (isMet === false) tapIt();
  if (isMet === null) whenFree(card, () => showPrompt(card, `${name} enters tapped unless ${unless}.`, [{ label: 'It enters tapped', run: tapIt }]));
}

// Counters a card enters with, like Wishclaw Talisman's.
function addEnterCounters(card, line, name) {
  const match = applyCastConditions(line, card).match(/^(.+?) enters(?: tapped)? with (a number of|\w+) (?:additional )?(.+?) counters? on (?:it|him|her|them)\b([^.]*)/i);
  if (!match || !(/^(?:it|he|she|they)$/i.test(match[1]) || isAboutItself(match[1], name))) return;
  const counter = match[3].toLowerCase();
  if (!COUNTER_NAMES.includes(counter)) return;
  whenFree(card, () => withAmount(card, `how many ${counter} counters?`, readAmount(match[2], match[4], card),
    (amount) => putCounters(card, counter, amount)));
}

// "You may pay {2}{U}. If you do, ...": pays first, then does the rest.
function askToPayFirst(card, text, modes, name, it) {
  const match = text.match(/^you may pay ((?:\{[^}]+\})+)([^.]*)\. (?:if|when) you do, (.+)$/i);
  if (!match || !manaSymbols(match[1]).length) return false;
  const [, cost, , rest] = match;
  const then = capitalize(rest.replace(/ if you (?:don't|didn't)\b.*$/i, ''));
  whenFree(card, () => showPrompt(card, `${card.name}: ${shorten(text, 160)}`, [{
    label: `Pay ${cost}`,
    run: () => payCost(card, { text: '', manaCost: manaSymbols(cost) }, (pay, { x }) => {
      pay();
      useTriggerText(card, x === undefined ? then : then.replace(/(?<!\{)\bX\b/g, x), modes, name, it);
    }),
  }]));
  return true;
}

// "You may exile it. If you do, ...", for a card that died.
function askToExileFirst(card, text, modes, name, it) {
  const rest = text.match(/^you may exile (?:it|him|her|this card)\. if you do, (.+)$/i)?.[1];
  if (!rest || (it.pile !== 'graveyard' && !it.hasLeft)) return false;
  if (it.hasLeft) return true; // a token is already gone, so it can't be exiled
  whenFree(card, () => showPrompt(card, `${card.name}: ${shorten(text, 160)}`, [{
    label: `Exile ${it.name}`,
    run: () => {
      moveToExile(it); // see copies.js
      useTriggerText(card, capitalize(rest), modes, name, it);
    },
  }]));
  return true;
}

// "Sacrifice another permanent", and "You may sacrifice another creature. If you do, ...".
function askToSacrificeFirst(card, text, modes, name, it) {
  const match = text.match(/^(?:you may )?sacrifice (another|an?) ([^.]+?)(?:\. (?:if|when) you do, (.+)|\.?)$/i);
  if (!match || /\b(?:unless|at the beginning|then)\b/i.test(match[2])) return false;
  const [, other, kind, rest] = match;
  whenFree(card, () => pickCards(card, cardsInPlay(trimSubject(kind), card, /^another$/i.test(other)), 1, 'to sacrifice', (chosen) => {
    sacrificeCard(chosen);
    if (rest) useTriggerText(card, capitalize(rest), modes, name, it);
  }));
  return true;
}

// For more than one choice, like Black Market Connections. Asks again after each.
const CHOICES = { 'one or more': 9, 'one or both': 9, 'any number': 9 };

function chooseModes(card, modes, left, name, it) {
  if (!modes.length || !left) return;
  whenFree(card, () => showPrompt(card, `${card.name}: choose`, [
    ...modes.map((mode) => {
      const words = mode.replace(/^\u2022 /, '');
      return {
        label: shorten(words, ANSWER_LENGTH),
        run: () => {
          useEnterText(card, words.replace(/^[^.\u2014]* \u2014 /, ''), name, it);
          chooseModes(card, modes.filter((other) => other !== mode), left - 1, name, it);
        },
      };
    }),
    { label: 'Done', run: () => {} },
  ]));
}

// Does what a trigger says after its first comma, with any choices listed below it.
function useTriggerText(card, text, modes, name, it = card) {
  if (askToPayFirst(card, text, modes, name, it) || askToExileFirst(card, text, modes, name, it)
    || askToSacrificeFirst(card, text, modes, name, it)) return;
  const imprintKind = readImprint(card, text); // see exiled.js
  const choice = text.match(/^choose (.+?) \u2014$/i)?.[1].toLowerCase();
  const most = CHOICES[choice] ?? NUMBER_WORDS[choice?.replace(/^up to /, '')];
  if (imprintKind !== null) {
    whenFree(card, () => askToImprint(card, imprintKind));
  } else if (/\bexchange control of this \w+ and\b/i.test(text)) {
    whenFree(card, () => findTheirCard(card)); // the T menu has the swap button
  } else if (modes.length && most > 1) chooseModes(card, modes, most, name, it);
  else if (modes.length && /^choose (?:up to )?one \u2014$/i.test(text)) {
    whenFree(card, () => showPrompt(card, `${card.name}: choose one`, modes.map((mode) => {
      const words = mode.replace(/^\u2022 /, '');
      return { label: shorten(words, ANSWER_LENGTH), run: () => useEnterText(card, words, name, it) };
    })));
  } else if (modes.length) showReminder(card, [capitalize(text), ...modes].join(' '));
  else useEnterText(card, text, name, it);
}

// Gemstone Caverns: "you may begin the game with it on the battlefield with a luck counter".
function askToBeginWith(card, line, name) {
  const match = line.match(/^if this card is in your opening hand\b.*\bbegin the game with [^.]* with an? (\S+) counter on it\.\s*(.*)$/i);
  if (!match || turn) return;
  whenFree(card, () => showPrompt(card, `Begin the game with ${name}?`, [
    {
      label: `Yes, with a ${match[1]} counter`,
      run: () => {
        putCounters(card, match[1].toLowerCase(), 1);
        if (match[2]) showReminder(card, match[2].replace(/^if you do, /i, '').replace(/^./, (first) => first.toUpperCase()));
      },
    },
    { label: 'No, just play it', run: () => {} },
  ]));
}

// Runs for every card that enters the battlefield, however it got there.
function useEnterAbilities(card) {
  const face = currentFace(card);
  if (!face || !isOnBattlefield(card)) return;
  startLoyalty(card); // see counters.js
  const name = shownName(card); // see triggers.js
  const lines = face.text.replace(/\([^)]*\)/g, '').split('\n').map((line) => line.trim());

  const clone = lines.map(readClone).find(Boolean);
  if (clone) {
    whenFree(card, () => askWhatToCopy(card, clone));
    return;
  }
  if (exchangesFirst(card)) { // see textbox.js
    whenFree(card, () => askToExchange(card));
    return;
  }
  // Body Double copies a card in a graveyard, which has to be found with T.
  const otherClone = lines.find((line) => /\benter(?: tapped)? as a copy of\b/i.test(line));
  if (otherClone) showReminder(card, otherClone);
  if (!card.tapped) lines.forEach((line) => enterTapped(card, line, name));
  lines.forEach((line) => addEnterCounters(card, line, name));
  addModularCounters(card); // see counters.js
  startSaga(card); // see sagas.js
  if (/\btriggered ability of [^.]* of the chosen type triggers\b/i.test(face.text)) whenFree(card, () => askForType(card)); // see events.js
  lines.forEach((line) => askToBeginWith(card, line, name));
  makeExtraCopies(card); // see extras.js
  for (const { text: fullText, modes } of readEnterTriggers(lines, name, card.tapped)) {
    const met = applyCastConditions(fullText, card);
    const text = met && applyStateCondition(met, card); // see events.js
    if (text) queueTriggered(card, card, [text, ...modes].join(' '), () => useTriggerText(card, text, modes, name), { kind: 'enters', card }, { watcher: card, text, modes, it: card });
  }
}
