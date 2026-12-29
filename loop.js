// Loops: "Start loop" (Game menu) notes each action while one round is played, "End of loop"
// compares the game with how it started, and then the rest of the rounds happen at once.
// Uses functions from app.js, abilities.js, floating.js, mill.js, look.js, stack.js, tokens.js
// and undo.js.

const MAX_ROUNDS = 999;
const MAX_LOOP_TOKENS = 20; // of each kind, as more wouldn't fit on the playmat
const MAX_LOOP_SPELLS = 1000; // counted for storm
const MAX_LOOP_STEPS = 10; // shown in the box
const BIG_LOOP_STEPS = 4; // more than this many are shown smaller
const CAPTION_LENGTH = 45;

const loopBox = document.getElementById('loop');

// null, or { stage, start, steps, result, rounds }. stage is 'recording', 'asking' (how many
// rounds) or 'waiting' (for opponents). start is a copy of the game, see undo.js. It's never
// changed, only replaced, as copies of the game keep it too.
let loop = null;
let isRepeating = false; // the round's own triggers are already counted, so nothing triggers
let updateLoopButton = () => {}; // set each time the hand window opens

function setLoop(next) {
  loop = next;
  showLoop();
  updateLoopButton();
}

// ---------- Noting each action ----------

// Each step is { card, data, name, image, label, text, mana }. An ability that taps its card is one step.
function noteLoopStep(card, label, text = '') {
  if (loop?.stage !== 'recording') return;
  const last = loop.steps.at(-1);
  if (label === 'Ability' && last?.card === card && last.label === 'Tap' && !last.text) {
    setLoop({ ...loop, steps: [...loop.steps.slice(0, -1), { ...last, text }] });
    return;
  }
  const { name, image } = stackItem(card, shownName(card), '');
  setLoop({ ...loop, steps: [...loop.steps, { card, data: card.data, name, image, label, text, mana: {} }] });
}

// Mana made or spent belongs to the last step.
function noteLoopMana(mana, times) {
  const last = loop?.stage === 'recording' && loop.steps.at(-1);
  if (!last) return;
  const total = { ...last.mana };
  for (const [color, amount] of Object.entries(mana)) total[color] = (total[color] || 0) + amount * times;
  loop = { ...loop, steps: [...loop.steps.slice(0, -1), { ...last, mana: total }] };
}

// For a tap that was cancelled.
function forgetLoopTap(card) {
  const last = loop?.stage === 'recording' && loop.steps.at(-1);
  if (last && last.card === card && last.label === 'Tap') setLoop({ ...loop, steps: loop.steps.slice(0, -1) });
}

// For cards dragged from one place to another. Hidden ones, and spells being cast, are left out.
function noteLoopMove(card, before, after) {
  if (card.faceDown || ['hand', 'library'].includes(before) || (after === 'playmat' && before !== 'exile')) return;
  if (after) noteLoopStep(card, `To ${after}`);
  else noteLoopStep(card, card.token || card.borrowed ? 'Leaves play' : 'To library');
}

function startLoop() {
  if (!isPlayingTurns()) announce('Start the game first');
  else if (!recordGame()) announce('Finish the last thing first');
  else {
    setLoop({ stage: 'recording', start: captureGame(), steps: [] });
    announce('Showing a loop: this is one round');
  }
}

function endLoop() {
  if (!isSettled()) announce('Finish the last thing first');
  else if (!loop.steps.length) announce('Do the actions in the loop first');
  else setLoop({ ...loop, stage: 'asking', result: compareRound(loop.start, captureGame(), loop.steps) });
}

function cancelLoop() {
  setLoop(null);
  announce('Loop cancelled');
}

// ---------- What one round does ----------

function subtract(after, before) {
  return Object.fromEntries([...new Set([...Object.keys(after), ...Object.keys(before)])]
    .map((key) => [key, (after[key] || 0) - (before[key] || 0)]).filter(([, amount]) => amount));
}

// Where a card is, and whether it can be used again.
function describeState({ fields }) {
  if (fields.zone === 'hand') return 'in hand';
  if (fields.pile) return `in ${fields.pile === 'command' ? 'the command zone' : fields.pile}`;
  return fields.tapped ? 'tapped' : 'in play';
}

function isInPlayState({ fields }) {
  return fields.zone === 'playmat' && !fields.pile;
}

