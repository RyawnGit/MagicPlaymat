// Turns and phases. The buttons are in the hand window. The playmat shows the
// current turn and phase, and clicking that goes to the next phase. Uses functions
// from app.js, attach.js, mana.js, stack.js and world.js. After your turn, each other player's is one
// press, without phases.

// Next turn untaps everything, then starts in the first of these.
const PHASES = ['Upkeep', 'Draw', 'Main 1', 'Combat', 'Main 2', 'End step', 'Cleanup'];
const MAX_NAMES = 3; // cards listed in one announcement

let turn = 0; // yours, and 0 until Next turn is first clicked
let turnOwner = 0; // whose turn it is, as a position in players. 0 is you
let phase = 0; // a position in PHASES. Always the last one in another player's turn
let phaseHistory = []; // what to restore when going back, oldest first

function isPlayingTurns() {
  return gameStarted && !mulligan;
}

function updateTurn() {
  const isPlaying = isPlayingTurns();
  const display = document.getElementById('turn-display');
  display.hidden = !isPlaying;
  display.textContent = turnOwner ? `${players[turnOwner]}'s turn` : turn ? `Turn ${turn} \u00b7 ${PHASES[phase]}` : 'Pregame';
  display.style.color = turnOwner ? PLAYER_COLORS[turnOwner] : '';
  showLandsLeft(); // see lands.js
  cards.forEach(showGiven); // see given.js
  if (!handWindow) return;

  const find = (id) => handWindow.document.getElementById(id);
  find('previous-phase').disabled = !isPlaying || !phaseHistory.length;
  if (turnOwner) showTheirTurn(find, isPlaying);
  else showYourTurn(find, isPlaying);
  showSeats(); // see stack.js
  showTable(); // see world.js
}

// The blue button is whichever one carries the game on.
function showYourTurn(find, isPlaying) {
  // After the last phase, only Next turn can start another turn.
  const next = turn ? PHASES[phase + 1] : undefined;
  find('next-turn').disabled = !isPlaying;
  find('next-turn').textContent = 'Next turn';
  find('next-phase').disabled = !isPlaying || !next;
  find('next-phase').textContent = next ? `Next: ${next}` : 'Next phase';
  find('next-phase').classList.toggle('primary', Boolean(next));
  find('next-turn').classList.toggle('primary', !next);
  find('phase-strip').replaceChildren(...PHASES.map((name, i) => createStep(name, Boolean(turn) && i === phase)));
}

function showTheirTurn(find, isPlaying) {
  const next = nextPlayer();
  find('next-turn').disabled = !isPlaying || !next; // the other button does it
  find('next-turn').textContent = 'My turn';
  find('next-turn').classList.remove('primary');
  find('next-phase').disabled = !isPlaying;
  find('next-phase').textContent = next ? `Next: ${shorten(players[next], 9)}` : 'My turn';
  find('next-phase').classList.add('primary');
  find('phase-strip').replaceChildren(...seatOrder().filter((player) => !outPlayers.includes(player)).map((player) => {
    const step = createStep(players[player] + (player === turnOwner ? "'s turn" : ''), player === turnOwner);
    step.style.borderColor = PLAYER_COLORS[player];
    if (player === turnOwner) step.style.color = PLAYER_COLORS[player];
    return step;
  }));
}

function createStep(name, isCurrent) {
  const step = document.createElement('span');
  step.textContent = name;
  step.classList.toggle('current', isCurrent);
  return step;
}

function resetTurns() {
  turn = 0;
  turnOwner = 0;
  outPlayers = []; // see world.js
  opponentCount = players.length - 1; // see triggers.js
  spellsThisTurn = []; // see triggers.js
  turnEffects = []; // see counters.js
  turnPermissions = []; // see zones.js
  resetLands(); // see lands.js
  resetEvents(); // see events.js
  quietNames = new Set(); // see triggers.js
  phase = 0;
  phaseHistory = [];
}

// ---------- Whose turn ----------

// Everyone, starting with whoever's turn it is. Triggers go on the stack in this order.
function turnOrder() {
  const seats = seatOrder(); // see stack.js
  const now = seats.indexOf(turnOwner);
  return [...seats.slice(now), ...seats.slice(0, now)];
}

// Who goes next, or 0 if it's you.
function nextPlayer() {
  return turnOrder().slice(1).find((player) => !outPlayers.includes(player)) ?? 0;
}

// For "once each turn": different for every player's turn.
function turnMark() {
  return turnOwner ? `${turn}/${turnOwner}` : turn;
}

// ---------- Changing phase ----------

// Empties mana for the next phase, remembering how everything was before.
// Returns what to tell opponents.
function leavePhase(isTurnOver) {
  const keepBox = handWindow?.document.getElementById('keep-mana');
  const before = {
    turn,
    turnOwner,
    spellsThisTurn,
    drawnThisTurn,
    phase,
    mana: { ...pool },
    kept: { ...keptThisTurn },
    floating: copyFloating(),
    keepsAdded: Boolean(keepBox?.checked),
    tapped: [], // filled in by nextTurn, as is stunned
    stunned: [],
    turnEffects,
    landsPlayed,
    extraLands,
  };
  if (isTurnOver) {
    turnEffects = [];
    resetLands(); // see lands.js
  }
  const messages = emptyMana(isTurnOver);
  phaseHistory.push({ ...before, manaAfter: { ...pool }, keptAfter: { ...keptThisTurn }, floatingAfter: copyFloating() });
  return messages;
}

