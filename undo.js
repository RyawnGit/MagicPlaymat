// Undo, and carrying on with the last game after a refresh. Both use a copy of the whole game,
// taken each time an action is finished. One action can have several questions, so nothing is
// copied while the app is waiting for something.
// Uses functions from app.js, floating.js, enter.js, stack.js, triggers.js and turns.js.

const GAME_KEY = 'playmat-game'; // the saved game
const GAME_VERSION = 1; // goes up if older saved games can't be read any more
const MAX_UNDOS = 30;
const SETTLE_MS = 200;
const TURN_MS = 400; // for a card to finish turning over
const UNDO_LABEL_LENGTH = 70;

let undoSteps = []; // the game before each of the last actions, oldest first, as { state, label }
let lastState = null; // the game after the last action that finished
let lastSummary = '';
let actionLabel = ''; // the first thing announced since then
let settleTimer = 0;
let turnedAt = 0; // when a card last started turning over
let makingTokens = 0; // how many effects are loading tokens
let isRunningEffect = false; // while whenFree runs something, see enter.js

let savedText = ''; // what was saved last
let couldSave = true;
let savedGame = readGameInfo(); // { deck, turn } of the saved game, or null

// ---------- When to copy ----------

// Things that finish by themselves in a moment.
function isMidway() {
  return shuffling || makingTokens > 0 || isRunningEffect || Date.now() - turnedAt < TURN_MS;
}

function isSettled() {
  return !isMidway() && !isBusy() && !isWaiting && !together.length && !owed.length && !resolvingAll
    && !cards.some((card) => card.drag);
}

function copyFields(fields) {
  const copy = { ...fields, counters: { ...fields.counters }, extraCosts: { ...fields.extraCosts } };
  if (fields.triggeredOn) copy.triggeredOn = { ...fields.triggeredOn };
  delete copy.elements;
  delete copy.drag;
  return copy;
}

// The library's top card is made again from the library, so it's left out.
function captureGame() {
  return {
    cards: cards.filter((card) => !card.inLibrary)
      .map((card) => ({ card, fields: copyFields(card), timesCast: card.data.timesCast })),
    library: [...library],
    gameDeck,
    spots: { ...spots },
    topZ,
    turn,
    turnOwner,
    outPlayers,
    drawStepTurn,
    phase,
    phaseHistory: [...phaseHistory],
    pool: { ...pool },
    kept: { ...keptThisTurn },
    keepsMana: Boolean(handWindow?.document.getElementById('keep-mana').checked),
    floating: copyFloating(),
    worldEffects: [...worldEffects],
    stack: [...stack],
    lastBatch,
    opponentCount,
    spellsThisTurn: [...spellsThisTurn],
    drawnThisTurn,
    playerDraws,
    landsPlayed,
    extraLands,
    turnEffects: [...turnEffects],
    turnPermissions: [...turnPermissions],
    laterEffects: [...laterEffects],
    furthestPhase,
    attackedAlready: [...attackedAlready],
    quietNames: [...quietNames],
    loop, // not saved, see loop.js
  };
}

// What counts as something having happened. Only moving a card around the playmat doesn't.
function summarise(state) {
  return JSON.stringify([
    state.cards.map(({ card, fields, timesCast }) => [
      card.id, fields.data.name, fields.data.textBox?.name, fields.zone, fields.pile, fields.faceDown, fields.tutored, fields.notEntered,
      fields.tapped, fields.flipped, fields.handDown, fields.given, fields.attachedTo?.id, fields.pairedWith?.id,
      fields.exiledWith?.id, fields.counters, fields.classLevel, fields.earthbent, fields.loyaltyUses,
      Boolean(fields.playable), fields.chosenType, fields.pings, timesCast,
    ]),
    state.library.map(({ name }) => name),
    state.turn, state.turnOwner, state.outPlayers, state.phase, state.playerDraws, state.pool, state.quietNames,
    state.floating.map(({ mana, restriction }) => [mana, restriction]),
    state.worldEffects.map(({ name, player }) => [name, player]),
    state.stack.map(({ name, kind, text, player }) => [name, kind, text, player]),
    state.laterEffects.map(({ text }) => text),
  ]);
}

// Remembers the game if an action has just finished. Returns false if one hasn't yet.
function recordGame() {
  if (!isPlayingTurns() || !isSettled()) return false;
  const state = captureGame();
  const summary = summarise(state);
  if (lastState && summary !== lastSummary) {
    undoSteps = [...undoSteps, { state: lastState, label: actionLabel }].slice(-MAX_UNDOS);
  }
  actionLabel = '';
  lastState = state; // even if cards were only moved, so undoing keeps their places
  lastSummary = summary;
  return true;
}

// For something that finishes the last action a bit later, like a spell going to the
// graveyard, so undoing takes both back.
function keepWithLastAction(run) {
  recordGame();
  const wasSettled = Boolean(lastState) && isSettled();
  run();
  if (!wasSettled || !isSettled()) {
    recordSoon();
    return;
  }
  lastState = captureGame();
  lastSummary = summarise(lastState);
  actionLabel = '';
  saveGame();
}