// The damage and life in the words of what happened, as [{ amount, words }]. The app doesn't
// follow life, so these are only shown.
function readHits(steps) {
  const hits = new Map();
  for (const { text } of steps) {
    if (text.includes('\u2022')) continue; // the app can't tell which one was chosen
    const found = [
      ...[...text.matchAll(/\bdeals? (\d+) damage to ((?:any|each|target)\b[^.,;]*?)(?= and\b|[.,;]|$)/gi)].map(([, amount, who]) => [amount, `damage to ${who}`]),
      ...[...text.matchAll(/\b((?:each|target) (?:player|opponent)) loses (\d+) life\b/gi)].map(([, who, amount]) => [amount, `life lost by ${who.toLowerCase()}`]),
      ...[...text.matchAll(/\byou gain (\d+) life\b/gi)].map(([, amount]) => [amount, 'life for me']),
    ];
    for (const [amount, words] of found) hits.set(words, (hits.get(words) || 0) + Number(amount));
  }
  return [...hits].map(([words, amount]) => ({ amount, words }));
}

// Works out what each round adds. problems says why it might not be able to go round again.
function compareRound(start, end, steps) {
  const problems = [];
  const counters = [];
  const pings = []; // for Crystal, see triggers.js
  const before = new Map(start.cards.map((entry) => [entry.card, entry]));
  const kept = new Set();
  for (const entry of end.cards) {
    const old = before.get(entry.card);
    if (!old) continue;
    kept.add(entry.card);
    const { card, fields } = entry;
    const isHidden = fields.zone === 'hand' || fields.faceDown;
    if (describeState(entry) !== describeState(old)) problems.push(`${isHidden ? 'A card' : card.name} is ${describeState(entry)}`);
    else if (fields.flipped !== old.fields.flipped) problems.push(`${card.name} is on its other side`);
    if ((entry.timesCast || 0) > (old.timesCast || 0)) problems.push(`${card.name} costs {2} more each time`);
    if (fields.pings > old.fields.pings) pings.push({ card, amount: fields.pings - old.fields.pings });
    if (!isInPlayState(entry) && fields.pile !== 'exile') continue;
    for (const [name, amount] of Object.entries(subtract(fields.counters, old.fields.counters))) {
      if (amount > 0) counters.push({ card, name, amount });
      else problems.push(`${card.name} has fewer ${name} counters`);
    }
  }

  // A card that left and came back, or a token that was replaced, is the same as before.
  const lost = start.cards.filter(({ card }) => !kept.has(card));
  const tokens = new Map();
  let drawn = 0;
  let milled = 0;
  for (const entry of end.cards.filter(({ card }) => !kept.has(card))) {
    const { fields } = entry;
    const same = lost.findIndex((old) => old.fields.data.name === fields.data.name && describeState(old) === describeState(entry));
    if (same !== -1) lost.splice(same, 1);
    else if (fields.token && isInPlayState(entry)) {
      const key = `${fields.data.name} ${fields.tapped}`;
      const token = tokens.get(key) ?? { data: fields.data, tapped: fields.tapped, amount: 0 };
      tokens.set(key, { ...token, amount: token.amount + 1 });
    } else if (fields.zone === 'hand') drawn += 1;
    else if (fields.pile === 'graveyard') milled += 1;
    else problems.push(`${fields.faceDown ? 'A new card' : fields.data.name} is ${describeState(entry)}`);
  }
  lost.forEach(({ fields }) => problems.push(`${fields.zone === 'hand' ? 'A card in hand' : fields.data.name} is gone`));

  const mana = subtract(end.pool, start.pool);
  const limited = end.floating.map((entry) => {
    const old = start.floating.find((other) => isSameFloating(entry, other));
    return { ...entry, mana: subtract(entry.mana, old?.mana ?? {}) };
  });
  const spent = [mana, ...limited.map((entry) => entry.mana)].flatMap(Object.entries).filter(([, amount]) => amount < 0);
  spent.forEach(([color, amount]) => problems.push(`${-amount} {${color}} less than before`));
  if (end.stack.length > start.stack.length) problems.push('The stack has more on it');

  const isGain = ([, amount]) => amount > 0;
  return {
    problems: [...new Set(problems)],
    counters,
    pings,
    tokens: [...tokens.values()],
    drawn,
    milled,
    mana: Object.fromEntries(Object.entries(mana).filter(isGain)),
    limited: limited.map((entry) => ({ ...entry, mana: Object.fromEntries(Object.entries(entry.mana).filter(isGain)) }))
      .filter((entry) => Object.keys(entry.mana).length),
    spells: end.spellsThisTurn.slice(start.turn === end.turn && start.turnOwner === end.turnOwner ? start.spellsThisTurn.length : 0),
    hits: readHits(steps),
  };
}

