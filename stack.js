// The stack: a list of spells, triggers and abilities waiting to resolve, shown on the
// playmat. Your own spells and triggers are added by themselves when casting triggers
// something, or several things trigger at once, and abilities used while holding H. They're ordered and resolved on the
// playmat, and do what they say then (see triggers.js). Anything else is added by hand in the
// same box, and only keeps track of the order.
// Uses functions from app.js, boxes.js, deck.js, enter.js and tokens.js.

const PLAYERS_KEY = 'playmat-players'; // the names given to the players
const SEAT_KEY = 'playmat-seat'; // which seat is yours, counting from 0
const PLAYER_COLORS = ['#6fd3ff', '#ff9d6f', '#9be36f', '#e39bff'];
const MAX_STACK_ROWS = 9; // shown on the playmat under the next one to resolve
const COMMON_TRIGGERS = [
  'Rhystic Study', 'Mystic Remora', 'Esper Sentinel', 'Smothering Tithe', 'Orcish Bowmasters',
  'Faerie Mastermind', 'Trouble in Pairs', 'Consecrated Sphinx', 'Archivist of Oghma',
  'Ragavan, Nimble Pilferer', 'Sheoldred, the Apocalypse', 'Talion, the Kindly Lord',
  'Beast Whisperer', 'Guardian Project', 'Aetherflux Reservoir', 'Blood Artist',
  'Zulaport Cutthroat', "Thassa's Oracle", 'Hullbreaker Horror',
];

const stackBox = document.getElementById('stack');
const stackList = document.getElementById('stack-list');
const stackText = document.getElementById('stack-text'); // for the row being hovered over
const commonImages = new Map(); // name -> picture, loaded the first time one is added

// Each is { name, image, kind, player }. The last one is on top, so it resolves
// first. player is a position in players. Ones added by triggers.js also have run, which
// does what it says, card, and again: how to do it after a refresh (see undo.js). Triggers have
// text and batch: which ones happened together. Spells have spellCard, the card being cast.
let stack = [];
let resolvingAll = false;

// ---------- The players ----------

// You're always the first in these, wherever you sit. Names are empty until they're typed in.
const playerNames = PLAYER_COLORS.map((color, i) => {
  const saved = readSaved(PLAYERS_KEY)?.[i] ?? '';
  return /^(?:Me|Player \d)$/.test(saved) ? '' : saved; // older versions saved these too
});
const players = []; // what each is called
let mySeat = readSaved(SEAT_KEY) ?? 0;
let showPlayerNames = () => {}; // set each time the hand window opens

// The players in the order of their seats.
function seatOrder() {
  const order = [1, 2, 3];
  order.splice(mySeat, 0, 0);
  return order;
}

function namePlayers() {
  seatOrder().forEach((player, seat) => {
    players[player] = playerNames[player] || (player ? `Player ${seat + 1}` : 'Me');
  });
}

function playersChanged() {
  namePlayers();
  showStackPlayers();
  showPlayerNames();
  showStack();
  updateTurn(); // also shows the seats and the table
}

namePlayers();

// ---------- The stack itself ----------

function isSameOnStack(a, b) {
  return a.name === b.name && a.kind === b.kind && a.player === b.player
    && a.text === b.text && a.batch === b.batch;
}

// From the top down, with neighbours that are the same counted together. first is the
// group's lowest number, counting up from 1 at the bottom of the stack.
function stackGroups() {
  const groups = [];
  [...stack].reverse().forEach((item, i) => {
    const last = groups.at(-1);
    const first = stack.length - i;
    if (last && isSameOnStack(last.item, item)) Object.assign(last, { count: last.count + 1, first });
    else groups.push({ item, count: 1, first });
  });
  return groups;
}

function setStack(items) {
  stack = items;
  showStack();
  showStackButton();
}

// Adds your own spells and triggers. New ones with an order to choose stop "Resolve all".
function addWaiting(items, hasOrder) {
  if (hasOrder) resolvingAll = false;
  setStack([...stack, ...items]);
}

function addToStack(name, image, kind, player) {
  setStack([...stack, { name, image, kind, player }]);
}

function describeOnStack({ name, kind, player }) {
  return `${name} (${players[player]}, ${kind.toLowerCase()})`;
}

function resolveTop() {
  const item = stack.at(-1);
  if (!item) return;
  if (item.run && (isBusy() || isWaiting)) { // see enter.js
    announce('Finish the last one first');
    return;
  }
  setStack(stack.slice(0, -1));
  announce(`Resolved: ${describeOnStack(item)}`);
  if (!item.run) return;
  cancelUntaps = false;
  item.run();
}