function clearUndo() {
  undoSteps = [];
  lastState = null;
  lastSummary = '';
  actionLabel = '';
}

// Runs a moment after every click or key, until what it started is finished.
function recordSoon() {
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    if (recordGame()) saveGame();
    else if (isPlayingTurns()) recordSoon();
  }, SETTLE_MS);
}

// Runs for each window as it opens.
function watchActions(win) {
  for (const type of ['pointerdown', 'keydown']) win.addEventListener(type, recordGame, true); // before it does anything
  for (const type of ['pointerup', 'click', 'dblclick', 'keyup', 'change']) win.addEventListener(type, recordSoon);
  win.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.repeat) return;
    if (e.target.matches?.('input:not([type="checkbox"]), select, textarea')) return; // undoes typing
    e.preventDefault();
    undo();
  });
}

// ---------- Undo ----------

// Takes back the last action, or the one that's still asking something.
function undo() {
  if (!isPlayingTurns() || cards.some((card) => card.drag)) return;
  if (isMidway()) {
    setTimeout(undo, 100);
    return;
  }
  const step = recordGame() || !lastState ? undoSteps.pop() : { state: lastState, label: actionLabel };
  if (!step) {
    announce('Nothing to undo');
    return;
  }
  restoreGame(step.state);
  lastState = step.state;
  lastSummary = summarise(step.state);
  announce(`Undo: took back ${step.label ? `"${shorten(step.label, UNDO_LABEL_LENGTH)}"` : 'the last action'}`, 4000);
  actionLabel = '';
  recordSoon();
}

// Closes every question, and forgets what was waiting for them.
function stopEverything() {
  waiting.length = 0;
  together = [];
  startedTogether.clear();
  owed.length = 0;
  showOwed();
  resolvingAll = false;
  closePrompt();
  if (exchanging) exchanging.isEntering = false;
  closeTokenMenu();
  closeCounterMenu();
  stopPicking();
  stopPairing();
  setAttaching(null);
  imprinting = null;
  enteringCopy = null;
  closeLook();
  closeSearch();
  [...reminders.values()].forEach(({ note }) => note.click()); // closes them
}

// Puts the whole game back to how it was in a copy, which can be used again afterwards.
function restoreGame(state) {
  stopEverything();
  const before = new Set(cards);
  const after = state.cards.map(({ card }) => card);
  for (const card of cards.filter((other) => !after.includes(other))) {
    Object.values(card.elements).forEach((el) => el?.remove());
  }
  for (const { card, fields, timesCast } of state.cards) {
    for (const key of Object.keys(card)) {
      if (!(key in fields) && key !== 'elements') delete card[key];
    }
    Object.assign(card, copyFields(fields), { drag: null });
    if (timesCast === undefined) delete card.data.timesCast;
    else card.data.timesCast = timesCast;
  }

  cards = after;
  library = [...state.library];
  ({ topZ, turn, phase, lastBatch, opponentCount, drawnThisTurn, furthestPhase } = state);
  // Older saved games have none of these.
  ({ landsPlayed = 0, extraLands = 0, turnOwner = 0, outPlayers = [], drawStepTurn = 0, playerDraws = {} } = state);
  phaseHistory = [...state.phaseHistory];
  worldEffects = state.worldEffects.map((source) => ({ player: 1, image: source.data.image, ...source }));
  spellsThisTurn = [...state.spellsThisTurn];
  turnEffects = [...state.turnEffects];
  turnPermissions = [...state.turnPermissions];
  laterEffects = [...state.laterEffects];
  attackedAlready = new Set(state.attackedAlready);
  quietNames = new Set(state.quietNames);
  Object.assign(pool, state.pool);
  Object.assign(keptThisTurn, state.kept);
  if (handWindow) handWindow.document.getElementById('keep-mana').checked = state.keepsMana;
  if (!cards.includes(selected)) selected = null;

  // Cards that were gone need new elements. The others keep theirs.
  for (const card of cards.filter((other) => !before.has(other))) {
    card.elements = {};
    addElement(card, 'playmat');
    if (handWindow) addElement(card, 'hand');
  }
  for (const card of cards) {
    showSide(card, 'playmat');
    showSide(card, 'hand');
    showCounters(card);
    showExiled(card);
    showPair(card);
    showPings(card);
    showGiven(card);
    render(card);
  }
  topCard = null;
  updateLibrary();
  changeMana({}); // shows the numbers
  setFloating(state.floating.map((entry) => ({ ...entry, mana: { ...entry.mana } })));
  setStack([...state.stack]);
  setLoop(state.loop ?? null);
  updateLabels();
  finishSpells(); // see effects.js
}

// ---------- Saving the game ----------

function readGameInfo() {
  const saved = readSaved(GAME_KEY);
  return saved?.version === GAME_VERSION ? { deck: saved.deck, turn: saved.state.turn } : null;
}