// Goes back to the last phase, in case someone wanted to do something first.
// Cards stay where they are, and the mana that was lost comes back. Mana added or
// spent since then still counts.
function previousPhase() {
  if (!isPlayingTurns() || !phaseHistory.length) return;
  const before = phaseHistory.pop();
  const owner = before.turnOwner ?? 0; // older saved games have none of these
  if (before.turn !== turn || owner !== turnOwner) {
    ({ landsPlayed = 0, extraLands = 0, spellsThisTurn = [], drawnThisTurn = 0 } = before);
  }
  turnOwner = owner;
  turn = before.turn;
  phase = before.phase;
  attackedAlready.clear(); // for another combat
  if (!turnEffects.length) turnEffects = before.turnEffects;

  for (const color of MANA_COLORS) {
    pool[color] = Math.max(0, before.mana[color] + pool[color] - before.manaAfter[color]);
    keptThisTurn[color] = Math.max(0, before.kept[color] + keptThisTurn[color] - before.keptAfter[color]);
  }
  changeMana({}); // shows the numbers
  restoreFloating(before.floating, before.floatingAfter);
  const keepBox = handWindow?.document.getElementById('keep-mana');
  if (keepBox) keepBox.checked = before.keepsAdded;

  // Going back past the untap step taps the same cards again, without using them.
  const retapped = before.tapped.filter((card) => isStillInPlay(card) && !card.tapped);
  for (const card of retapped) {
    card.tapped = true;
    settle(card);
    render(card);
    arrangeAttached(card);
  }
  before.stunned.filter(isStillInPlay).forEach((card) => changeCounters(card, 'stun', 1));

  updateTurn();
  const place = turnOwner ? `${players[turnOwner]}'s turn` : turn ? `${PHASES[phase]}${retapped.length ? `, turn ${turn}` : ''}` : 'pregame';
  announce(`Back to ${place}`);
}

function isStillInPlay(card) {
  return cards.includes(card) && isOnBattlefield(card);
}

// For the shortcuts. Only the buttons start or end your turn.
function stepPhase() {
  if (turnOwner && nextPlayer()) passTurn();
  else if (turnOwner) announce('Click My turn to start your turn');
  else if (turn && phase < PHASES.length - 1) nextPhase();
  else announce('Click Next turn to start a turn');
}

document.getElementById('turn-display').addEventListener('click', stepPhase);

// The right arrow key goes to the next phase, and the left one goes back. They
// work in both windows.
function changePhaseWithKeys(e) {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !isPlayingTurns()) return;
  if (e.target.matches?.('input:not([type="checkbox"]), select, textarea')) return;
  e.preventDefault(); // don't scroll the page
  if (e.key === 'ArrowLeft') previousPhase();
  else stepPhase();
}

window.addEventListener('keydown', changePhaseWithKeys);