// Resolves your own triggers one after another, waiting for each one's questions.
async function resolveAll() {
  if (resolvingAll) return;
  resolvingAll = true;
  // The last one's questions can add more, like how many times Curiosity triggers.
  while (resolvingAll && (stack.at(-1)?.run || isBusy() || isWaiting)) {
    if (!isBusy() && !isWaiting) resolveTop();
    await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
  }
  resolvingAll = false;
}

// For something countered, or added by mistake.
function removeFromStack(item) {
  setStack(stack.filter((other) => other !== item));
  announce(`Removed from the stack: ${describeOnStack(item)}`);
}

// A spell that leaves the playmat before it resolves was countered. What it triggered stays.
function takeOffStack(card) {
  if (picking?.source === card && picking.onEnd) stopPicking(); // still choosing its targets
  if (!stack.some((item) => item.spellCard === card)) return;
  setStack(stack.filter((item) => item.spellCard !== card));
  announce(`${card.name} left the stack, so it doesn't resolve`);
}

// Only triggers that happened at the same time can change places. The app doesn't know when
// ones added by hand happened, so those can swap with each other.
function canSwap(a, b) {
  return a.kind === 'Trigger' && b.kind === 'Trigger' && a.batch === b.batch
    && (a.batch === undefined || a.player === b.player); // turn order decides between players
}

// Swaps a group with the one above it.
function moveUpStack(index) {
  const groups = stackGroups();
  if (!groups[index - 1] || !canSwap(groups[index - 1].item, groups[index].item)) return;
  const parts = [];
  for (const { count } of groups) {
    const taken = parts.reduce((sum, part) => sum + part.length, 0);
    parts.push([...stack].reverse().slice(taken, taken + count));
  }
  [parts[index - 1], parts[index]] = [parts[index], parts[index - 1]];
  setStack(parts.flat().reverse());
}

// Loads pictures for the common triggers. Without them, names still work.
async function loadCommonTriggers() {
  if (commonImages.size) return;
  try {
    const found = await fetchCollection(COMMON_TRIGGERS.map((name) => ({ name })), () => {});
    found.map(toCard).forEach(({ name, image }) => commonImages.set(name, image));
  } catch {
    return; // tries again the next time
  }
  stack.forEach((item) => { item.image ??= commonImages.get(item.name); });
  if (!stackSearch.value.trim()) showCommonTriggers(); // now with pictures
  showStack();
}

// ---------- On the playmat ----------