// Turns a copy of the game into something that can be saved. Cards become their IDs, and each
// card's details are only listed once. What a trigger or effect does can't be saved, so
// runAgain works it out again from its words.
function packGame(state) {
  const details = [];
  const places = new Map(); // details -> position in the list
  const extra = []; // cards that have left, but are still mentioned
  const known = new Set(state.cards.map(({ card }) => card));

  const pack = (value) => {
    if (value === null || typeof value !== 'object') return value;
    if (value.elements) {
      if (!known.has(value)) {
        known.add(value);
        extra.push(value);
      }
      return { $card: value.id };
    }
    if (Array.isArray(value)) return value.map(pack);
    if (value.faces) {
      if (!places.has(value)) places.set(value, details.push(value) - 1);
      return { $details: places.get(value) };
    }
    const entries = Object.entries(value).filter(([, part]) => typeof part !== 'function');
    if (typeof value.run === 'function') entries.push(['hadRun', true]);
    return Object.fromEntries(entries.map(([key, part]) => [key, pack(part)]));
  };
  const packCard = (fields) => pack({ ...fields, tapEffects: undefined });

  const { cards: inGame, ...rest } = state;
  delete rest.loop;
  const packed = pack(rest);
  packed.cards = inGame.map(({ fields, timesCast }) => ({ fields: packCard(fields), timesCast }));
  const left = [];
  for (let i = 0; i < extra.length; i++) left.push(packCard(copyFields(extra[i]))); // these can mention more
  return { state: packed, left, details };
}

function unpackGame({ state, left, details }) {
  const byId = new Map([...state.cards.map(({ fields }) => fields), ...left].map(({ id }) => [id, { id, elements: {} }]));
  const unpack = (value) => {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(unpack);
    if (value.$card !== undefined) return byId.get(value.$card);
    if (value.$details !== undefined) return details[value.$details];
    return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, unpack(part)]));
  };
  const { cards: packedCards, ...rest } = state;
  const unpacked = unpack(rest);
  unpacked.cards = packedCards.map(({ fields, timesCast }) => ({ card: byId.get(fields.id), fields: unpack(fields), timesCast }));
  left.forEach((fields) => Object.assign(byId.get(fields.id), unpack(fields)));
  for (const item of [...unpacked.stack, ...unpacked.laterEffects]) {
    if (item.hadRun) item.run = () => runAgain(item);
  }
  lastCardId = Math.max(lastCardId, ...byId.keys());
  return unpacked;
}

// For something that was waiting when the game was saved. again says how to do it, if the app
// can: see triggers.js. Otherwise its words are a reminder.
function runAgain({ card, text, again }) {
  if (again?.spell) resolveSpell(card, again.spell, again.targets);
  else if (again?.watcher) useTriggerText(again.watcher, again.text, again.modes, shownName(again.watcher), again.it);
  else if (PAYS_LATER.test(text)) askToPayPact(card, text); // see events.js
  else showReminder(card, text ?? 'Do what it says by hand.');
}

function saveGame() {
  if (!lastState) return;
  const text = JSON.stringify({ version: GAME_VERSION, deck: currentDeck, ...packGame(lastState) });
  if (text === savedText) return;
  const isFirstProblem = couldSave;
  couldSave = storeText(GAME_KEY, text);
  if (couldSave) {
    savedText = text;
    savedGame = { deck: currentDeck, turn };
  } else if (isFirstProblem) announce("The browser is out of space, so this game won't be kept after a refresh", 6000);
}

// For when its deck gets a new name.
function renameSavedGame(oldName, newName) {
  const saved = readSaved(GAME_KEY);
  if (saved?.deck !== oldName) return;
  store(GAME_KEY, { ...saved, deck: newName });
  savedText = '';
  if (savedGame) savedGame = { ...savedGame, deck: newName };
}

// Shows the button before a game starts, if there's a game to go back to.
function updateContinue() {
  const button = document.getElementById('continue-game');
  button.hidden = !savedGame;
  if (savedGame) button.textContent = `Continue last game (${[savedGame.deck, savedGame.turn ? `turn ${savedGame.turn}` : 'pregame'].filter(Boolean).join(', ')})`;
}

function continueGame() {
  const saved = readSaved(GAME_KEY);
  if (gameStarted || zoneDrag || !saved) return;
  if (!handWindow) openHand();
  if (!handWindow) return; // pop-ups are blocked
  let state;
  try {
    state = unpackGame(saved);
  } catch {
    savedGame = null;
    updateLabels();
    announce("The last game can't be read");
    return;
  }
  deckRequest += 1; // so a deck still loading can't replace it
  loadLook(saved.deck);
  store(CURRENT_KEY, saved.deck);
  setUpGame(state.gameDeck);
  Object.assign(spots, state.spots);
  fitCommandZone(state.gameDeck.commanders.length); // also moves everything to its spot
  gameStarted = true;
  restoreGame(state);
  recordGame();
  announce(turn ? `Continuing from turn ${turn}` : 'Continuing the last game');
}

document.getElementById('continue-game').addEventListener('click', continueGame);
watchActions(window);

// The game is saved after every action. The browser only asks before leaving if it couldn't be.
window.addEventListener('beforeunload', (e) => {
  if (!isPlayingTurns()) return;
  if (recordGame()) saveGame();
  if (!couldSave) e.preventDefault();
});