function describeResult({ mana, limited, hits, counters, tokens, drawn, milled, spells }, rounds) {
  return [
    describeMana(combineMana({}, mana, rounds)),
    ...limited.map((entry) => `${describeMana(combineMana({}, entry.mana, rounds))} (limited use)`),
    ...hits.map(({ amount, words }) => `${amount * rounds} ${words}`),
    ...counters.map(({ card, name, amount }) => `${amount * rounds} ${name} counter${amount * rounds === 1 ? '' : 's'} on ${card.name}`),
    ...tokens.map(({ data, amount }) => `${amount * rounds} ${data.name}`),
    drawn && `draw ${drawn * rounds}`,
    milled && `mill ${milled * rounds}`,
    spells.length && `${spells.length * rounds} spell${spells.length * rounds === 1 ? '' : 's'} cast`,
  ].filter(Boolean).join(', ') || 'nothing changes';
}

// ---------- The other rounds ----------

// The first round has already been played.
function repeatLoop() {
  if (!isSettled()) {
    announce('Finish the last thing first');
    return;
  }
  const { result, rounds, steps } = loop;
  const more = rounds - 1;
  const message = `Loop \u00d7${rounds}: ${describeResult(result, rounds)}`;
  const notes = [];
  actionLabel ||= message; // for Undo
  isRepeating = true;
  try {
    changeMana(result.mana, more);
    result.limited.forEach(({ card, restriction, mana }) => floatMana(card, combineMana({}, mana, more), restriction));
    for (const { card, name, amount } of result.counters) {
      if (!cards.includes(card)) continue;
      card.counters[name] = clamp(counterCount(card, name) + amount * more, 0, MAX_COUNTERS);
      showCounters(card);
    }
    if (more) result.pings.forEach(({ card, amount }) => addPings(card, amount * more));
    for (const token of result.tokens) addLoopTokens(steps.at(-1).card, token, more, notes);
    if (result.milled && more) millCards(steps.at(-1).card, result.milled * more);
    if (result.drawn && more) drawCards('Loop: drew', result.drawn * more);
    if ((result.milled || result.drawn) && !library.length) notes.push('the library is empty');
    const spells = Array.from({ length: Math.min(more, MAX_LOOP_SPELLS) }, () => result.spells).flat();
    spellsThisTurn.push(...spells.slice(0, MAX_LOOP_SPELLS));
  } finally {
    isRepeating = false;
  }
  setLoop(null);
  announce([message, ...notes].join('. '), 7000);
}

function addLoopTokens(source, { data, tapped, amount }, more, notes) {
  const total = amount * more;
  const shown = Math.min(total, MAX_LOOP_TOKENS);
  for (let i = 0; i < shown; i++) {
    const { x, y } = findFreeSpot(source);
    createCard({ ...data, commandRaise: undefined }, 'playmat', x, y, { token: true, tapped });
  }
  if (shown < total) notes.push(`only ${shown} of the ${total} new ${data.name} fit on the playmat`);
}

// ---------- The box on the playmat ----------

// Like "Tap, pay {2}: untap all nonland permanents".
function loopCaption({ label, text, mana }) {
  const pick = (sign) => manaLabel(Object.fromEntries(Object.entries(mana)
    .filter(([, amount]) => amount * sign > 0).map(([color, amount]) => [color, amount * sign])));
  const [gained, spent] = [pick(1), pick(-1)];
  const how = [label === 'Trigger' ? '' : label, spent && `pay ${spent}`].filter(Boolean).join(', ');
  const what = gained ? `+${gained}` : label !== 'Cast' && shorten(text, CAPTION_LENGTH);
  return capitalize([how, what].filter(Boolean).join(': '));
}

// Neighbours that are the same are counted together.
function loopGroups() {
  const groups = [];
  for (const step of loop.steps) {
    const caption = loopCaption(step);
    const last = groups.at(-1);
    if (last && last.step.name === step.name && last.caption === caption) last.count += 1;
    else groups.push({ step, caption, count: 1 });
  }
  return groups;
}