function createPart(doc, tag, className, text = '') {
  const el = doc.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

function createRowButton(text, title, onClick) {
  const button = createButton(text, onClick);
  button.className = 'stack-tool';
  button.title = title;
  return button;
}

function createUpButton(index) {
  const button = createButton('\u2191', () => moveUpStack(index));
  button.title = 'Move up, to resolve sooner';
  return button;
}

// The top of the card, which has its name on it. Hovering over it shows the rest.
function createStackRow({ item, count }, i, groups) {
  const row = createPart(document, 'div', 'stack-row');
  const top = createPart(document, 'div', 'stack-top', item.image ? '' : item.name);
  top.style.borderColor = PLAYER_COLORS[item.player];
  if (item.image) {
    const image = createPart(document, 'img', '');
    image.src = item.image;
    image.alt = item.name;
    image.draggable = false; // so dragging it moves the whole stack
    top.append(image);
  }
  if (count > 1) top.append(createPart(document, 'span', 'stack-count', `\u00d7${count}`));
  row.append(top);
  // These only show while the pointer is on the row.
  if (item.kind === 'Trigger') row.append(createRowButton('+', 'It triggered again', () => setStack([...stack, { ...item }])));
  row.append(createRowButton('\u2715', 'Remove: countered, or added by mistake', () => removeFromStack(item)));
  if (i > 0 && canSwap(groups[i - 1].item, item)) row.append(createUpButton(i));
  row.addEventListener('pointerenter', () => showStackText(item));
  row.addEventListener('pointerleave', () => { stackText.hidden = true; });
  return row;
}

function showStackText(item) {
  if (stackDrag) return;
  const text = createPart(document, 'p', '');
  showWithSymbols(text, capitalize(item.text ?? ''));
  stackText.replaceChildren(
    createPart(document, 'strong', '', item.name),
    createPart(document, 'span', '', ` ${players[item.player]}, ${item.kind.toLowerCase()}`),
    ...(item.text ? [text] : [])
  );
  stackText.hidden = false;
  arrangeBoxes(); // see boxes.js
}

function showStack() {
  const groups = stackGroups();
  const shown = groups.slice(0, MAX_STACK_ROWS + 1);
  const hidden = groups.slice(shown.length).reduce((sum, { count }) => sum + count, 0);
  const title = createPart(document, 'div', 'stack-title');
  title.append(createPart(document, 'strong', '', `Stack ${stack.length || ''}`));
  if (stack.length) {
    const all = createButton('All', resolveAll);
    all.title = 'Resolve all of yours, until another player\'s';
    all.disabled = !stack.at(-1).run;
    title.append(createButton('Resolve', resolveTop), all);
  }
  const add = createButton(isAddingToStack ? '\u2212' : '+', toggleStackAdding);
  add.title = isAddingToStack ? 'Close' : "Add another player's card";
  add.classList.toggle('active', isAddingToStack);
  title.append(add);
  stackText.hidden = true; // what it was about may be gone
  stackBox.hidden = !stack.length && !isAddingToStack;
  stackAdding.hidden = !isAddingToStack;
  document.getElementById('clear-stack').disabled = !stack.length;
  stackList.replaceChildren(
    title,
    ...shown.map((group, i) => createStackRow(group, i, shown)),
    ...(hidden ? [createPart(document, 'p', '', `and ${hidden} more below`)] : [])
  );
  keepStackInside();
}

function keepStackInside() {
  if (stackBox.hidden) return;
  // Clear of the mana and the turn too, see boxes.js.
  const { left, top } = findClearPlace(rectOf(stackBox), cornerBoxes.filter(isShown).map(rectOf));
  stackBox.style.left = `${left}px`;
  stackBox.style.top = `${top}px`;
  arrangeBoxes(); // the others follow it
}

// It can be dragged out of the way of the cards under it.
let stackDrag = null;

stackBox.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('button, #stack-adding')) return;
  stackText.hidden = true;
  stackDrag = { x: e.pageX - stackBox.offsetLeft, y: e.pageY - stackBox.offsetTop };
  stackBox.setPointerCapture(e.pointerId);
});
stackBox.addEventListener('pointermove', (e) => {
  if (!stackDrag) return;
  stackBox.style.left = `${e.pageX - stackDrag.x}px`;
  stackBox.style.top = `${e.pageY - stackDrag.y}px`;
  keepStackInside();
});
for (const type of ['pointerup', 'pointercancel']) {
  stackBox.addEventListener(type, () => { stackDrag = null; });
}

// ---------- Adding to it by hand ----------

const stackAdding = document.getElementById('stack-adding');
const stackSearch = document.getElementById('stack-search');
const stackChoices = document.getElementById('stack-choices');
let isAddingToStack = false; // whether the bottom part is open
let addingPlayer = 1; // who the next one added belongs to
let addingKind = 'Trigger';
let stackSearchTimer = 0;
let latestStackSearch = 0; // so a slow, older search can't replace a newer one

function toggleStackAdding() {
  isAddingToStack = !isAddingToStack;
  if (isAddingToStack) {
    loadCommonTriggers();
    showStackPlayers();
    showStackKinds();
  }
  clearStackSearch();
  showStack();
}

// The players, where they sit.
function showStackPlayers() {
  document.getElementById('stack-players').replaceChildren(...seatOrder().map((player) => {
    const button = createButton(players[player], () => {
      addingPlayer = player;
      showStackPlayers();
    });
    button.classList.toggle('active', player === addingPlayer);
    button.style.setProperty('--player', PLAYER_COLORS[player]);
    return button;
  }));
}

function moveSeat(seat) {
  mySeat = seat;
  store(SEAT_KEY, mySeat);
  playersChanged();
}

function showStackKinds() {
  document.getElementById('stack-kinds').replaceChildren(...['Spell', 'Trigger', 'Ability'].map((kind) => {
    const button = createButton(kind, () => {
      addingKind = kind;
      showStackKinds();
      if (!stackSearch.value.trim()) showCommonTriggers();
    });
    button.classList.toggle('active', kind === addingKind);
    return button;
  }));
}

// Lists cards to click, as { name, image }, or a message in place of them.
function showStackChoices(choices, message = '') {
  stackChoices.replaceChildren(...(message ? [createPart(document, 'p', '', message)] : []),
    ...choices.map(({ name, image }) => createButton(name, () => {
      clearStackSearch();
      addToStack(name, image, addingKind, addingPlayer);
    })));
  keepStackInside(); // it may be taller now
}

function showCommonTriggers() {
  if (addingKind === 'Trigger') showStackChoices(COMMON_TRIGGERS.map((name) => ({ name, image: commonImages.get(name) })));
  else showStackChoices([], 'Search for the card above.');
}

