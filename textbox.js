// Cards that swap text boxes with another creature, like Deadpool, Trading Card. The other
// card's text box is drawn over this one's, and its text is used instead. Everything outside
// the box stays, including the size.
// Uses functions from app.js, enter.js, mana.js, tokens.js, triggers.js and untap.js.
//
// A changed card's data has textBox, the box it has now, and printed, its data without the
// change, as copies of it don't have the other text.

const EXCHANGES_BOX = /^as .+? enters(?: the battlefield)?, you may exchange (?:his|her|its|their|this creature's) text box and another creature's/i;

let exchanging = null; // while the search is open: { card, isEntering }
let doneExchanging = null; // the card whose choice was just made, while the rest of it enters

function canExchange(card) {
  return linesOf(card).some((line) => EXCHANGES_BOX.test(line));
}

// Whether a card's choice comes before its enter abilities, and what it triggers.
function exchangesFirst(card) {
  return card !== doneExchanging && canExchange(card);
}

// ---------- Choosing ----------

// Uses the T menu's search, with your own creatures listed until something is typed.
function askToExchange(card, isEntering = true) {
  closeCounterMenu();
  closeTokenMenu();
  menuCard = card;
  exchanging = { card, isEntering };
  document.getElementById('token-title').textContent = `${shownName(card)}: swap text boxes with which creature?`;
  document.getElementById('close-tokens').textContent = "Don't swap";
  tokenSearch.placeholder = 'Search for a creature';
  tokenSearch.value = '';
  tokenMenu.classList.add('swapping'); // hides the rest of the menu
  clearResults();
  showOwnCreatures();
  placeMenu(tokenMenu, card);
  window.focus();
  tokenSearch.focus();
}

// Pictures of your other creatures in play with these words in their names.
function ownCreatures(text = '') {
  const words = text.toLowerCase().split(/\s+/);
  return cardsInPlay('creature', exchanging.card, true)
    .filter((card) => card !== exchanging.card && words.every((word) => card.name.toLowerCase().includes(word)))
    .map((card) => createPicture({ name: card.name, image: shownImage(card) }, () => exchangeWith(card, card)));
}

function showOwnCreatures() {
  const own = ownCreatures();
  searchStatus.textContent = own.length ? 'Yours in play:' : '';
  tokenResults.replaceChildren(...own);
}

// other is one of your cards, or { data } for another player's.
function exchangeWith(other, ownCard = null) {
  const { card } = exchanging;
  const mine = textBoxOf(card);
  changeTextBox(card, textBoxOf(other));
  if (ownCard) changeTextBox(ownCard, mine);
  announce(`${card.name} swapped text boxes with ${other.data.name}`);
  closeTokenMenu();
}

// Runs when the menu closes, whether or not a creature was chosen.
function stopExchange() {
  if (!exchanging) return;
  const { card, isEntering } = exchanging;
  exchanging = null;
  tokenMenu.classList.remove('swapping');
  document.getElementById('close-tokens').textContent = 'Close';
  tokenSearch.placeholder = 'Find any other card or token';
  if (isEntering) whenFree(card, () => finishEntering(card));
}

// The rest of entering, with the text it has now.
function finishEntering(card) {
  doneExchanging = card;
  try {
    useEnterAbilities(card);
    triggerOnEnter([card]);
  } finally {
    doneExchanging = null;
  }
}

// For the T menu, to swap after all.
function exchangeButtons(card) {
  if (!isOnBattlefield(card) || !currentFace(card) || card.data.textBox || !canExchange(card)) return [];
  return [createButton('Swap text boxes with a creature', () => askToExchange(card, false))];
}

// ---------- Changing the text ----------

function shownImage(card) {
  return (card.flipped && card.data.backImage) || card.image || card.data.image;
}

// The text box a card has now, as { name, image, frame, text, tokens }. The name is the card
// it was printed on.
function textBoxOf(card) {
  const { data } = card;
  const names = data.name.split(' // ');
  return data.textBox ?? {
    name: (card.flipped && names[1]) || names[0],
    image: shownImage(card),
    frame: data.frame,
    text: currentFace(card)?.text ?? '',
    tokens: data.tokens,
  };
}

// Where the text says its own name, it now means the card that has it.
function renameText({ name, text }, newName) {
  return [name, name.split(',')[0]].reduce((words, own) => {
    const pattern = own.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return words.replace(new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'gu'), () => newName);
  }, text);
}

function changeTextBox(card, textBox) {
  const { flipped } = card;
  const printed = printedData(card.data);
  const text = renameText(textBox, card.name.split(/,| \/\/ /)[0]);
  card.original ??= card.data;
  setIdentity(card, {
    ...card.data, text, textBox, printed, tokens: textBox.tokens, faces: printed.faces.map((face) => ({ ...face, text })),
  });
  card.flipped = flipped;
  showSide(card, 'playmat');
  showSide(card, 'hand');
}

// What a copy of this card would be.
function printedData(data) {
  return data.printed ?? data;
}

// ---------- Drawing ----------

const PICTURE_WIDTH = 488; // Scryfall's normal size
const PICTURE_HEIGHT = 680;
const OLD_BOX = { x: 48, y: 408, width: 390, height: 197, isOld: true };
const TEXT_BOXES = {
  1993: OLD_BOX,
  1997: OLD_BOX,
  2003: { x: 37, y: 424, width: 413, height: 194 },
  2015: { x: 36, y: 427, width: 416, height: 201 },
};
// The size covers this corner of the box, except on old cards. As parts of the box.
const SIZE_LEFT = 0.815;
const SIZE_TOP = 0.87;