function createLoopStep({ step, caption, count }) {
  const box = createPart(document, 'div', 'loop-step');
  const picture = createPart(document, 'div', 'loop-card', step.image ? '' : step.name);
  if (step.image) {
    const image = createPart(document, 'img', '');
    image.src = step.image;
    image.alt = step.name;
    image.draggable = false; // so dragging it moves the box
    picture.append(image);
    drawTextBox(image, step.data); // see textbox.js
  }
  if (count > 1) picture.append(createPart(document, 'span', 'stack-count', `\u00d7${count}`));
  const words = createPart(document, 'p', '');
  showWithSymbols(words, caption);
  box.title = step.text;
  box.append(picture, words);
  return box;
}

function createLoopButton(label, onClick, isMain = false) {
  const button = createButton(label, onClick);
  button.classList.toggle('primary', isMain);
  return button;
}

function showLoop() {
  loopBox.hidden = !loop;
  if (!loop) {
    loopBox.replaceChildren();
    return;
  }
  const row = createPart(document, 'div', 'loop-row');
  if (loop.stage === 'recording') {
    const count = loop.steps.length;
    row.append(createPart(document, 'strong', '', `Showing a loop: ${count} step${count === 1 ? '' : 's'}`),
      createLoopButton('End of loop', endLoop, true), createLoopButton('Cancel', cancelLoop));
    loopBox.replaceChildren(row);
    return;
  }

  const { result, rounds, stage } = loop;
  const isWaitingForThem = stage === 'waiting';
  const title = createPart(document, 'p', 'loop-result');
  showWithSymbols(title, isWaitingForThem ? `Loop \u00d7${rounds}: ${describeResult(result, rounds)}`
    : `Loop, each round: ${describeResult(result, 1)}`);
  const groups = loopGroups();
  const list = createPart(document, 'div', 'loop-steps');
  list.classList.toggle('small', groups.length > BIG_LOOP_STEPS);
  list.append(...groups.slice(0, MAX_LOOP_STEPS).map(createLoopStep));
  if (groups.length > MAX_LOOP_STEPS) list.append(createPart(document, 'span', '', `and ${groups.length - MAX_LOOP_STEPS} more`));

  const parts = [title, list];
  if (isWaitingForThem) {
    row.append(createPart(document, 'span', '', 'Any responses?'), createLoopButton('It happens', repeatLoop, true),
      createLoopButton('Change number', () => setLoop({ ...loop, stage: 'asking' })));
  } else {
    if (result.problems.length) {
      const problems = createPart(document, 'p', 'loop-problems');
      showWithSymbols(problems, `Not back to how it started: ${shorten(result.problems.join(', '), 200)}.`);
      parts.push(problems);
    }
    const input = createPart(document, 'input', '');
    Object.assign(input, { type: 'number', min: 1, max: MAX_ROUNDS, value: rounds ?? 100 });
    input.setAttribute('aria-label', 'How many times in all');
    const confirm = () => setLoop({ ...loop, stage: 'waiting', rounds: clamp(Math.floor(Number(input.value)) || 1, 1, MAX_ROUNDS) });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') confirm(); });
    row.append(createPart(document, 'span', '', 'Times in all'), input,
      createLoopButton(result.problems.length ? 'Repeat anyway' : 'Repeat', confirm, true),
      createLoopButton('Add more steps', () => setLoop({ ...loop, stage: 'recording' })));
  }
  row.append(createLoopButton('Cancel', cancelLoop));
  loopBox.replaceChildren(...parts, row);
}

// It can be dragged out of the way of the cards under it.
let loopDrag = null;

loopBox.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('button, input')) return;
  loopDrag = { x: e.pageX - loopBox.offsetLeft, y: e.pageY - loopBox.offsetTop };
  loopBox.setPointerCapture(e.pointerId);
});
loopBox.addEventListener('pointermove', (e) => {
  if (!loopDrag) return;
  homes.set(loopBox, { left: e.pageX - loopDrag.x, top: e.pageY - loopDrag.y }); // see boxes.js
  arrangeBoxes();
});
for (const type of ['pointerup', 'pointercancel']) {
  loopBox.addEventListener(type, () => { loopDrag = null; });
}

// ---------- The button in the hand window ----------

function setUpLoop(find) {
  const button = find('start-loop');
  updateLoopButton = () => {
    button.textContent = loop ? (loop.stage === 'recording' && 'End of loop') || 'Cancel loop' : 'Start loop';
  };
  button.addEventListener('click', () => {
    if (!loop) startLoop();
    else if (loop.stage === 'recording') endLoop();
    else cancelLoop();
  });
  updateLoopButton();
}