function clearStackSearch() {
  clearTimeout(stackSearchTimer);
  latestStackSearch += 1;
  stackSearch.value = '';
  showCommonTriggers();
}

stackSearch.addEventListener('input', () => {
  clearTimeout(stackSearchTimer);
  latestStackSearch += 1;
  const thisSearch = latestStackSearch;
  const text = stackSearch.value.trim();
  if (!text) showCommonTriggers();
  if (text.length < 2) return;
  stackSearchTimer = setTimeout(async () => {
    showStackChoices([], 'Searching...');
    try {
      const found = await searchScryfall(text); // see tokens.js
      if (thisSearch === latestStackSearch) showStackChoices(found, found.length ? '' : 'No cards found.');
    } catch (error) {
      if (thisSearch === latestStackSearch) showStackChoices([], errorMessage(error));
    }
  }, SEARCH_DELAY_MS);
});

document.getElementById('clear-stack').addEventListener('click', () => {
  setStack([]);
  announce('Stack cleared');
});

// ---------- In the hand window ----------

// The button there opens the part for adding. The seats are beside it, and names are in Settings.
function setUpStack(find) {
  const doc = find('player-names').ownerDocument;
  showPlayerNames = () => {
    find('player-names').replaceChildren(...seatOrder().map((player) => {
      const input = doc.createElement('input');
      input.value = playerNames[player];
      input.placeholder = players[player];
      input.maxLength = 16;
      input.spellcheck = false;
      input.setAttribute('aria-label', player ? `Name of ${players[player]}` : 'Your name');
      input.style.borderColor = PLAYER_COLORS[player];
      input.addEventListener('change', () => {
        playerNames[player] = input.value.trim();
        store(PLAYERS_KEY, playerNames);
        playersChanged();
      });
      return input;
    }));
  };
  find('open-stack').addEventListener('click', toggleStackAdding);
  showPlayerNames();
  showStackButton();
  showSeats();
}

// Each player's square, with a ring around whose turn it is. Clicking one opens the table, and
// dragging yours changes your seat.
function showSeats() {
  if (!handWindow) return;
  handWindow.document.getElementById('seats').replaceChildren(...seatOrder().map((player, seat) => {
    const button = createButton(player ? String(seat + 1) : 'Me', () => openTable(player)); // see world.js
    button.title = player ? `${players[player]}: see the table` : 'Drag it to your seat, or click it to see the table';
    button.style.setProperty('--player', PLAYER_COLORS[player]);
    button.classList.toggle('own', player === 0);
    button.classList.toggle('current', turn > 0 && player === turnOwner);
    button.classList.toggle('out', outPlayers.includes(player));
    if (!player) letSeatDrag(button);
    return button;
  }));
}

// The seat your square is over after being dragged this far. step is from one square to the next.
function seatAfter(distance, step) {
  return clamp(mySeat + Math.round(distance / step), 0, players.length - 1);
}

// The squares in between move over as yours passes them.
function letSeatDrag(button) {
  let startX = null;
  let hasMoved = false;
  const squares = () => [...button.parentElement.children];
  const stepBetween = ([first, second]) => second.offsetLeft - first.offsetLeft;

  button.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    startX = e.clientX;
    hasMoved = false;
    button.setPointerCapture(e.pointerId);
  });
  button.addEventListener('pointermove', (e) => {
    if (startX === null || (!hasMoved && Math.abs(e.clientX - startX) < CLICK_SLIP)) return;
    hasMoved = true;
    const all = squares();
    const step = stepBetween(all);
    const distance = clamp(e.clientX - startX, -mySeat * step, (all.length - 1 - mySeat) * step);
    const seat = seatAfter(distance, step);
    button.classList.add('dragging');
    all.forEach((square, i) => {
      const passed = i > mySeat && i <= seat ? -step : i < mySeat && i >= seat ? step : 0;
      square.style.transform = `translateX(${square === button ? distance : passed}px)`;
    });
  });
  button.addEventListener('pointerup', (e) => {
    if (startX === null) return;
    const distance = e.clientX - startX;
    startX = null;
    if (hasMoved) moveSeat(seatAfter(distance, stepBetween(squares()))); // draws the squares again
  });
  button.addEventListener('pointercancel', () => {
    startX = null;
    showSeats();
  });
  // Letting go after a drag also counts as a click, which would open the table.
  button.addEventListener('click', (e) => { if (hasMoved) e.stopImmediatePropagation(); }, true);
}

function showStackButton() {
  if (!handWindow) return;
  handWindow.document.getElementById('open-stack').textContent = stack.length ? `Stack (${stack.length})` : 'Stack';
}
