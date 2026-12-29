// Triggers from the turn's steps, and from cards dying, leaving, attacking, being tapped,
// sacrificed, discarded or drawn, for cards in play. Also effects that wait for a later
// step, and cards that make triggers happen again, like Yarok.
// Uses functions from app.js, abilities.js, counters.js, enter.js, sagas.js, stack.js,
// triggers.js and turns.js.

const PHASE_TRIGGER = /^(?:[^".\u2022]*? \u2014 )?at the beginning of ([^,]+), (.+)$/i;
// The parts are what happens, and what it does.
const EVENT_TRIGGER = /^(?:[^".\u2022]*? \u2014 )?when(?:ever)? ([^,]+), (.+)$/i;
// For each kind, which card it's about, and anything else that has to be true.
const EVENT_HEADS = {
  dies: /^(.+?) (?:dies?|(?:is|are) put into (?:a|your) graveyard from the battlefield)\b(.*)$/i,
  leaves: /^(.+?) leaves? the battlefield\b(.*)$/i,
  exiled: /^(.+?) (?:is|are) exiled from the battlefield\b(.*)$/i,
  intoGraveyard: /^(.+?) (?:is|are) put into your graveyard from anywhere\b(.*)$/i,
  milled: /^(.+?) (?:is|are) put into your graveyard from your library\b(.*)$/i,
  leavesGraveyard: /^(.+?) leaves? your graveyard\b(.*)$/i,
  attacks: /^(.+?) attacks?\b(.*)$/i,
  tapped: /^(.+?) becomes? tapped\b(.*)$/i,
  sacrificed: /^(?:you|a player) sacrifices? (.+?)( during your turn)?$/i,
  discarded: /^you discard (.+)$/i,
  created: /^you create (.+)$/i,
};
const DRAW_HEAD = /^(?:you|a player) draws? (.+)$/i;
const COUNTER_HEAD = /^(?:you put )?(?:one or more|an?) (?:(\S+) )?counters?(?: (?:are|is) put)? on (.+)$/i;

// ---------- Later in the turn ----------

const PAYS_LATER = /^pay ((?:\{[^}]+\})+)/i;
let laterEffects = []; // for a step still to come, as { phase, card, text, run }
let furthestPhase = 0; // so going back and forward again doesn't trigger anything twice
let attackedAlready = new Set(); // "Whenever you attack" lines that triggered this combat
let drawnThisTurn = 0;

function resetEvents() {
  laterEffects = [];
  furthestPhase = 0;
  attackedAlready.clear();
  drawnThisTurn = 0;
  drawStepTurn = 0; // see theirs.js
  playerDraws = {}; // see draws.js
}

function doLater(phaseName, card, text, run) {
  laterEffects.push({ phase: PHASES.indexOf(phaseName), card, text, run });
}

// Which of the phases words like "each of your main phases" mean. None for opponents' turns.
function phasesFor(words) {
  const kinds = [
    [/\bopponent/i, []], [/\bupkeep\b/i, ['Upkeep']], [/\bdraw step\b/i, ['Draw']],
    [/\b(?:first|precombat) main\b/i, ['Main 1']], [/\b(?:second|postcombat) main\b/i, ['Main 2']],
    [/\bmain phases?\b/i, ['Main 1', 'Main 2']], [/\bcombat\b/i, ['Combat']], [/\bend step\b/i, ['End step']],
  ];
  return (kinds.find(([pattern]) => pattern.test(words))?.[1] ?? []).map((name) => PHASES.indexOf(name));
}

function phaseTriggers(wanted) {
  return findTriggers(PHASE_TRIGGER).filter(({ match }) => phasesFor(match[1]).includes(wanted));
}

function startLaterEffects(wanted) {
  const due = laterEffects.filter((later) => later.phase === wanted);
  laterEffects = laterEffects.filter((later) => later.phase !== wanted);
  for (const { card, text, run } of due) {
    // A Pact stays on show until it's paid for or clicked, as forgetting it loses the game.
    if (PAYS_LATER.test(text)) showReminder(card, capitalize(text), true); // see enter.js
    queueTrigger(card, text, run);
  }
}

// Runs when a phase starts.
function triggerOnPhase() {
  attackedAlready.clear();
  const now = turn * PHASES.length + phase;
  if (!turn || now <= furthestPhase) return;
  furthestPhase = now;
  startLaterEffects(phase);
  theirsOnPhase(); // see theirs.js
  if (PHASES[phase] === 'Main 1') addLoreCounters(); // see sagas.js
  phaseTriggers(phase).forEach((trigger) => startTrigger(trigger, trigger.match[2], trigger.watcher, true));
}

// Next turn can skip phases, but not an end step where something happens.
function isEndStepNeeded() {
  const endStep = PHASES.indexOf('End step');
  return turn > 0 && phase < endStep && turn * PHASES.length + endStep > furthestPhase
    && (laterEffects.some((later) => later.phase === endStep)
      || phaseTriggers(endStep).some(({ watcher, match }) => applyStateCondition(match[2], watcher) !== null));
}

// "At the beginning of your next upkeep, pay {3}{U}{U}", like Pact of Negation's, and
// "Sacrifice it at the beginning of the next end step". Token copies do theirs in copies.js.
function readLaterEffects(card, face) {
  for (const { line } of spellLines(face.text)) {
    const upkeep = line.match(/^at the beginning of your next upkeep, (.+)$/i)?.[1];
    if (upkeep) doLater('Upkeep', card, upkeep, () => askToPayPact(card, upkeep));
    const end = !COPIES.test(line) && line.split(/(?<=\.)\s+/)
      .find((sentence) => /\bat the beginning of the next end step\b/i.test(sentence) && !/^•/.test(sentence));
    if (end) doLater('End step', card, end, () => showReminder(card, end));
  }
}

function askToPayPact(card, text) {
  const cost = text.match(PAYS_LATER)?.[1];
  if (!cost) {
    showReminder(card, capitalize(text));
    return;
  }
  whenFree(card, () => showPrompt(card, `${card.name}: pay for it now?`, [{
    label: `Pay ${cost}`,
    run: () => payCost(card, { text: '', manaCost: manaSymbols(cost) }, (pay) => {
      announce(`${card.name}: paid ${pay()}`);
      reminders.get(card)?.note.click(); // closes it
    }),
  }]));
}

// ---------- Conditions ----------

// "If you control three or more artifacts, ...": the rest if it's true, null if it isn't, or
// everything if the app can't tell.
function applyStateCondition(effect, card) {
  const match = effect.match(/^if ([^,]+), (.+)$/i);
  const isMet = match ? meetsState(card, match[1]) : null;
  if (isMet === null) return effect;
  return isMet ? match[2] : null;
}

function meetsState(card, words) {
  if (/^you control your commander$/i.test(words)) {
    return cards.some((other) => isOnBattlefield(other) && other.data.commandRaise !== undefined);
  }
  if (/ is in the command zone or on the battlefield$/i.test(words)) return true;
  const isTapped = words.match(/^this \w+ is (un)?tapped$/i);
  if (isTapped) return card.tapped !== Boolean(isTapped[1]);
  const counters = words.match(/^(.+?) has (\w+) or more (\S+) counters on it$/i);
  if (counters && isAboutItself(counters[1], shownName(card)) && NUMBER_WORDS[counters[2].toLowerCase()]) {
    return counterCount(card, counters[3]) >= NUMBER_WORDS[counters[2].toLowerCase()];
  }
  return meetsCondition(card, words); // see enter.js
}

// ---------- Happening again ----------

const DOUBLES_ABILITY = /^(?:[^".\u2022]*? \u2014 )?if a triggered ability of (.+?) triggers, (?:that ability|it) triggers an additional time/i;
const DOUBLES_CAUSE = /^(?:[^".\u2022]*? \u2014 )?if (.+?) causes a triggered ability of a permanent you control to trigger, (?:that ability|it) triggers an additional time/i;

// Every card that makes this trigger happen once more. cause is { kind, card }: what
// happened, and the card or spell it happened to.
function findDoublers(watcher, cause = {}) {
  return cards.filter((card) => isOnBattlefield(card) && !card.notEntered && currentFace(card) && !isQuiet(card))
    .flatMap((source) => linesOf(source).filter((line) => {
      const whose = line.match(DOUBLES_ABILITY)?.[1];
      if (whose) return isDoubledBy(watcher, whose, source);
      const why = line.match(DOUBLES_CAUSE)?.[1];
      return Boolean(why) && isDoublingCause(cause, why, source);
    }).map(() => source));
}

function isDoubledBy(watcher, whose, source) {
  if (!currentFace(watcher)) return false;
  const kinds = whose.replace(/ of the chosen type$/i, '');
  if (kinds !== whose && !(source.chosenType && typesOf(currentFace(watcher)).includes(source.chosenType.toLowerCase()))) return false;
  return kinds.split(/ or (?=an?(?:other)? )/i).some((kind) => fitsSubject(watcher, kind, source) === true);
}

function isDoublingCause({ kind, card }, why, source) {
  const patterns = {
    enters: /^(.+?) entering(?: the battlefield)?$/i,
    cast: /^you casting(?: or copying)? (.+)$/i,
    attacks: /^(.+?) attacking$/i,
    dies: /^(.+?) dying$/i,
  };
  const subject = patterns[kind] && why.match(patterns[kind])?.[1];
  return Boolean(subject) && fitsSubject(card, subject, source) === true;
}

// Queues a trigger, and again for each card like Yarok. from is the card shown for it. again
// is how to do it after a refresh, see undo.js.
function queueTriggered(watcher, from, text, run, cause, again = null) {
  if (isQuiet(from) || isRepeating) return; // see triggers.js and loop.js
  logTrigger(from, text, cause); // see log.js
  queueTrigger(from, text, run, again);
  for (const source of findDoublers(watcher, cause)) {
    showManaNotes(source, [{ source, text: 'Triggers again' }]);
    logEvent(`${shownName(from)} triggered again, because of ${shownName(source)}`);
    queueTrigger(from, text, run, again);
  }
}

// Roaming Throne asks for a creature type: the ones most in your deck.
function askForType(card) {
  const deck = gameDeck ? [...gameDeck.commanders, ...gameDeck.library] : cards.map(({ data }) => data);
  const counts = new Map();
  for (const { typeLine } of deck) {
    if (!/\bCreature\b/.test(typeLine)) continue;
    for (const type of (typeLine.split(' \u2014 ')[1] ?? '').split(/\s+/).filter(Boolean)) counts.set(type, (counts.get(type) || 0) + 1);
  }
  const types = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([type]) => type);
  if (!types.length) return;
  showPrompt(card, `${card.name}: which creature type?`, types.map((type) => ({
    label: type,
    run: () => {
      card.chosenType = type;
      announce(`${card.name}: ${type}`);
    },
  })));
}

// ---------- What happens to cards ----------

let startedTogether = new Set(); // so "one or more" only triggers once for several at a time

function isFirstTogether({ watcher, line }) {
  if (!startedTogether.size) Promise.resolve().then(() => startedTogether.clear());
  const key = `${watcher.id} ${line}`;
  if (startedTogether.has(key)) return false;
  startedTogether.add(key);
  return true;
}

// Whether the event's card is the one meant. It's null if the app can't tell.
function fitsEvent(card, subject, watcher) {
  if (/^(?:enchanted|equipped) \w+$/i.test(subject)) return watcher.attachedTo === card;
  const [first, other] = subject.split(/ or (?=another\b)/i);
  if (isAboutItself(first, shownName(watcher))) return card === watcher || (other ? fitsSubject(card, other, watcher) : false);
  return fitsSubject(card, subject, watcher);
}

// The abilities that trigger when this happens to a card, as { trigger, subject, isSure }.
function eventTriggers(kind, card) {
  return findTriggers(EVENT_TRIGGER).flatMap((trigger) => {
    const head = trigger.match[1].match(EVENT_HEADS[kind]);
    if (!head) return [];
    const subject = head[1].replace(/ (?:enters|attacks|blocks|dies)(?: the battlefield)? or$/i, ''); // "enters or dies"
    const fits = fitsEvent(card, subject, trigger.watcher);
    if (fits === false) return [];
    const isClear = /^\s*(?:$|or\b|during your turn$)/i.test(head[2] ?? '');
    return [{ trigger, subject, rest: head[2] ?? '', isSure: Boolean(fits) && isClear }];
  });
}

function startEvents(kind, card, found = eventTriggers(kind, card)) {
  for (const { trigger, subject, isSure } of found) {
    if (/^one or more\b/i.test(subject) && !isFirstTogether(trigger)) continue;
    startTrigger(trigger, trigger.match[2], card, isSure, { cause: { kind, card } });
  }
}

let isSacrificing = false; // while sacrificeCard moves a card, see app.js

// Runs just before a card leaves the battlefield, so its own abilities still see it.
// place is the pile it goes to, or 'hand'.
function cardLeaving(card, place) {
  const face = currentFace(card);
  if (!face || !isOnBattlefield(card) || card.notEntered || isInstantOrSorcery(face)
    || stack.some((item) => item.spellCard === card)) return;
  if (card.token || card.borrowed) card.hasLeft = true; // it's removed, but its triggers still happen
  const left = eventTriggers('leaves', card).filter(({ rest }) => !(/^ without dying/i.test(rest) && place === 'graveyard'))
    .map((found) => (/^ without dying/i.test(found.rest) ? { ...found, isSure: true } : found));
  startEvents('leaves', card, left);
  if (place === 'exile') startEvents('exiled', card);
  if (place !== 'graveyard') return;
  startEvents('dies', card);
  theirsOnDeath(card); // see theirs.js
  triggerRevival(card);
  const sacrificed = eventTriggers('sacrificed', card);
  if (isSacrificing) startEvents('sacrificed', card, sacrificed);
  else if (sacrificed.length) { // it could have been destroyed instead
    whenFree(card, () => showPrompt(card, `Was ${card.name} sacrificed?`, [
      { label: 'Sacrificed', run: () => startEvents('sacrificed', card, sacrificed) },
      { label: 'No', run: () => {} },
    ]));
  }
}

// Undying and persist
function triggerRevival(card) {
  if (card.token || card.borrowed) return;
  const [, keyword] = linesOf(card).join('\n').replace(/\([^)]*\)/g, '').match(/(?:^|, )(undying|persist)\b/im) || [];
  if (!keyword) return;
  const counter = keyword.toLowerCase() === 'undying' ? '+1/+1' : '-1/-1';
  if (counterCount(card, counter)) return;
  queueTriggered(card, card, `${capitalize(keyword)}: return it with a ${counter} counter`, () => {
    if (card.pile !== 'graveyard') return;
    returnCard(card, false, false);
    putCounters(card, counter, 1);
  }, { kind: 'dies', card });
}

function cardIntoGraveyard(card, isFromLibrary) {
  if (card.token) return; // not a card
  startEvents('intoGraveyard', card);
  if (isFromLibrary) startEvents('milled', card);
}

// Every draw. "Your second card each turn" counts in whoever's turn it is.
function cardsDrawn(amount) {
  if (!amount || mulligan) return;
  const before = drawnThisTurn;
  drawnThisTurn += amount;
  cards.forEach(showDraws); // see draws.js
  theirsOnDraw(amount, before); // see theirs.js
  for (const trigger of findTriggers(EVENT_TRIGGER)) {
    const what = trigger.match[1].match(DRAW_HEAD)?.[1];
    if (!what) continue;
    const nth = ORDINALS.indexOf(what.match(/^(?:your|their) (\w+) card each turn$/i)?.[1].toLowerCase()) + 1;
    let times = /^a card$/i.test(what) ? amount : 1;
    if (nth) times = before < nth && before + amount >= nth ? 1 : 0;
    const isSure = nth > 0 || /^(?:a card|one or more cards)$/i.test(what);
    for (let i = 0; i < times; i++) startTrigger(trigger, trigger.match[2], trigger.watcher, isSure);
  }
}

function countersPut(card, name, amount) {
  if (!isOnBattlefield(card) || !currentFace(card)) return;
  for (const trigger of findTriggers(EVENT_TRIGGER)) {
    const [, kind, subject] = trigger.match[1].match(COUNTER_HEAD) || [];
    if (!subject || (kind && kind.toLowerCase() !== name)) continue;
    const fits = fitsEvent(card, subject, trigger.watcher);
    if (fits === false) continue;
    startTrigger(trigger, trigger.match[2].replace(/\bthat (?:many|much)\b/gi, amount), card, Boolean(fits));
  }
}

// ---------- Attacking and tapping ----------

function isAnyAttack(subject) {
  return /^(?:you|a player)$/i.test(subject);
}

function attackTriggers(card) {
  const own = eventTriggers('attacks', card).filter(({ subject }) => !isAnyAttack(subject));
  const any = findTriggers(EVENT_TRIGGER).flatMap((trigger) => {
    const [, subject, rest] = trigger.match[1].match(EVENT_HEADS.attacks) || [];
    return subject && isAnyAttack(subject)
      ? [{ trigger, subject, isSure: /^you$/i.test(subject) && /^(?: a player)?$/i.test(rest) }] : [];
  });
  return [...own, ...any];
}

function cardAttacked(card) {
  for (const { trigger, subject, isSure } of attackTriggers(card)) {
    if (isAnyAttack(subject)) { // once for all the attackers
      const key = `${trigger.watcher.id} ${trigger.line}`;
      if (turn && attackedAlready.has(key)) continue;
      attackedAlready.add(key);
    }
    startTrigger(trigger, trigger.match[2], card, isSure, { cause: { kind: 'attacks', card } });
  }
}

// Tapping a creature in the Combat phase is an attack. Before turn 1 it asks.
function offerAttack(card) {
  if (!attackTriggers(card).length) return;
  if (turn) {
    cardAttacked(card);
    return;
  }
  cancelUntaps = false;
  showPrompt(card, `${card.name}: is it attacking?`, [
    { label: 'Attack', run: () => cardAttacked(card) },
    { label: 'Just tap', run: () => {} },
  ]);
}

// tap says if Cancel took the tap back, see counters.js.
function triggerOnTap(card) {
  const isFirst = !turn || card.tappedOn !== turnMark();
  card.tappedOn = turnMark();
  for (const { trigger, isSure } of eventTriggers('tapped', card)) {
    const effect = trigger.match[2].replace(/^if it's the first time that \w+ has become tapped this turn, /i, '');
    if (/^until end of turn, if /i.test(effect) || (effect !== trigger.match[2] && !isFirst)) continue;
    const damage = effect.match(/^(?:it|this \w+) deals (\d+) damage to you\.?$/i)?.[1]; // City of Brass
    if (damage) {
      showManaNotes(trigger.watcher, [{ source: trigger.watcher, text: `${damage} damage to you` }]);
      continue;
    }
    const tap = { isCancelled: false, effect: null };
    card.tapEffects.push(tap);
    startTrigger(trigger, effect, card, isSure, { cause: { kind: 'tapped', card }, isOff: () => tap.isCancelled });
  }
}

// ---------- The T menu ----------

// Attacking without tapping, and turning triggers off.
function eventButtons(card) {
  if (!isOnBattlefield(card) || !currentFace(card)) return [];
  const attack = /\bCreature\b/.test(printedTypeLine(card)) && attackTriggers(card).length
    ? [createButton('It attacked', () => {
      closeTokenMenu();
      cancelUntaps = false;
      cardAttacked(card);
    })] : [];
  return [...attack, ...quietButtons(card)];
}

// Turns a card's triggers off, in case the app reads it wrongly.
function quietButtons(card) {
  if (!isQuiet(card) && !/\b(?:when|whenever|at the beginning of)\b|\btriggers an additional time\b/i.test(currentFace(card).text)) return [];
  return [createButton(isQuiet(card) ? 'Turn its triggers back on' : 'Turn off its triggers', () => {
    closeTokenMenu();
    setQuiet(card, !isQuiet(card));
  })];
}

// ---------- The G key ----------

// The rest of a list of what triggers it, like Trouble in Pairs' "draws their second card each turn, or".
const MORE_CAUSES = /^(?:\w+s\b[^,]*, )*or [^,]+, /i;

// For triggers the app can't see, like opponents' actions. Puts the card's trigger on the stack,
// or asks which with more than one. The ones the app never notices are listed first.
function triggerByHand(card) {
  if (isQuiet(card)) {
    announce(`${card.name}: its triggers are turned off, in its T menu`);
    return;
  }
  const own = [...findTriggers(PHASE_TRIGGER), ...findTriggers(EVENT_TRIGGER)].filter(({ watcher }) => watcher === card);
  const choices = [...own.filter((trigger) => !isNoticed(trigger)), ...own.filter(isNoticed)].map((trigger) => ({
    label: shorten(trigger.line, 70),
    run: () => {
      cancelUntaps = false;
      startTrigger(trigger, trigger.match[2].replace(MORE_CAUSES, ''), card, true);
      if (!placeTriggers(null, true)) announce(`${card.name} can't trigger now`); // like once each turn
    },
  }));
  cancelUntaps = false;
  if (!choices.length) announce(`${card.name} has no triggers`);
  else if (choices.length === 1) choices[0].run();
  else showPrompt(card, `${card.name}: which triggered?`, choices);
}

// The card the mouse is over, or the selected one. Works in both windows.
function triggerWithKey(e) {
  if (e.key.toLowerCase() !== 'g' || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.target.matches?.('input, select, textarea') || !gameStarted || mulligan) return;
  e.preventDefault();
  const under = playmat.querySelector('.card:hover');
  const card = (under && cards.find(({ elements }) => elements.playmat === under)) ?? selected;
  if (!card || !currentFace(card) || !(isOnBattlefield(card) || card.pile === 'command')) {
    announce('Point at a card in play, then press G');
    return;
  }
  closeTokenMenu();
  closeCounterMenu();
  triggerByHand(card);
}

window.addEventListener('keydown', triggerWithKey);

// Whether the app sees it happen by itself.
function isNoticed({ line, match }) {
  const head = match[1];
  if (DAMAGE_TRIGGER.test(joinLists(line)) || /^you attack a player$/i.test(head)) return true;
  if (/\bopponents?\b|\bplayers?\b/i.test(head)) return false;
  if (PHASE_TRIGGER.test(line)) return phasesFor(head).length > 0 && !/^each (?:upkeep|end step|combat)\b/i.test(head);
  return [ENTERS_TRIGGER, CAST_TRIGGER, PLAY_TRIGGER, DAMAGE_TRIGGER, EXTRA_MANA].some((pattern) => pattern.test(joinLists(line)))
    || /\benters\b/i.test(head) || DRAW_HEAD.test(head) || COUNTER_HEAD.test(head)
    || Object.values(EVENT_HEADS).some((pattern) => pattern.test(head));
}