let lastTextBoxId = 0;

function createSvg(doc, tag, attributes) {
  const el = doc.createElementNS('http://www.w3.org/2000/svg', tag);
  Object.entries(attributes).forEach(([key, value]) => el.setAttribute(key, value));
  return el;
}

// Part of a card's picture, moved and stretched to fill another place.
function createPatch(doc, image, from, to) {
  const across = to.width / from.width;
  const down = to.height / from.height;
  return createSvg(doc, 'image', {
    href: image,
    width: PICTURE_WIDTH,
    height: PICTURE_HEIGHT,
    preserveAspectRatio: 'none',
    transform: `translate(${to.x - from.x * across} ${to.y - from.y * down}) scale(${across} ${down})`,
  });
}

// The corners of a box, clockwise from the top left. One with a corner cut out has six.
function boxPoints({ x, y, width, height }, corner = null) {
  const [right, bottom] = [x + width, y + height];
  return corner ? [[x, y], [right, y], [right, corner.y], [corner.x, corner.y], [corner.x, bottom], [x, bottom]]
    : [[x, y], [right, y], [right, bottom], [x, bottom]];
}

function createClip(doc, points) {
  const id = `text-box-${++lastTextBoxId}`;
  const clip = createSvg(doc, 'clipPath', { id });
  clip.append(createSvg(doc, 'polygon', { points: points.map((point) => point.join()).join(' ') }));
  return { clip, use: `url(#${id})` };
}

// A ragged strip along the edge of a box, like the paper Deadpool's sword cuts on his card.
// It's the same every time, so it doesn't change whenever the card is drawn.
function tornEdge(points) {
  let seed = 7;
  const between = (least, most) => {
    seed = (seed * 16807) % 2147483647;
    return least + (seed / 2147483647) * (most - least);
  };
  const outer = [];
  const inner = [];
  points.forEach(([x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length];
    const [lastX, lastY] = points.at(i - 1);
    const length = Math.hypot(nextX - x, nextY - y);
    const [across, down] = [(nextX - x) / length, (nextY - y) / length];
    const before = Math.hypot(x - lastX, y - lastY);
    const [lastAcross, lastDown] = [(x - lastX) / before, (y - lastY) / before];
    // Both sides meet at the corner itself. Outwards is to the left of the way it goes.
    const place = (away) => [x + (down + lastDown) * away, y - (across + lastAcross) * away];
    outer.push(place(3));
    inner.push(place(-2));
    for (let along = between(6, 14); along < length - 6; along += between(5, 15)) {
      const step = (away) => [x + across * along + down * away, y + down * along - across * away];
      outer.push(step(between(1, 4)));
      inner.push(step(-between(0.5, 5)));
    }
  });
  const path = (list) => `M${list.map((point) => point.map((value) => value.toFixed(1)).join(' ')).join('L')}Z`;
  return path(outer) + path(inner);
}

function createTextBox(doc, { textBox, printed }, fit) {
  const to = TEXT_BOXES[printed.frame] ?? TEXT_BOXES[2015];
  const source = TEXT_BOXES[textBox.frame] ?? TEXT_BOXES[2015];
  // Old cards have no room for the stamp at the bottom of new ones.
  const from = to.isOld && !source.isOld ? { ...source, height: 194 } : source;
  const svg = createSvg(doc, 'svg', { viewBox: `0 0 ${PICTURE_WIDTH} ${PICTURE_HEIGHT}`, preserveAspectRatio: fit });
  Object.assign(svg.style, { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', pointerEvents: 'none' });

  const add = (points, patch) => {
    const { clip, use } = createClip(doc, points);
    const group = createSvg(doc, 'g', { 'clip-path': use });
    group.append(patch);
    svg.append(clip, group);
  };
  const x = to.x + to.width * SIZE_LEFT;
  const y = to.y + to.height * SIZE_TOP;
  const corner = { x, y, width: to.x + to.width - x, height: to.y + to.height - y };
  add(boxPoints(to, to.isOld && source.isOld ? null : corner), createPatch(doc, textBox.image, from, to));
  // An old card's size is below its box, so the corner is filled from the edge above it.
  if (to.isOld && !source.isOld) {
    const edge = { x: from.x + from.width * 0.98, y: from.y + from.height * 0.7, width: 3, height: 20 };
    add(boxPoints(corner), createPatch(doc, textBox.image, edge, corner));
  }
  svg.append(createSvg(doc, 'path', {
    d: tornEdge(boxPoints(to, to.isOld ? null : corner)),
    fill: '#c9ccd8',
    'fill-rule': 'evenodd',
    stroke: '#43465a',
    'stroke-width': 0.8,
  }));
  return svg;
}

// Draws a card's changed text box over its picture, or takes it away. fit is how the picture
// fills its place: 'none' stretches it, and 'xMidYMid meet' leaves space around it.
function drawTextBox(picture, data, isHidden = false, fit = 'none') {
  const textBox = isHidden ? null : data?.textBox ?? null;
  if ((picture.textBox ?? null) === textBox) return;
  picture.drawnBox?.remove();
  picture.textBox = textBox;
  picture.drawnBox = textBox && createTextBox(picture.ownerDocument, data, fit);
  if (textBox) picture.after(picture.drawnBox);
}