// Cards like Necropotence. Another player's only counts if it's for everyone.
function stopsTurnDraw(source) {
  const isYours = !source.foreign && !source.given;
  return sentencesOf(source).some((sentence) =>
    /^players (?:can't draw cards|skip their draw steps)\b/i.test(sentence)
    || (isYours && /^(?:you )?skip your draw step\b/i.test(sentence)));
}

// Going to the draw step draws a card, but not again after going back.
function nextPhase() {
  if (!turn || turnOwner || phase >= PHASES.length - 1) return;
  const isDrawStep = PHASES[phase + 1] === 'Draw' && turn * PHASES.length + phase + 1 > furthestPhase; // see events.js
  const stopper = isDrawStep && effectSources().find(stopsTurnDraw);
  const isDrawing = isDrawStep && !stopper;
  if (isDrawing && isLibraryBusy()) return; // see look.js
  // "Until end of turn" effects end in the cleanup step.
  const messages = leavePhase(phase + 1 === PHASES.length - 1);
  phase += 1;
  updateTurn();
  if (stopper) messages.push(`${stopper.name}: no card for the turn`);
  if (isDrawing) drawCards([...messages, 'Drawing for turn:'].join('. '), 1); // see look.js
  else announce([PHASES[phase], ...messages].join('. '));
  triggerOnPhase(); // see events.js
}

// Unused mana is lost between phases, unless a card keeps it or changes its
// colour. Shows what each card in play did above it, and returns the rest to
// tell opponents.
function emptyMana(isTurnOver) {
  const sources = effectSources();
  const converter = sources.find(unspentManaBecomes);
  const effects = new Map(); // source -> what it did
  const note = (source, text) => effects.set(source, [...(effects.get(source) || []), text]);
  const messages = [];
  const left = {};

  for (const color of MANA_COLORS) {
    const amount = pool[color];
    if (!amount) continue;
    const keeper = sources.find((source) => colorsKept(source).includes(color));
    const kept = keeper ? amount : (isTurnOver ? 0 : keptThisTurn[color]);
    left[color] = (left[color] || 0) + kept;
    if (keeper) note(keeper, `keeps ${amount} {${color}}`);
    else if (kept) messages.push(`Kept this turn: ${kept} {${color}}`);

    const lost = amount - kept;
    if (!lost || !converter) continue;
    const newColor = unspentManaBecomes(converter);
    left[newColor] = (left[newColor] || 0) + lost;
    note(converter, newColor === color ? `keeps ${lost} {${color}}` : `${lost} {${color}} \u2192 ${lost} {${newColor}}`);
  }

  const floatingLeft = floatingAfterPhase(
    (color) => sources.some((source) => colorsKept(source).includes(color)),
    converter && unspentManaBecomes(converter));
  const stillKept = isTurnOver ? {} : { ...keptThisTurn };
  clearMana();
  changeMana(left);
  setFloating(floatingLeft);
  Object.assign(keptThisTurn, stillKept);
  if (isTurnOver && handWindow) handWindow.document.getElementById('keep-mana').checked = false;

  for (const [source, texts] of effects) {
    if (source.foreign) messages.push(`${source.name}: ${texts.join(', ')}`);
    else showManaNotes(source, [{ source, text: texts.join('\n') }]);
  }
  return messages;
}

// "At the beginning of the next end step" also happens in other players' turns. Returns whether
// there was something to do first.
function stopForEndStep() {
  const endStep = PHASES.indexOf('End step');
  if (turnOwner ? !laterEffects.some((later) => later.phase === endStep) : !isEndStepNeeded()) return false; // see events.js
  if (turnOwner) startLaterEffects(endStep);
  else {
    leavePhase(false);
    phase = endStep;
    updateTurn();
    triggerOnPhase();
  }
  announce(`End step first. Then click ${turnOwner ? 'the button' : 'Next turn'} again`, 4000);
  return true;
}

// What ends with any player's turn. Returns what to tell opponents.
function endTurn() {
  const messages = leavePhase(true);
  spellsThisTurn = [];
  drawnThisTurn = 0;
  endPermissions(turn + 1); // see zones.js
  return messages;
}

// To the next player's turn, which is just one step.
function passTurn() {
  const next = nextPlayer();
  if (!turn || !next) {
    nextTurn();
    return;
  }
  if (stopForEndStep()) return;
  const messages = endTurn();
  turnOwner = next;
  phase = PHASES.length - 1;
  updateTurn();
  announce([`${players[next]}'s turn`, ...messages].join('. '), 4000);
}

// Starts your next turn, past anyone who hasn't had theirs.
function nextTurn() {
  if (stopForEndStep()) return;
  const messages = endTurn();
  turn += 1;
  turnOwner = 0;
  cards.forEach((card) => { card.loyaltyUses = 0; });
  phase = 0;

  const before = phaseHistory.at(-1);
  before.tapped = cards.filter((card) => isOnBattlefield(card) && card.tapped);
  messages.push(...untapStep(before.stunned));
  updateTurn();
  announce([`Turn ${turn}`, ...messages].join('. '), 4000);
  triggerOnPhase();
}

function listNames(list) {
  const names = [...new Set(list.map((card) => card.name))];
  const extra = names.length - MAX_NAMES;
  return names.slice(0, MAX_NAMES).join(', ') + (extra > 0 ? ` and ${extra} more` : '');
}

// Untaps every card that can untap. Returns what to tell opponents, and adds any
// card that lost a stun counter to stunned.
function untapStep(stunned) {
  const inPlay = cards.filter(isOnBattlefield);
  const tapped = inPlay.filter((card) => card.tapped);
  const sources = effectSources();
  if (!tapped.length) return [];
  if (sources.some(skipsUntapSteps)) return ['Untap step skipped'];

  // Read every effect before anything untaps, as Winter Orb depends on being untapped.
  const limits = sources.flatMap(untapLimits);
  const staying = tapped.filter((card) => sources.some((source) => keepsTapped(source, card)));
  let untapping = tapped.filter((card) => !staying.includes(card));

  // With more cards than a limit allows, they stay tapped for the player to choose.
  const messages = [];
  for (const { source, amount, subject } of limits) {
    const limited = untapping.filter((card) => isIncluded(card, subject, source));
    if (limited.length <= amount) continue;
    untapping = untapping.filter((card) => !limited.includes(card));
    messages.push(`${source.name}: choose ${amount} to untap`);
  }

  for (const card of untapping) {
    // A stun counter is removed instead of untapping.
    if (counterCount(card, 'stun')) {
      changeCounters(card, 'stun', -1);
      stunned.push(card);
      staying.push(card);
      continue;
    }
    closePrompt(card);
    card.tapped = false;
    render(card);
    arrangeAttached(card);
  }
  if (staying.length) messages.push(`Still tapped: ${listNames(staying)}`);
  return messages;
}
