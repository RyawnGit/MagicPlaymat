// The stack: a list of spells, triggers and abilities waiting to resolve, shown on the
// playmat. Your own spells and triggers are added by themselves when casting triggers
// something, or several things trigger at once, and abilities used while holding H. They're ordered and resolved on the
// playmat, and do what they say then (see triggers.js). Anything else is added by hand from
// a panel in the hand window, and only keeps track of the order.
// Uses functions from app.js, deck.js, enter.js and inspect.js.

const PLAYERS_KEY = 'playmat-players'; // the names given to the players
const DEFAULT_PLAYERS = ['Me', 'Player 2', 'Player 3', 'Player 4'];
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
const stackText = document.getElementById('stack-text'); // for the row being hovered over
const savedPlayers = readSaved(PLAYERS_KEY);
const players = DEFAULT_PLAYERS.map((name, i) => savedPlayers?.[i] || name);
const commonImages = new Map(); // name -> picture, loaded when the panel first opens

// Each is { name, image, kind, player }. The last one is on top, so it resolves
// first. player is a position in players. Ones added by triggers.js also have run, which
// does what it says, card, and again: how to do it after a refresh (see undo.js). Triggers have
// text and batch: which ones happened together. Spells have spellCard, the card being cast.
let stack = [];
let updateStackPanel = () => {}; // set each time the hand window opens
let resolvingAll = false;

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
  updateStackPanel();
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
  return a.kind === 'Trigger' && b.kind === 'Trigger' && a.batch === b.batch;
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
    return; // tries again the next time the panel opens
  }
  stack.forEach((item) => { item.image ??= commonImages.get(item.name); });
  showStack();
}

// ---------- On the playmat ----------

function createPart(doc, tag, className, text = '') {
  const el = doc.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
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
  if (item.run && i > 0 && canSwap(groups[i - 1].item, item)) row.append(createUpButton(i));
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
  title.append(createPart(document, 'strong', '', `Stack ${stack.length}`));
  if (stack.at(-1)?.run) { // only your own can be resolved from the playmat
    const all = createButton('All', resolveAll);
    all.title = 'Resolve all';
    title.append(createButton('Resolve', resolveTop), all);
  }
  stackText.hidden = true; // what it was about may be gone
  stackBox.hidden = !stack.length;
  stackBox.replaceChildren(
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
  if (e.button !== 0 || e.target.closest('button')) return;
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

// ---------- The panel in the hand window ----------

function setUpStack(find) {
  const doc = find('stack-panel').ownerDocument;
  const quickList = find('stack-quick');
  let player = 0; // who the next one added belongs to
  let showsCommon = true; // or the triggers already on the stack

  const playerRows = players.map((name, i) => {
    const row = createPart(doc, 'label', 'stack-player-choice');
    const radio = doc.createElement('input');
    radio.type = 'radio';
    radio.name = 'stack-player';
    radio.checked = i === player;
    radio.addEventListener('change', () => { player = i; });
    const text = doc.createElement('input');
    text.value = name;
    text.maxLength = 16;
    text.spellcheck = false;
    text.setAttribute('aria-label', `Name of player ${i + 1}`);
    text.style.borderColor = PLAYER_COLORS[i];
    // Clicking a name chooses that player too.
    text.addEventListener('focus', () => {
      radio.checked = true;
      player = i;
    });
    text.addEventListener('input', () => {
      players[i] = text.value.trim() || DEFAULT_PLAYERS[i];
      store(PLAYERS_KEY, players);
      showStack();
      updateStackPanel();
    });
    row.append(radio, text);
    return row;
  });
  find('stack-players').replaceChildren(...playerRows);

  // The card in the inspect area is the one to add: the last clicked or searched for.
  function addInspected(kind) {
    if (!inspected) return;
    const { data, flipped } = inspected;
    addToStack(data.name, (flipped && data.backImage) || data.image, kind, player);
  }
  const kindButtons = ['Spell', 'Trigger', 'Ability'].map((kind) =>
    createButton(kind, () => addInspected(kind)));
  find('stack-add').replaceChildren(...kindButtons);

  function showQuickList() {
    find('stack-common').classList.toggle('active', showsCommon);
    find('stack-repeat').classList.toggle('active', !showsCommon);
    if (showsCommon) {
      quickList.replaceChildren(...COMMON_TRIGGERS.map((name) =>
        createButton(name, () => addToStack(name, commonImages.get(name), 'Trigger', player))));
      return;
    }
    const triggers = stack.filter((item, i) => item.kind === 'Trigger'
      && stack.findIndex((other) => isSameOnStack(item, other)) === i);
    quickList.replaceChildren(...triggers.map((item) => {
      const button = createButton(`${item.name} \u00b7 ${players[item.player]}`,
        () => addToStack(item.name, item.image, 'Trigger', item.player));
      button.style.borderColor = PLAYER_COLORS[item.player];
      return button;
    }));
    if (!triggers.length) quickList.textContent = 'No triggers on the stack yet.';
  }

  function showItems() {
    find('stack-items').replaceChildren(...stackGroups().map(({ item, count, first }, i, groups) => {
      const row = createPart(doc, 'div', 'stack-item');
      const label = createPart(doc, 'span', '',
        `${first}. ${item.name}${count > 1 ? ` \u00d7${count}` : ''} \u00b7 ${players[item.player]}`);
      label.style.color = PLAYER_COLORS[item.player];
      if (item.text) label.append(createPart(doc, 'small', '', shorten(capitalize(item.text), 90)));
      const up = createUpButton(i);
      up.disabled = i === 0 || !canSwap(groups[i - 1].item, item);
      if (up.disabled) up.title = 'Only triggers that happened at the same time can swap';
      const remove = createButton('Remove', () => removeFromStack(item));
      remove.title = 'Countered, or added by mistake';
      row.append(label, up, remove);
      return row;
    }));
    if (!stack.length) find('stack-items').textContent = 'Nothing yet. Add the first spell first, or hold H while using an ability.';
  }

  updateStackPanel = () => {
    find('stack-card').textContent = inspected?.data.name ?? 'Click or search for a card';
    kindButtons.forEach((button) => { button.disabled = !inspected; });
    find('resolve-top').disabled = !stack.length;
    find('resolve-all').disabled = !stack.at(-1)?.run;
    find('clear-stack').disabled = !stack.length;
    find('open-stack').textContent = stack.length ? `Stack (${stack.length})` : 'Stack';
    showQuickList();
    showItems();
  };

  find('stack-common').addEventListener('click', () => {
    showsCommon = true;
    showQuickList();
  });
  find('stack-repeat').addEventListener('click', () => {
    showsCommon = false;
    showQuickList();
  });
  find('resolve-top').addEventListener('click', resolveTop);
  find('resolve-all').addEventListener('click', resolveAll);
  find('clear-stack').addEventListener('click', () => {
    setStack([]);
    announce('Stack cleared');
  });
  find('open-stack').addEventListener('click', () => {
    updateStackPanel();
    find('stack-panel').hidden = false;
    loadCommonTriggers();
  });
  find('close-stack').addEventListener('click', () => { find('stack-panel').hidden = true; });
  updateStackPanel();
}
