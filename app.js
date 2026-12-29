// Runs both windows: this page is the playmat, and it opens and fills the hand window.

// These sizes and positions match the CSS.
const PLAYMAT_WIDTH = 1280;
const PLAYMAT_HEIGHT = 720;
const CARD_WIDTH = 126;
const CARD_HEIGHT = 176;
const CARDS_PER_EDGE = 14; // library cards for each edge shown
const MAX_THICKNESS = 8; // in pixels
const HAND_TOP = 78; // leaves room for the hand window's mana tracker and buttons
const HAND_GAP = 8;
const LAND_NAME_STEP = 22; // how much of each stacked land shows: its name
const NEW_CARD_STEP = 30; // between new cards when the hand isn't kept straight
const HAND_OPTIONS_KEY = 'playmat-hand'; // the tick boxes for arranging the hand
const ZONE_HEIGHT = 196; // a card, the label under it, and the same small gap above and below the label
const ZONE_TOP = 60; // keeps zones below the mana tracker
const HAND_PEEK = { left: 360, right: 920, top: 645, bottom: 720 }; // where the hand's card backs show
// Degrees between cards, and across the whole fan. reach is from the middle of a card to the
// point they turn around, which is in style.css.
const HAND_FAN = { step: 2.5, maxSpread: 27, reach: 812 };
const OPENING_HAND = 7;
const DEAL_DELAY_MS = 150; // between cards, so the draw is visible
const CLICK_SLIP = 4; // the mouse must move this far before a card is dragged
const SNAP_X = 80; // how close a card must be dropped to snap to a zone
const SNAP_Y = 100;
const TAPPED_MARGIN = (CARD_HEIGHT - CARD_WIDTH) / 2; // a tapped card is this much wider per side
const HAND_DOWN = { centerX: 640, y: 440, step: 40, maxWidth: 940 };
// Two commanders in the command zone are fanned out. shift is how far each is from the middle,
// side and top are how far the fan sticks out of the zone. The angle is in style.css.
const COMMANDER_FAN = { shift: 20, side: 34, top: 7 };
const LINE_DELAY_MS = 600; // before looking up a line of a decklist, as Scryfall allows 2 a second
const FAN_SWAP_MS = 340; // how long two commanders take to swap. Other scrolling is ignored until then
// Tutored cards land in a row under the search notice, starting in the middle.
const TUTOR_Y = 400;
const TUTOR_XS = [577, 711, 443, 845, 309, 979, 175];
const CARD_BACK = 'https://backs.scryfall.io/normal/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg';
const CURRENT_KEY = 'playmat-current'; // the name of the last deck used
const LOOK_PREFIX = 'playmat-look:'; // each deck's colours, pictures and zone positions

const playmat = document.getElementById('playmat');
const openHandButton = document.getElementById('open-hand');
const pileElements = {
  library: document.getElementById('library'),
  graveyard: document.getElementById('graveyard'),
  exile: document.getElementById('exile'),
  command: document.getElementById('command-zone'),
};
const libraryBack = document.getElementById('library-back');
const searchNotice = document.getElementById('search-notice');
const announcement = document.getElementById('announcement');
const backImage = new Image(); // loads the card back early
backImage.src = CARD_BACK;

let handWindow = null;
let cards = []; // every card you can drag, including the library's top card
let library = []; // shuffled, first card is the top
let topCard = null; // the draggable, face-down card on top of the library
let drawCount = 1; // how many cards dragging the top card to the hand draws, set with the mouse wheel
let shuffling = false;
let search = null; // while searching: { source, count, shuffleAfter, found, entering, entersTapped }
let selected = null; // the clicked card, used as the reason for a library search
let topZ = 1;
let gameStarted = false; // until then, zones can be moved but cards can't
let commanderColors = []; // for lands like Command Tower
// While choosing an opening hand: { taken, phase }. taken counts mulligans, and
// phase is 'dealing', 'choosing' or 'bottoming'.
let mulligan = null;

function clamp(value, min, max) {
  return Math.max(min, Math.min(value, max));
}

// Shows opponents what is happening. Nothing in the game happens in private.
let announcementTimer = 0;
function announce(message, duration = 2500) {
  logEvent(message); // see log.js
  actionLabel ||= message; // for Undo, see undo.js
  clearTimeout(announcementTimer);
  showWithSymbols(announcement, message);
  announcement.hidden = false;
  announcementTimer = setTimeout(() => { announcement.hidden = true; }, duration);
}

// ---------- Colours and pictures ----------

const DEFAULT_COLORS = {
  playmat: '#24483a',
  sleeve: '#7a1f2b',
  useCardBack: true,
  playmatImage: null, // uploaded pictures, as data URLs
  sleeveImage: null,
};
const colors = { ...DEFAULT_COLORS };
let currentDeck = ''; // whose look is showing. Empty until a deck is loaded.

function applyColors() {
  for (const win of [window, handWindow]) {
    if (!win) continue;
    const root = win.document.documentElement;
    root.style.setProperty('--playmat-color', colors.playmat);
    root.style.setProperty('--sleeve-color', colors.sleeve);
    const back = colors.useCardBack ? CARD_BACK : colors.sleeveImage;
    root.style.setProperty('--playmat-image', colors.playmatImage ? `url("${colors.playmatImage}")` : 'none');
    root.style.setProperty('--back-image', back ? `url("${back}")` : 'none');
    root.classList.toggle('sleeved', !colors.useCardBack);
  }
}

function changeColors(changes) {
  Object.assign(colors, changes);
  applyColors();
}

// Crops a picture to fill the given size, which also keeps saved decks small.
async function fitPicture(file, width, height) {
  const picture = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const scale = Math.max(width / picture.width, height / picture.height);
  const drawnWidth = picture.width * scale;
  const drawnHeight = picture.height * scale;
  canvas.getContext('2d').drawImage(picture,
    (width - drawnWidth) / 2, (height - drawnHeight) / 2, drawnWidth, drawnHeight);
  picture.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}

// Saves the colours, pictures and zone positions with the current deck.
function saveLook() {
  return store(LOOK_PREFIX + currentDeck, { colors, spots });
}

// Switches to a deck's saved look. Returns false, changing nothing, if it has none.
function loadLook(name) {
  currentDeck = name;
  const look = readSaved(LOOK_PREFIX + name);
  if (!look) return false;
  Object.assign(colors, DEFAULT_COLORS, look.colors);
  for (const [zone, defaultSpot] of Object.entries(DEFAULT_SPOTS)) {
    const saved = look.spots?.[zone];
    const isUsable = Number.isFinite(saved?.x) && Number.isFinite(saved?.y);
    spots[zone] = clampSpot(zone, isUsable ? saved : defaultSpot);
  }
  applyColors();
  applyLayout();
  return true;
}

// ---------- Playmat layout ----------

// Two columns, 20 from each side, and three evenly spaced rows.
const DEFAULT_SPOTS = {
  library: { x: 20, y: 80 },
  command: { x: 20, y: 293 },
  exile: { x: 1134, y: 293 },
  graveyard: { x: 1134, y: 506 },
};
const spots = { ...DEFAULT_SPOTS };
const handOptions = { tidy: true, separateLands: false, bling: true, ...readSaved(HAND_OPTIONS_KEY) };
let hasPartner = false; // whether the command zone needs room for a second card

// How far cards stick out of a zone, at each side and the top.
function fanOf(name) {
  return name === 'command' && hasPartner ? COMMANDER_FAN : { side: 0, top: 0 };
}

// Keeps a zone, and any fanned commanders, on the playmat.
function clampSpot(name, { x, y }) {
  const { side, top } = fanOf(name);
  return {
    x: clamp(x, side, PLAYMAT_WIDTH - CARD_WIDTH - side),
    y: clamp(y, ZONE_TOP + top, PLAYMAT_HEIGHT - ZONE_HEIGHT),
  };
}

function zoneArea(name, { x, y } = spots[name]) {
  const { side, top } = fanOf(name);
  return { left: x - side, right: x + CARD_WIDTH + side, top: y - top, bottom: y + ZONE_HEIGHT };
}

// The areas a zone has to stay clear of.
function otherAreas(name) {
  const zones = Object.keys(spots).filter((other) => other !== name);
  return [...zones.map((zone) => zoneArea(zone)), HAND_PEEK];
}

function overlapsSomething(name, spot = spots[name]) {
  const area = zoneArea(name, spot);
  return otherAreas(name).some((other) =>
    area.left < other.right && area.right > other.left
    && area.top < other.bottom && area.bottom > other.top);
}

// The closest place where a zone fits right beside another. Undefined if there's none.
function closestFreeSpot(name) {
  const { x, y } = spots[name];
  const { side, top } = fanOf(name);
  const distance = (spot) => Math.hypot(spot.x - x, spot.y - y);
  return otherAreas(name)
    .flatMap((other) => [
      { x, y: other.top - ZONE_HEIGHT },
      { x, y: other.bottom + top },
      { x: other.left - CARD_WIDTH - side, y },
      { x: other.right + side, y },
    ])
    .map((spot) => clampSpot(name, spot))
    .filter((spot) => !overlapsSomething(name, spot))
    .sort((a, b) => distance(a) - distance(b))[0];
}

// Makes room for a second commander, or takes that room away again.
function fitCommandZone(commanderCount) {
  hasPartner = commanderCount > 1;
  spots.command = clampSpot('command', spots.command);
  if (overlapsSomething('command')) spots.command = closestFreeSpot('command') ?? spots.command;
  applyLayout();
}

function resetLayout() {
  Object.assign(spots, DEFAULT_SPOTS);
  fitCommandZone(cards.filter((card) => card.pile === 'command').length);
}

// Moves the zones, and the cards in them, to their spots.
function applyLayout() {
  for (const [name, el] of Object.entries(pileElements)) {
    el.style.left = `${spots[name].x}px`;
    el.style.top = `${spots[name].y}px`;
  }
  for (const card of cards) {
    if (!card.inLibrary && !card.pile) continue;
    Object.assign(card, card.inLibrary ? spots.library : pileSpot(card, card.pile));
    render(card);
  }
  arrangeCommanders();
}

// Fans out two commanders in the command zone. One on its own is straight.
function arrangeCommanders() {
  const inZone = cards.filter((card) => card.pile === 'command');
  for (const card of cards.filter((other) => other.data.commandRaise !== undefined)) {
    const isFanned = card.pile === 'command' && inZone.length > 1;
    const isLeft = card.data.commandRaise > 0;
    card.elements.playmat?.classList.toggle('fan-left', isFanned && isLeft);
    card.elements.playmat?.classList.toggle('fan-right', isFanned && !isLeft);
    if (card.pile !== 'command' || card.drag) continue;
    const { x, y } = spots.command;
    const shift = isFanned ? COMMANDER_FAN.shift * (isLeft ? -1 : 1) : 0;
    Object.assign(card, { x: x + shift, y });
    render(card);
  }
}

// Scrolling over fanned commanders brings the one behind to the front.
let fanScrolledAt = 0;
playmat.addEventListener('wheel', (e) => {
  const inZone = cards.filter((card) => card.pile === 'command').sort((a, b) => a.z - b.z);
  if (inZone.length < 2 || e.ctrlKey || !e.deltaY || inZone.some((card) => card.drag)) return;
  if (![pileElements.command, ...inZone.map((card) => card.elements.playmat)].some((el) => el.contains(e.target))) return;
  e.preventDefault(); // don't scroll the page
  if (Date.now() - fanScrolledAt < FAN_SWAP_MS) return;
  fanScrolledAt = Date.now();
  raise(inZone[0]);
  animateSwap(...inZone);
}, { passive: false });

// Slides two fanned commanders apart and back together, like a shuffle. Only for show:
// front is already in front, but the other one stays over it until they're apart.
function animateSwap(front, behind) {
  // The one nearer the middle of the playmat goes further, as there's no room at the edge.
  const middle = spots.command.x < PLAYMAT_WIDTH / 2 ? 1 : -1;
  for (const card of [front, behind]) {
    const el = card.elements.playmat;
    const direction = card.data.commandRaise > 0 ? -1 : 1; // left or right
    const distance = direction === middle ? 66 : 14;
    const options = { duration: FAN_SWAP_MS, easing: 'ease-in-out' };
    const still = { translate: '0 0' };
    el.animate([still, { translate: `${distance * direction}px -5px` }, still], options);
    el.querySelector('.card-side').animate(
      [{ rotate: '0deg' }, { rotate: `${-6 * direction}deg` }, { rotate: '0deg' }], options); // nearly straight
  }
  const onTop = { zIndex: front.z + 1 };
  behind.elements.playmat.animate([onTop, onTop], { duration: FAN_SWAP_MS / 2 });
}

// Before the game starts, dragging a zone, or a card in it, moves the zone.
let zoneDrag = null;

playmat.addEventListener('pointerdown', (e) => {
  if (gameStarted || zoneDrag || e.button !== 0 || e.target.closest('button, #setup')) return;
  const name = Object.keys(spots).find((zone) => {
    const area = zoneArea(zone);
    return e.pageX >= area.left && e.pageX <= area.right
      && e.pageY >= area.top && e.pageY <= area.bottom;
  });
  if (!name) return;
  const start = spots[name];
  zoneDrag = {
    name,
    start,
    pointerId: e.pointerId,
    offsetX: e.pageX - start.x,
    offsetY: e.pageY - start.y,
  };
  playmat.setPointerCapture(e.pointerId);
});

playmat.addEventListener('pointermove', (e) => {
  if (e.pointerId !== zoneDrag?.pointerId) return;
  const { name, offsetX, offsetY } = zoneDrag;
  spots[name] = clampSpot(name, { x: e.pageX - offsetX, y: e.pageY - offsetY });
  applyLayout();
});

function endZoneDrag(e) {
  if (e.pointerId !== zoneDrag?.pointerId) return;
  const { name, start } = zoneDrag;
  zoneDrag = null;
  if (e.type === 'pointercancel') {
    spots[name] = start;
    applyLayout();
    return;
  }
  // Dropped too close to another zone, it moves to sit right beside it.
  if (overlapsSomething(name)) {
    spots[name] = closestFreeSpot(name) ?? start;
    applyLayout();
  }
  saveLook();
}

playmat.addEventListener('pointerup', endZoneDrag);
playmat.addEventListener('pointercancel', endZoneDrag);

// ---------- Mana ----------

const pool = Object.fromEntries(MANA_COLORS.map((color) => [color, 0]));
const keptThisTurn = { ...pool }; // how much of the pool lasts until the turn ends
const manaCounts = {};
const promptBox = document.getElementById('prompt');
let promptCard = null; // the card being asked about
let cancelUntaps = true; // false when the question isn't about tapping the card

function createButton(label, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  showWithSymbols(button, label);
  button.addEventListener('click', onClick);
  return button;
}

function changeMana(mana, times = 1) {
  noteLoopMana(mana, times); // see loop.js
  for (const [color, amount] of Object.entries(mana)) {
    pool[color] = Math.max(0, pool[color] + amount * times);
  }
  for (const color of MANA_COLORS) {
    // Mana that would be lost sooner is spent first.
    keptThisTurn[color] = Math.min(keptThisTurn[color], pool[color]);
    for (const count of [manaCounts[color], handWindow?.document.getElementById(`mana-${color}`)]) {
      if (!count) continue;
      count.textContent = pool[color];
      count.classList.toggle('has-mana', pool[color] > 0);
    }
  }
}

function clearMana() {
  MANA_COLORS.forEach((color) => { pool[color] = 0; });
  changeMana({});
  setFloating([]);
}

// A mana symbol with the amount on top of it.
function createManaCount(doc, color) {
  const count = doc.createElement('div');
  count.className = 'mana-count';
  count.title = `${color} mana`;
  count.style.backgroundImage = manaSymbolImage(color);
  return count;
}

for (const color of MANA_COLORS) {
  manaCounts[color] = createManaCount(document, color);
  manaCounts[color].title = `${color} mana: click to spend 1`;
  manaCounts[color].addEventListener('click', () => changeMana({ [color]: -1 }));
  document.getElementById('mana-tracker').append(manaCounts[color]);
}
const anyColorLabel = document.createElement('span');
anyColorLabel.id = 'any-color';
anyColorLabel.textContent = 'Spend as any colour';
document.getElementById('mana-tracker').append(anyColorLabel);
clearMana();

// Every card whose effects count: those in play, and other players' effects.
function effectSources() {
  return [...cards.filter(isOnBattlefield), ...worldEffects];
}

function updateAnyColor() {
  anyColorLabel.hidden = !effectSources().some(spendsAsAnyColor);
}

// The same tracker in the hand window, with buttons for changing mana by hand.
function setUpManaTools(find) {
  const doc = find('mana-tools').ownerDocument;
  for (const color of MANA_COLORS) {
    const count = createManaCount(doc, color);
    count.id = `mana-${color}`;
    const column = doc.createElement('div');
    column.append(
      createButton('+', () => {
        changeMana({ [color]: 1 });
        if (find('keep-mana').checked) keptThisTurn[color] += 1;
      }),
      count,
      createButton('\u2212', () => changeMana({ [color]: -1 }))
    );
    find('mana-tools').append(column);
  }
  changeMana({}); // fills in the numbers
}

// Without a card, closes any prompt. With one, only that card's prompt.
function closePrompt(card = promptCard) {
  if (card !== promptCard) return;
  promptCard = null;
  promptBox.hidden = true;
  if (handWindow) handWindow.document.getElementById('prompt').hidden = true;
}

// Asks about a card that was just tapped, next to it on the playmat. Each choice
// is { label, run }, with isMana to show it as large mana symbols. run gets the typed amount, which starts as startAmount.
// Without one, it doesn't ask for an amount. Cancel undoes the tap that asked, and hasCancel
// is false when one of the choices already does that.
// Questions about a hand card are private, so they show in the hand window.
function showPrompt(card, question, choices, startAmount = null, hasCancel = true) {
  const title = document.createElement('p');
  showWithSymbols(title, question);
  const amount = document.createElement('input');
  amount.type = 'number';
  amount.min = 0;
  amount.value = startAmount ?? 1;
  const amountLabel = document.createElement('label');
  amountLabel.append('How much? ', amount);
  amountLabel.hidden = startAmount === null;

  closePrompt(); // it could be open in the other window
  const inHand = card.zone === 'hand' && Boolean(handWindow);
  const box = inHand ? handWindow.document.getElementById('prompt') : promptBox;
  box.replaceChildren(
    title,
    amountLabel,
    ...choices.map(({ label, run, isMana }) => {
      const button = createButton(label, () => {
        const typed = Math.max(0, Math.floor(Number(amount.value) || 0));
        closePrompt();
        run(typed);
      });
      button.classList.toggle('mana-button', Boolean(isMana));
      return button;
    }),
    createButton('Cancel', () => {
      closePrompt();
      if (!cancelUntaps) return;
      tapUndone(card);
      card.tapped = false;
      render(card);
    })
  );
  if (!hasCancel) box.lastChild.remove();

  const { x, y } = card;
  promptCard = card;
  box.hidden = false;
  if (inHand) { // beside the card
    const right = x + CARD_WIDTH + HAND_GAP;
    box.style.left = `${Math.max(HAND_GAP, right + 240 <= handWidth() ? right : x - 240 - HAND_GAP)}px`;
    return;
  }
  // Above the card if it's low on the playmat, otherwise below it.
  const isLow = y > PLAYMAT_HEIGHT / 2 - CARD_HEIGHT / 2;
  const left = clamp(x + CARD_WIDTH / 2 - 120, 10, PLAYMAT_WIDTH - 250);
  homes.set(promptBox, isLow ? { left, bottom: y + 15 } : { left, top: y + CARD_HEIGHT - 15 });
  arrangeBoxes(); // see boxes.js
}

// Adds up mana like { G: 2 }, leaving out colours with none.
function combineMana(first, second, times = 1) {
  const total = { ...first };
  for (const [color, amount] of Object.entries(second)) {
    if (amount * times > 0) total[color] = (total[color] || 0) + amount * times;
  }
  return total;
}

function describeMana(mana) {
  return Object.entries(mana).map(([color, amount]) => `+${amount} {${color}}`).join(' ');
}

// Passes on the mana to add and the option it came from, asking first if there's
// a choice. otherChoice is one more button, for not adding any of it.
function chooseMana(card, question, options, otherChoice, onChosen) {
  const choose = (option, amount) => {
    if (!option.combination) {
      onChosen(combineMana({}, option.mana, option.variable ? amount : 1), option);
      return;
    }
    const { colors, amount: total, phrase } = option.combination;
    const counted = total === undefined ? countAmount(phrase, card, colors[0], currentBoard()) : null;
    chooseCombination(card, { // see effects.js
      colors, amount: counted && !counted.isGuess ? counted.amount : total, guess: counted?.amount,
    }, (mana) => onChosen(mana, option));
  };
  const asksAmount = options.some((option) => option.variable);
  if (options.length === 1 && !asksAmount && !otherChoice) {
    choose(options[0]);
    return;
  }
  const marksSacrifice = !options.every((option) => option.sacrifice);
  const marksLimited = !options.every((option) => option.restriction);
  const marksCosts = !options.every((option) => option.otherCosts === options[0].otherCosts);
  const choices = options.map((option) => ({
    label: (manaLabel(option.mana) || 'No mana')
      + (option.combination ? ' in any mix' : '')
      + (option.variable ? ' \u00d7 amount' : '')
      + (option.manaCost?.length ? ` (pay ${costText(option.manaCost)})` : '')
      + (option.otherCosts && marksCosts ? ' (extra cost)' : '')
      + (option.sacrifice && marksSacrifice ? ' (sacrifice)' : '')
      + (option.restriction && marksLimited ? ' (limited use)' : ''),
    isMana: true,
    run: (amount) => choose(option, amount),
  }));
  if (otherChoice) choices.push(otherChoice);
  // The app's best guess, like a creature's power, can be changed before choosing.
  const guess = options.find((option) => option.guess !== undefined)?.guess;
  showPrompt(card, question, choices, asksAmount ? guess ?? 1 : null);
}

// Nothing happens until every question is answered, so Cancel can still undo
// the whole tap.
function addCardMana(card, options, sources, justTap = null) {
  const question = options.every((option) => option.sacrifice)
    ? `${card.name}: sacrifice for which mana?`
    : `${card.name}: which mana?`;
  chooseMana(card, question, options, justTap, (mana, { sacrifice, manaCost, otherCosts, restriction, exiles, isCounted }) => {
    const multipliers = findMultipliers(card, sources);
    const produced = combineMana({}, mana,
      multipliers.reduce((product, { times }) => product * times, 1));
    const producedColors = Object.keys(produced);
    const extras = producedColors.length
      ? findExtraMana(card, sources.filter((source) => !isQuiet(source)), producedColors, commanderColors) : [];
    // What each other card did, to show above it once the mana is added.
    const notes = producedColors.length
      ? multipliers.map(({ source, times }) => ({ source, text: `\u00d7${times} mana` })) : [];
    if (isCounted) notes.unshift({ source: card, text: describeMana(mana) || 'No mana' });
    payCost(card, { text: '', manaCost, isMana: true }, (pay) => {
      // Extra mana comes from other cards, so it isn't limited.
      const addAll = (exileCard) => addExtraMana(card, restriction ? {} : produced, extras, notes, (total) => {
        pay();
        exileCard();
        changeMana(total);
        if (restriction) floatMana(card, produced, restriction);
        showManaNotes(card, notes);
        if (sacrifice) sacrificeCard(card);
        const leftToPay = payCounterCosts(card, otherCosts || '');
        if (leftToPay) announce(`${card.name}: tapped for mana. Also: ${leftToPay}`);
        // Like Peat Bog
        const needed = currentFace(card)?.text.match(/\bif there are no (\S+) counters on this \w+, sacrifice it\b/i)?.[1];
        if (needed && isOnBattlefield(card) && !counterCount(card, needed)) sacrificeCard(card);
      });
      askWhoseToExile(card, exiles, addAll); // see exiled.js
    });
  });
}

// Shows text above the cards that added extra mana, which fades away. Other
// players' cards aren't on the playmat, so theirs shows above the tapped card.
function showManaNotes(card, notes) {
  const lines = new Map(); // the card to show it above -> lines of text
  for (const { source, text } of notes) {
    const host = source.foreign ? card : source;
    if (!lines.has(host)) lines.set(host, []);
    lines.get(host).push(source.foreign ? `${source.name}: ${text}` : text);
  }
  for (const [host, texts] of lines) {
    const note = document.createElement('div');
    note.className = 'mana-note';
    showWithSymbols(note, texts.join('\n'));
    note.style.left = `${clamp(host.x + CARD_WIDTH / 2, 80, PLAYMAT_WIDTH - 80)}px`;
    note.style.top = `${Math.max(90, host.y + 10)}px`; // below the mana tracker
    note.addEventListener('animationend', () => note.remove());
    playmat.append(note);
  }
}

// Works through cards like Kinnan one at a time, noting what each adds, then
// passes on the total.
function addExtraMana(card, total, [extra, ...rest], notes, onDone) {
  if (!extra) {
    onDone(total);
    return;
  }
  const addAndContinue = (mana) => {
    const text = describeMana(mana);
    if (text) notes.push({ source: extra.source, text });
    addExtraMana(card, combineMana(total, mana), rest, notes, onDone);
  };
  const skip = extra.conditional ? { label: "Doesn't apply", run: () => addAndContinue({}) } : null;
  chooseMana(card, `${extra.source.name}: which extra mana?`, extra.options, skip, addAndContinue);
}

// Moves a card to the graveyard as if it was dragged there, so tokens and other
// players' cards are removed instead.
function sacrificeCard(card) {
  raise(card);
  isSacrificing = true; // see events.js
  dropCard(card, { zone: 'playmat', ...spots.graveyard });
  isSacrificing = false;
  endDrag(card);
  announce(`${card.name} sacrificed`);
}

// Opens the library search in the hand window, with this card as the reason.
// The card can already be in the graveyard. abilityText is for an ability that may be from
// another card, like Marvin's.
// x is what was paid for X in the ability.
let abilitySearch = null; // while the panel opens: { card, text, x, sacrificed }
async function searchWith(card, abilityText = '', x = undefined, sacrificed = null) {
  while (shuffling) await new Promise((resolve) => setTimeout(resolve, 100));
  if (cards.includes(card)) selectCard(card);
  if (!handWindow) {
    announce('Open the hand window, then click Library and Tutor');
    return;
  }
  if (!library.length || look) {
    announce(look ? 'Finish with the library first' : 'The library is empty');
    return;
  }
  // Eldritch Evolution's limit depends on what was sacrificed.
  const what = (abilityText || card.data.text).match(/\bsearch\b[^.]*\bthe sacrificed (\w+)'s mana value/i)?.[1];
  if (what && sacrificed === null) {
    const last = cards.filter((other) => other.pile === 'graveyard' && other !== card && typesOf(other.data).includes(what))
      .sort((a, b) => b.z - a.z)[0];
    cancelUntaps = false;
    showPrompt(card, `${card.name}: what was the sacrificed ${what}'s mana value?`,
      [{ label: 'Search', run: (value) => searchWith(card, abilityText, x, value) }], last?.data.manaValue ?? 1);
    return;
  }
  // Another open panel, like the table, would cover the search.
  handWindow.document.querySelectorAll('.panel').forEach((panel) => { panel.hidden = true; });
  abilitySearch = { card, text: abilityText, ...(x === undefined ? {} : { x }), sacrificed };
  openSearchPanel();
  abilitySearch = null;
  handWindow.focus(); // so a card name can be typed straight away
}

// What a card can do when it's tapped, with every effect in play counted.
function readTappedCard(card) {
  const board = currentBoard();
  const { inPlay, sources } = board;
  const colorsInPlay = MANA_COLORS.filter((color) =>
    inPlay.some((other) => other.data.colors?.includes(color)));

  card.typeLineNow = null; // start again from the printed types
  const { typeLine, text } = withLandTypes(card, sources);
  card.typeLineNow = typeLine;
  const granted = grantedAbilities(card, sources);
  const borrowed = borrowedAbilities(card, board, `${text}\n${granted}`); // like Marvin's, see exiled.js
  const { options, abilities } = readTapAbilities(
    `${text}\n${granted}\n${borrowed}`, card, commanderColors, colorsInPlay, board);
  return { board, typeLine, text: `${text}\n${borrowed}`, options, abilities };
}

// Runs after a card is tapped. Adds its mana, from its own text or from cards
// like Cryptolith Rite, and asks first if it could be tapped for something else.
function useTappedCard(card) {
  if (!currentFace(card)) return;
  cancelUntaps = true;
  const { board, typeLine, options, abilities } = readTappedCard(card);
  const { sources } = board;

  // Holding H is for using an ability, so it isn't asked about attacking or mana.
  const isHeld = isHoldingAbilities && abilities.length > 0; // see abilities.js
  const isCreature = /\bCreature\b/.test(typeLine);
  const canSacrifice = [...options, ...abilities].some((ability) => ability.sacrifice);
  const hasCost = abilities.some((ability) => ability.manaCost.length);
  // Before turn 1, phases aren't being used, so it could be combat.
  const canAttack = isCreature && (!turn || PHASES[phase] === 'Combat');
  const justTap = canAttack || canSacrifice || (hasCost && !options.length)
    ? { label: canAttack ? 'Attack / just tap' : 'Just tap', run: () => { if (canAttack) offerAttack(card); } } : null; // see events.js

  // Like Arbor Elf, Agatha's Soul Cauldron, or a pinger with Curiosity
  const canChoose = abilities.some(({ text }) => readUntapRule(text, card) || EXILES_CARD.test(text)
    || hasDamageTriggers(card, text) || readOtherEffects(text, card).length > 0);
  if (!isHeld && !options.length && !canSacrifice && !hasCost && !canChoose) {
    if (abilities.length && /\bLand\b/.test(typeLine)) {
      activateAbility(card, { ...abilities[0], text: abilities.map((ability) => ability.text).join('\n') });
    } else if (canAttack) offerAttack(card);
    return;
  }
  if (!abilities.length && !canAttack) {
    addCardMana(card, options, sources, justTap);
    return;
  }

  const choices = abilities.map((ability) => {
    const summary = ability.text.length > 45 ? `${ability.text.slice(0, 45)}...` : ability.text;
    const cost = abilityCostLabel(card, ability);
    return {
      label: (abilities.length === 1 ? 'Activate ability' : summary) + (cost ? ` (${cost})` : ''),
      run: () => activateAbility(card, { ...ability, isHeld }),
    };
  });
  if (options.length && !isHeld) {
    choices.unshift({
      label: options.every((option) => option.sacrifice) ? 'Mana (sacrifice)' : 'Mana',
      run: () => addCardMana(card, options, sources),
    });
  }
  if (justTap && !isHeld) choices.push(justTap);
  if ((canChoose || isHeld) && choices.length === 1) {
    choices[0].run();
    return;
  }
  showPrompt(card, `${card.name}: tap for what?`, choices);
}

// ---------- Window positions ----------

// Distance from a window's outer corner to its page. The browser doesn't
// report this, so it is measured from mouse events, or estimated until then.
const measuredInsets = new Map();

function trackWindow(win) {
  win.addEventListener('pointermove', (e) => {
    measuredInsets.set(win, {
      x: e.screenX - e.clientX - win.screenX,
      y: e.screenY - e.clientY - win.screenY,
    });
  }, true);
  win.addEventListener('resize', () => measuredInsets.delete(win));
}

function getInset(win) {
  const border = (win.outerWidth - win.innerWidth) / 2;
  return measuredInsets.get(win)
    || { x: border, y: win.outerHeight - win.innerHeight - border };
}

function windowFor(zone) {
  return zone === 'hand' ? handWindow : window;
}

// Where the pointer is inside a zone's window, or null if it's outside.
function pointerInside(zone, e, sourceZone) {
  const win = windowFor(zone);
  if (!win) return null;
  let x = e.clientX;
  let y = e.clientY;
  if (zone !== sourceZone) {
    const inset = getInset(win);
    x = e.screenX - win.screenX - inset.x;
    y = e.screenY - win.screenY - inset.y;
  }
  if (x < 0 || y < 0 || x >= win.innerWidth || y >= win.innerHeight) return null;
  return { x: x + win.scrollX, y: y + win.scrollY };
}

// ---------- Cards ----------

// Each card has one element per window, and normally only the one in its
// own zone is visible. While dragging, the other appears once the pointer
// is over that window, so moving cards around the hand never shows on the playmat.

function place(el, x, y, visible) {
  if (!el) return;
  el.style.transform = `translate(${x}px, ${y}px)`;
  el.style.visibility = visible ? 'visible' : 'hidden';
}

function render(card) {
  for (const zone of ['playmat', 'hand']) {
    const el = card.elements[zone];
    if (!el) continue;
    const pickedUp = search && card.inLibrary;
    place(el, card.x, card.y, zone === card.zone && !pickedUp);
    el.style.zIndex = (card.tapped && card.tappedZ) || card.z;
    el.classList.remove('dragging');
    el.classList.toggle('tapped', card.tapped && zone === 'playmat');
    el.classList.toggle('given', card.given && zone === 'playmat');
    el.classList.toggle('piled', Boolean(card.pile || card.inLibrary) && zone === 'playmat');
    el.classList.toggle('selected', card === selected && zone === card.zone);
  }
  updateAttachButton(card);
  placeFloating(card);
  updateBonuses(); // see count.js
}

// Any face-up card on the playmat can be selected, including in the graveyard. Hand
// cards can too, but only for the A key, and it only shows in the hand window.
function canSelect(card) {
  return card.zone === 'playmat' && !card.faceDown && !card.inLibrary;
}

// Selects one card, or none with null.
function selectCard(card) {
  const previous = selected;
  if (card !== previous) {
    closeTokenMenu();
    closeCounterMenu();
  }
  selected = card;
  if (card) inspect(card);
  if (previous) render(previous);
  if (card) render(card);
}

// Keeps a card fully inside its zone.
function settle(card) {
  const inHand = card.zone === 'hand';
  if (inHand && !handWindow) return;
  const width = inHand ? handWidth() : PLAYMAT_WIDTH;
  const height = inHand ? handWindow.innerHeight : PLAYMAT_HEIGHT;
  const margin = card.tapped ? TAPPED_MARGIN : 0;
  card.x = clamp(card.x, margin, width - CARD_WIDTH - margin);
  card.y = clamp(card.y, inHand ? HAND_TOP : 0, height - CARD_HEIGHT);
}

// Where the card would land if dropped now. The window the drag started in
// wins if the two overlap. Outside both, the card stays in its own zone.
function dropTarget(card, e) {
  const { offsetX, offsetY, fromPile } = card.drag;
  const zone = fromPile ? 'hand' : card.zone; // see piles.js
  const otherZone = zone === 'hand' ? 'playmat' : 'hand';
  const point = !pointerInside(zone, e, zone) && pointerInside(otherZone, e, zone);
  return point
    ? { zone: otherZone, x: point.x - offsetX, y: point.y - offsetY }
    : { zone, x: e.pageX - offsetX, y: e.pageY - offsetY };
}

// Which pile a card dropped here would join: 'library', 'graveyard', 'exile',
// 'command' (commanders only), or null for the open playmat or the hand.
function findPile(card, target) {
  if (target.zone !== 'playmat') return null;
  const landed = { ...target };
  settle(landed);
  const isNear = (spot, maxX, maxY) =>
    Math.abs(landed.x - spot.x) <= maxX && Math.abs(landed.y - spot.y) <= maxY;

  // Stricter than the others, so a card doesn't go into the library by accident.
  if (isNear(spots.library, CARD_WIDTH / 2, CARD_HEIGHT / 2)) return 'library';

  // Zones can be side by side, so choose the closest one.
  const distance = (pile) => {
    const spot = pileSpot(card, pile);
    return Math.hypot(landed.x - spot.x, landed.y - spot.y);
  };
  const isCommander = card.data.commandRaise !== undefined;
  const [closest] = ['graveyard', 'exile', ...(isCommander ? ['command'] : [])]
    .filter((pile) => isNear(pileSpot(card, pile), SNAP_X, SNAP_Y))
    .sort((a, b) => distance(a) - distance(b));
  return closest ?? null;
}

function pileSpot(card, pile) {
  const { x, y } = spots[pile]; // two commanders are then fanned out
  return { x, y };
}

// The library can't take a card while it's picked up or being shuffled, and
// its own top card is already there.
function canDropOn(card, pile) {
  if (mulligan) return false;
  if (pile === 'library') return !card.inLibrary && !search && !look && !shuffling;
  return pile !== null;
}

function highlightPile(pile) {
  for (const [name, el] of Object.entries(pileElements)) {
    el.classList.toggle('drop-target', name === pile);
  }
}

let fanGap = 0; // where in the fan the last card dragged out was

// How far each card back in the fan is turned from the next, in degrees.
function fanStep(count) {
  return Math.min(HAND_FAN.step, HAND_FAN.maxSpread / Math.max(1, count - 1));
}

// The back in the fan closest to a card held at x.
function nearestBack(x, count) {
  const fromMiddle = clamp((x + CARD_WIDTH / 2 - PLAYMAT_WIDTH / 2) / HAND_FAN.reach, -1, 1);
  const angle = Math.asin(fromMiddle) * 180 / Math.PI;
  return clamp(Math.round((count - 1) / 2 + angle / fanStep(count)), 0, count - 1);
}

// A hand card dragged over the playmat leaves the fan, and goes back if it's taken away again.
// It still counts as in the hand until it's dropped.
function updateFan(card, target) {
  const isOut = card.zone === 'hand' && !card.drag.isNew && target.zone === 'playmat';
  if (isOut === Boolean(card.drag.isOut)) return;
  if (isOut) fanGap = nearestBack(target.x, handCards().length);
  card.drag.isOut = isOut;
  updateHandTracker();
}

// Keeps the same backs, so the rest slide together when one leaves.
function showFan(count) {
  const fan = document.getElementById('hand-backs');
  while (fan.children.length > count) fan.children[Math.min(fanGap, fan.children.length - 1)].remove();
  while (fan.children.length < count) {
    const back = document.createElement('div');
    back.className = 'back';
    fan.insertBefore(back, fan.children[fanGap] ?? null);
  }
  // Every back turns around the same point, far below the playmat (see the CSS),
  // which spreads them along a gentle curve.
  [...fan.children].forEach((back, i) => {
    back.style.transform = `rotate(${(i - (count - 1) / 2) * fanStep(count)}deg)`;
  });
}

// Shows the hand's size: a card back peeking in for each card held. Cards put
// face down on the playmat stop peeking in, and the count says so.
function updateHandTracker() {
  const inHand = handCards().filter((card) => !card.drag?.isNew); // not another player's, from the inspect area
  const held = inHand.length;
  const down = cards.filter((card) => card.handDown).length;

  showFan(inHand.filter((card) => !card.drag?.isOut).length);

  const count = document.getElementById('hand-count');
  if (mulligan?.phase === 'bottoming') {
    count.textContent = `Hand: ${held}, discarding down to ${keepSize()}`;
  } else if (down) {
    count.textContent = `Hand: ${down} face down${held ? `, ${held} being looked at` : ''}`;
  } else {
    count.textContent = `Hand: ${held}`;
  }
}

// Updates everything that depends on whether the game has started.
function updateSetup() {
  playmat.classList.toggle('arranging', !gameStarted);
  document.getElementById('setup').hidden = gameStarted;
  document.getElementById('start-game').disabled = !library.length;
  updateContinue(); // see undo.js
  document.getElementById('setup-text').textContent = library.length
    ? 'Drag the zones where you want them. They lock when the game starts.'
    : 'Import a deck in the hand window: click Settings, then Decks. You can drag the zones where you want them.';
  if (!handWindow) return;
  for (const id of ['open-stack', 'straighten-board', 'hand-down', 'shuffle', 'open-search', 'open-piles', 'undo']) {
    handWindow.document.getElementById(id).disabled = !gameStarted || Boolean(mulligan);
  }
}

// Updates the counts on the playmat, and the buttons that depend on them.
function updateLabels() {
  tidyHand();
  arrangeGiven();
  updateHandTracker();
  updateSetup();
  updateTurn();
  updateAnyColor();
  updateMulligan();
  updatePiles(); // see piles.js
  arrangeCommanders();
  updateCommanderTax(); // see cast.js
  for (const pile of ['command', 'graveyard', 'exile']) {
    pileElements[pile].classList.toggle('filled', cards.some((card) => card.pile === pile));
  }
  for (const pile of ['graveyard', 'exile']) {
    document.getElementById(`${pile}-count`).textContent =
      cards.filter((card) => card.pile === pile).length;
  }
  if (handWindow) {
    handWindow.document.getElementById('hand-down').textContent =
      isHandDown() ? 'Pick hand up' : 'Put hand down';
  }
}

// Which side each window shows:
// - Playmat: the back of face-down cards, and of hand cards still being
//   dragged, so a hand card can go to the library without being seen.
// - Hand: the back of a library card until it's dropped, so there's no peeking.
// Tutored cards also get a highlight and a Reveal button on the playmat.
function showSide(card, zone) {
  const el = card.elements[zone];
  if (!el) return;
  const onPlaymat = zone === 'playmat';
  const showBack = onPlaymat ? card.faceDown || card.zone === 'hand' : card.inLibrary;
  const side = el.querySelector('.card-side');
  side.classList.toggle('back', showBack);
  const image = side.querySelector('img');
  const face = card.flipped ? card.data.backImage : card.image;
  if (image.src !== face) image.src = face;
  image.alt = card.name;
  image.hidden = showBack;
  drawTextBox(image, card.data, showBack); // see textbox.js
  const badge = side.querySelector('.badge');
  const draws = card.inLibrary && drawCount > 1;
  badge.textContent = (draws && `Draw ${drawCount}`) || (card.token && 'Token')
    || (card.playable && 'Exiled') || (card.borrowed && 'Borrowed') || (card.original && !card.data.textBox && 'Copy')
    || (isQuiet(card) && isOnBattlefield(card) && 'Triggers off') || '';
  badge.hidden = !badge.textContent || !(onPlaymat || card.borrowed) || (showBack && !draws);
  side.classList.toggle('borrowed', card.borrowed && !showBack);
  el.classList.toggle('tutored', card.tutored && onPlaymat);
  el.querySelector('.reveal').hidden = !(card.tutored && onPlaymat);
  updateAttachButton(card);
  updateBonuses();
  if (card === inspected) showInspected(); // such as after turning it over
}

function turnFaceUp(card) {
  card.faceDown = false;
  card.tutored = false;
  card.handDown = false;
  showSide(card, 'playmat');
  showSide(card, 'hand');
}

// Taps or untaps a face-up card on the open playmat.
function toggleTapped(card) {
  if (card.zone !== 'playmat' || card.pile || card.inLibrary || card.faceDown || card.given) return;
  card.tapped = !card.tapped;
  settle(card);
  render(card);
  arrangeAttached(card);
  if (card.tapped) {
    cardTapped(card); // see counters.js
    useTappedCard(card);
  } else closePrompt(card);
}

// Turns a card over: narrow it to nothing, swap sides, widen it again.
async function animateTurn(card, swapSides) {
  turnedAt = Date.now(); // see undo.js
  const side = card.elements[card.zone].querySelector('.card-side');
  const rotation = card.tapped ? 'rotate(90deg) ' : ''; // stay sideways while turning
  const flat = { transform: `${rotation}scaleX(1)` };
  const edge = { transform: `${rotation}scaleX(0)` };
  await side.animate([flat, edge], { duration: 150, easing: 'ease-in' }).finished;
  swapSides();
  side.animate([edge, flat], { duration: 150, easing: 'ease-out' });
}

// Turns a tutored card face up.
function reveal(card) {
  card.tutored = false;
  showSide(card, 'playmat');
  animateTurn(card, () => turnFaceUp(card));
}

// Switches a double-faced card to its other face, on the playmat or in the hand.
function flipCard(card) {
  if (!card.data.backImage || card.pile || card.inLibrary || card.faceDown || card.given) return;
  card.flipped = !card.flipped;
  animateTurn(card, () => {
    showSide(card, 'playmat');
    showSide(card, 'hand');
  });
  showCounters(card); // loyalty shows differently on a planeswalker
  startLoyalty(card); // the other face might be a planeswalker
  if (card.zone === 'hand') tidyHand(); // the other face might be a land
}

function endDrag(card) {
  card.drag = null;
  highlightPile(null);
  if (card === selected && !canSelect(card) && card.zone !== 'hand') selected = null;
  if (card.inLibrary) card.z = 0; // back under everything else
  render(card);
  if (card.attachedTo) raise(card.attachedTo); // still attached, so back behind its card
  arrangeAttached(card);
  updateLabels();
}

// A drop that isn't allowed leaves the card where it was.
function dropCard(card, target) {
  if (mulligan) {
    dropInMulligan(card, target);
    return;
  }
  closePrompt(card);
  closeTokenMenu(card);
  closeCounterMenu(card);
  let pile = findPile(card, target);
  if (pile === 'library' && !canDropOn(card, pile)) return;
  if (card.exiledNext && pile === 'graveyard') { // like after flashback, see zones.js
    pile = 'exile';
    announce(`${card.name} is exiled instead`);
  }
  if (pile || target.zone === 'hand') {
    if (pile === 'graveyard') triggerModular(card); // see counters.js
    cardLeaving(card, pile ?? 'hand'); // see events.js
    card.exiledNext = false;
    card.finishedAs = null;
    card.playable = null;
    takeOffStack(card); // see stack.js
  }
  if (card.given && !pile && target.zone === 'playmat') announce(`Took back ${card.name}`);
  card.given = false;
  detach(card); // dragging an Aura away takes it off its card
  if (card === attaching) setAttaching(null);
  if (pile || target.zone === 'hand') {
    unpair(card);
    detachAll(card);
    forgetExiled(card);
    forgetGiven(card); // see given.js
    // Another player's exiled card stays if it's dropped back in exile.
    // One in the hand stays while the hand is rearranged.
    const staysInHand = target.zone === 'hand' && (card.zone === 'hand' || card.handDown);
    if (!staysInHand && (target.zone === 'hand' || pile !== card.pile) && leavePlay(card)) return;
  }
  if (pile !== 'exile') leaveExile(card);
  if (pile === 'library') {
    putOnLibrary(card);
    return;
  }
  // The library's top card can go to the hand, graveyard or exile. It only goes
  // onto the open playmat to be revealed, by holding Ctrl.
  const isRevealed = card.inLibrary && target.zone !== 'hand' && !pile;
  if (isRevealed && !card.drag?.withCtrl) return;
  if (card.inLibrary && target.zone === 'hand' && drawCount > 1) {
    drawCards('Drew', drawCount); // see look.js
    return;
  }

  const wasInPlay = isOnBattlefield(card) && !card.notEntered;
  const cameFromLibrary = card.inLibrary;
  const cameFromHand = card.zone === 'hand';
  const wasInHand = cameFromHand || card.handDown;
  const pileBefore = card.pile;
  if (pile !== card.pile || target.zone !== card.zone) clearCounters(card);
  Object.assign(card, target, pile ? pileSpot(card, pile) : {});
  card.pile = pile;
  card.inLibrary = false;
  if (pile || card.zone === 'hand') card.tapped = false;
  // Double-faced cards show their front again in a pile, or back in the hand.
  if (pile || (card.zone === 'hand' && !cameFromHand)) card.flipped = false;
  settle(card);
  showPings(card); // see pings.js
  showGiven(card); // see given.js
  // Cards turn face up in the hand or a pile, or when played from the hand.
  if (cameFromHand || pile || card.zone === 'hand') {
    turnFaceUp(card);
    card.notEntered = false;
  }
  if (cameFromLibrary) removeTopCard();
  if (isRevealed) {
    card.notEntered = true; // it's only being shown, until it's moved again
    reveal(card);
    announce(`Revealed ${card.name} from the top of the library`);
  }
  card.isRevealed = isRevealed;
  if (wasInHand && pile === 'exile') imprintCard(card); // for Chrome Mox, see exiled.js
  // What this triggers, see events.js
  if (pile === 'graveyard' && pileBefore !== 'graveyard') cardIntoGraveyard(card, cameFromLibrary);
  if (pile === 'graveyard' && wasInHand) startEvents('discarded', card);
  if (pileBefore === 'graveyard' && pile !== 'graveyard') startEvents('leavesGraveyard', card);
  if (cameFromLibrary && card.zone === 'hand') cardsDrawn(1);
  if (!pile && card.zone === 'playmat' && !isRevealed) attachWhereDropped(card, wasInPlay); // see attach.js
}

function addElement(card, zone) {
  const parent = zone === 'hand' ? handWindow.document.body : playmat;
  const doc = parent.ownerDocument;
  const el = doc.createElement('div');
  el.className = 'card';

  const side = doc.createElement('div');
  side.className = 'card-side';
  const image = doc.createElement('img');
  image.src = card.image;
  image.alt = card.name;
  image.draggable = false; // turn off the browser's own image dragging
  const badge = doc.createElement('span');
  badge.className = 'badge';
  const size = doc.createElement('span');
  size.className = 'card-size'; // filled in by count.js
  size.hidden = true;
  side.append(image, badge, size);

  const revealButton = doc.createElement('button');
  revealButton.type = 'button';
  revealButton.className = 'reveal primary';
  revealButton.textContent = 'Reveal';
  revealButton.addEventListener('pointerdown', (e) => e.stopPropagation()); // don't start a drag
  revealButton.addEventListener('click', () => reveal(card));

  el.append(side, revealButton);
  if (zone === 'playmat') {
    const attachButton = createButton('Attach', () => clickAttach(card));
    attachButton.className = 'attach primary';
    for (const type of ['pointerdown', 'dblclick']) { // don't drag or tap the card
      attachButton.addEventListener(type, (e) => e.stopPropagation());
    }
    const counters = doc.createElement('div');
    counters.className = 'counters'; // filled in by counters.js
    el.append(attachButton, counters);
  }
  card.elements[zone] = el;
  showSide(card, zone);

  el.addEventListener('pointerdown', (e) => {
    if (!gameStarted || e.button !== 0 || card.drag) return;
    if (card.inLibrary && (shuffling || look)) return;
    // Only the opening hand can be moved while choosing it.
    if (mulligan && (mulligan.phase === 'dealing' || card.inLibrary || card.pile)) return;
    card.drag = {
      pointerId: e.pointerId,
      offsetX: e.pageX - card.x,
      offsetY: e.pageY - card.y,
      moved: false,
      withCtrl: e.ctrlKey, // moves a card without casting it, or reveals the library's top card
    };
    el.setPointerCapture(e.pointerId);
    el.classList.add('dragging');
  });

  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== card.drag?.pointerId) return;
    if (!card.drag.moved) {
      // A tiny slip of the mouse still counts as a click.
      const movedX = e.pageX - card.drag.offsetX - card.x;
      const movedY = e.pageY - card.drag.offsetY - card.y;
      if (Math.hypot(movedX, movedY) < CLICK_SLIP) return;
      card.drag.moved = true;
      el.classList.remove('given'); // the right way up again
      raise(card);
    }
    const target = dropTarget(card, e);
    const otherZone = zone === 'hand' ? 'playmat' : 'hand';
    place(el, e.pageX - card.drag.offsetX, e.pageY - card.drag.offsetY, true);
    place(card.elements[otherZone], target.x, target.y, target.zone === otherZone);
    if (target.zone === 'playmat') followDrag(card, target.x, target.y);
    updateFan(card, target);
    const pile = findPile(card, target);
    highlightPile(canDropOn(card, pile) ? pile : null);
  });

  el.addEventListener('pointerup', (e) => {
    if (e.pointerId !== card.drag?.pointerId) return;
    if (e.ctrlKey) card.drag.withCtrl = true; // Ctrl can be pressed during the drag too
    const { isNew, fromPile } = card.drag; // just dragged out of the inspect area, see inspect.js
    if (fromPile) { // see piles.js
      seePastPiles(false);
      if (isOverInspect(e)) {
        endDrag(card);
        return;
      }
      hidePiles();
    }
    if (isNew && isOverInspect(e)) {
      highlightPile(null);
      removeCard(card);
      return;
    }
    // Playing a card from the hand or command zone casts it, unless Ctrl is held.
    const isCommander = card.pile === 'command';
    const wasInPlay = (isOnBattlefield(card) && !card.notEntered) || card.given;
    const canCast = card.drag.moved && (card.zone === 'hand' || isCommander)
      && !card.drag.withCtrl;
    const wasMoved = card.drag.moved;
    const placeBefore = describePlace(card); // see log.js
    const isJustMoved = card.drag.withCtrl;
    const from = card.isRevealed ? 'library' : ['graveyard', 'exile'].find((pile) => pile === card.pile);
    if (wasMoved) dropCard(card, dropTarget(card, e));
    else if (card.zone === 'hand') {
      selectCard(card === selected ? null : card);
      inspect(card);
    }
    else if (attaching && card !== attaching) attach(attaching, card);
    else if (pairing?.partners.includes(card)) pairCards(pairing.card, card);
    else if (picking?.targets.includes(card)) pickCard(card);
    else if (canSelect(card)) selectCard(card === selected ? null : card);
    endDrag(card);
    const placeNow = cards.includes(card) ? describePlace(card) : null;
    if (placeNow !== placeBefore) noteLoopMove(card, placeBefore, placeNow); // see loop.js
    if (placeNow && placeNow !== placeBefore) logEvent(`Moved ${card.name}: ${placeBefore} \u2192 ${placeNow}`);
    if (fromPile && placeNow === 'hand') announce(`${card.name} put into hand from ${placeBefore === 'exile' ? 'exile' : 'the graveyard'}`);
    if (isNew && card.zone === 'hand') announce("Another player's card went to the hand"); // its name stays hidden
    if (!cards.includes(card) || !isOnBattlefield(card)) return;
    if (card.notEntered && !wasMoved) return; // only clicked
    if (isNew) {
      askHowItCame(card);
      return;
    }
    if (from && !isJustMoved && askHowToPlay(card, from)) return; // see zones.js
    const wasCast = canCast && castCard(card, isCommander);
    if (canCast && !wasCast && /\bLand\b/.test(currentFace(card)?.typeLine)) triggerOnPlay(card); // see triggers.js
    if (!wasInPlay) cardsEntered([card], wasCast);
  });

  // An interrupted drag puts the card back where it started.
  el.addEventListener('pointercancel', (e) => {
    if (e.pointerId !== card.drag?.pointerId) return;
    if (card.drag.fromPile) seePastPiles(false);
    if (card.drag.isNew) {
      highlightPile(null);
      removeCard(card);
    } else endDrag(card);
  });

  el.addEventListener('dblclick', (e) => {
    if (e.ctrlKey) flipCard(card);
    else toggleTapped(card);
  });

  parent.append(el);
}

// data is the card's entry from the deck, made by toCard in deck.js. Commanders
// also have commandRaise: 0, or more for the left one of two.
let lastCardId = 0;
function createCard(data, zone, x, y, options = {}) {
  const card = {
    id: ++lastCardId,
    data,
    name: data.name,
    image: data.image,
    zone,
    x,
    y,
    z: ++topZ,
    tappedZ: null, // used instead of z while tapped, after straightening the board
    faceDown: false,
    tutored: false,
    notEntered: false, // tutored or revealed, so it only enters the battlefield once it's moved there
    castFrom: null, // 'hand', 'command', 'library', 'graveyard' or 'exile' if it was cast
    extraCosts: {}, // paid while casting it, like { kicker: 1 }
    castX: null, // the X chosen while casting it
    paidLife: 0, // instead of Phyrexian mana while casting it
    inLibrary: false,
    pile: null, // 'graveyard', 'exile' or 'command'
    tapped: false,
    flipped: false, // a double-faced card showing its back face
    handDown: false, // part of the hand, put face down on the playmat
    token: false, // tokens and other players' cards are removed when they leave play
    borrowed: false,
    given: false, // swapped to another player, so it peeks in at the top edge
    original: null, // this card's own data, while it's a copy of something else
    attachedTo: null, // the card an Aura is on
    pairedWith: null, // the other creature, with soulbond
    exiledWith: null, // the card that exiled it, like Agatha's Soul Cauldron
    counters: {}, // like { '+1/+1': 2 }
    classLevel: 1, // only used by Classes
    loyaltyUses: 0, // how many loyalty abilities it has used since Next turn
    earthbent: false, // a land that earthbend made a creature
    isRevealed: false, // shown from the top of the library with Ctrl
    paidMana: false, // whether any mana was spent to cast it
    playable: null, // for a card in exile that can be played, see zones.js
    pings: 0, // damage dealt to each opponent, for Crystal, see pings.js
    finishedAs: null, // the spell it resolved as, until it leaves the playmat, see effects.js
    exiledNext: false, // goes to exile instead of the graveyard, like after flashback
    typeLineNow: null, // its types when last tapped, counting effects like Yavimaya
    drag: null,
    elements: {},
    ...options,
  };
  cards.push(card);
  if (data.backImage) new Image().src = data.backImage; // load early, so flipping is instant
  addElement(card, 'playmat');
  if (handWindow) addElement(card, 'hand');
  render(card);
  updateAnyColor();
  return card;
}

function removeCard(card) {
  closePrompt(card);
  closeTokenMenu(card);
  closeCounterMenu(card);
  detachAll(card);
  unpair(card);
  forgetExiled(card);
  leaveExile(card);
  if (card === attaching) attaching = null;
  if (card === selected) selected = null;
  Object.values(card.elements).forEach((el) => el?.remove());
  cards = cards.filter((other) => other !== card);
  updateBonuses();
}

// ---------- Library ----------

// Puts a draggable, face-down card on the pile to match library[0].
function updateLibrary() {
  if (topCard) removeCard(topCard);
  drawCount = 1;
  topCard = library.length
    ? createCard(library[0], 'playmat', spots.library.x, spots.library.y,
      { faceDown: true, inLibrary: true, z: 0 })
    : null;
  // The rest of the pile, under the top card.
  libraryBack.hidden = Boolean(search) || library.length < 2;
  document.getElementById('library-count').textContent = library.length;
  pileElements.library.style.boxShadow = search ? '' : libraryShadow(library.length);
}

// The edges of the cards in the library, thinner as it's drawn, and the shadow under them. It's
// empty for no cards, so the zone looks empty too.
function libraryShadow(count) {
  if (!count) return '';
  const thickness = count > 1 ? Math.min(MAX_THICKNESS, Math.ceil(count / CARDS_PER_EDGE)) : 0;
  const edges = Array.from({ length: thickness }, (_, i) => (
    `${i + 1}px ${(i + 1) / 2}px 0 ${i % 2 ? '#56514a' : '#d9d3c4'}`));
  return [...edges, `${thickness}px ${thickness / 2 + 5}px 14px rgb(0 0 0 / 60%)`].join(', ');
}

// Scrolling over the library changes how many cards the next drag to the hand draws.
playmat.addEventListener('wheel', (e) => {
  if (!topCard?.elements.playmat.contains(e.target) || e.ctrlKey || !e.deltaY) return;
  if (!gameStarted || mulligan || search || look || shuffling) return;
  e.preventDefault(); // don't scroll the page
  drawCount = clamp(drawCount + (e.deltaY < 0 ? 1 : -1), 1, library.length);
  showSide(topCard, 'playmat');
}, { passive: false });

// The top card has just gone somewhere else, so uncover the next one.
function removeTopCard() {
  topCard = null;
  library.shift();
  updateLibrary();
}

function putOnLibrary(card) {
  // With the hand put down, a card in the hand window is only being looked at.
  const source = card.zone === 'hand' && !isHandDown() ? 'from hand ' : '';
  removeCard(card);
  library.unshift(card.data);
  updateLibrary();
  announce(`Card put ${source}on top of library`);
}

// ---------- Searching the library ----------

// Shows opponents that library cards are being looked at. The fan has card backs
// only, never real cards. It can have how many on top.
function showNotice(title, detail, backs, showsNumber = false) {
  const count = Math.min(backs, 9);
  document.getElementById('search-fan').replaceChildren(...Array.from({ length: count }, (_, i) => {
    const back = document.createElement('div');
    back.className = 'back';
    back.style.transform = `rotate(${(i - (count - 1) / 2) * 8}deg)`;
    return back;
  }));
  if (showsNumber) {
    const number = document.createElement('span');
    number.className = 'stack-number';
    number.textContent = backs;
    document.getElementById('search-fan').append(number);
  }
  document.getElementById('search-title').textContent = title;
  document.getElementById('search-detail').textContent = detail;
  // The notice's middle is at (640, 220). It flies in from the library.
  searchNotice.style.setProperty('--from-x', `${spots.library.x + CARD_WIDTH / 2 - 640}px`);
  searchNotice.style.setProperty('--from-y', `${spots.library.y + CARD_HEIGHT / 2 - 220}px`);
  searchNotice.hidden = false;
}

// Takes the library off the playmat and shows the notice there instead.
function startSearch() {
  search = { source: '', count: 1, shuffleAfter: true, found: 0, entering: 0, entersTapped: false };
  showNotice('Searching library', '', 9);
  updateLibrary();
}

// Changes the search settings, and shows them to opponents.
function changeSearch(changes) {
  Object.assign(search, changes);
  const { source, count, shuffleAfter, found } = search;
  const limit = count === Infinity ? 'any number of cards' : `up to ${count} card${count === 1 ? '' : 's'}`;
  document.getElementById('search-detail').textContent = [
    source || 'Other effect',
    limit,
    `${found} found`,
    shuffleAfter ? '' : 'no shuffle',
  ].filter(Boolean).join(' · ');
}

// Puts the library back without shuffling.
function closeSearch() {
  if (!search) return;
  search = null;
  searchNotice.hidden = true;
  if (handWindow) handWindow.document.getElementById('search-panel').hidden = true;
  updateLibrary();
}

function finishSearch() {
  if (!search) return;
  const { shuffleAfter } = search;
  closeSearch();
  selectCard(null);
  if (shuffleAfter) shuffleLibrary();
  else announce('Search finished, no shuffle');
}

// Mana value limits that depend on the game, like "mana value X or less", with the number
// filled in. x is what was paid, and sacrificed is the mana value of what was sacrificed.
function fillInLimits(card, text = '', { x = card.castX, sacrificed = null } = {}) {
  const count = (formula) => {
    const counters = formula.match(/^the number of (\S+) counters on (.+)$/i);
    if (counters && isAboutItself(counters[2], card.name)) return counterCount(card, counters[1]);
    const counted = countAmount(`equal to ${formula}`, card, null, currentBoard());
    return counted && !counted.isGuess ? counted.amount : null;
  };
  const orLess = (limit, words) => (limit === null ? words : `mana value ${limit} or less`);
  let filled = text;
  // Demonic Counsel finds any card with delirium, and only a Demon without it.
  if (cardTypesInGraveyard() < 4) filled = filled.replace(/^Delirium \u2014 If there are four or more[^\n]*\binstead search[^\n]*$/gim, '');
  filled = filled
    // Sisay finds cards "with mana value less than Sisay's power".
    .replace(/\bmana value less than ([^.,]+?)'s power\b/gi, (words, whose) => {
      const power = isAboutItself(whose, card.name) ? statNow(card, 'power') : null;
      return orLess(power > 0 ? power - 1 : null, words);
    })
    .replace(/\bmana value X or less, where X is (\d+) plus the sacrificed \w+'s mana value/gi,
      (words, more) => orLess(sacrificed === null ? null : Number(more) + sacrificed, words))
    .replace(/\bmana value equal to (\d+) plus the sacrificed \w+'s mana value/gi,
      (words, more) => (sacrificed === null ? words : `mana value ${Number(more) + sacrificed}`))
    .replace(/\bmana value less than or equal to ((?:the number of|your devotion to) [^,.]+)/gi, (words, formula) => orLess(count(formula), words))
    .replace(/\bmana value equal to (the number of \S+ counters on [^,.]+)/gi, (words, formula) => `mana value ${count(formula)}`)
    .replace(/\bthe same mana value as this card\b/gi, `mana value ${card.data.manaValue}`);
  return x === null || x === undefined ? filled : filled.replace(/\bmana value X\b(?! or less, where)/g, `mana value ${x}`);
}

function cardTypesInGraveyard() {
  const types = cards.filter((card) => card.pile === 'graveyard' && card.data.typeLine).flatMap((card) => typesOf(card.data));
  return new Set(types.filter((type) => CARD_TYPES.includes(type) && !['basic', 'legendary', 'snow'].includes(type))).size;
}

// Cards that could be the reason for a search: the selected card first, even if
// its text doesn't mention searching, then others that search the library, most
// recently moved first.
function findSearchSources() {
  // The ability being used comes first, as a card can search in more than one way.
  const ruleOf = (card) => {
    const ability = card === abilitySearch?.card ? abilitySearch : null;
    return (ability && readSearchRule(fillInLimits(card, ability.text, ability)))
      || readSearchRule(fillInLimits(card, card.data.text, ability ?? {}));
  };
  return cards
    .filter(canSelect)
    .map((card) => ({ card, name: card.name, rule: ruleOf(card) }))
    .filter((source) => source.rule || source.card === selected)
    .sort((a, b) => (b.card === selected) - (a.card === selected) || b.card.z - a.card.z);
}

// The first free place in a row across the middle of the playmat.
function freeSpot(y) {
  const isTaken = (x) => cards.some((card) => card.zone === 'playmat' && !card.handDown
    && Math.abs(card.x - x) < 20 && Math.abs(card.y - y) < 20);
  return TUTOR_XS.find((x) => !isTaken(x)) ?? TUTOR_XS[0];
}

// Searches of "your library and/or graveyard" mark the ones in the graveyard's list.
const IN_GRAVEYARD = ' (graveyard)';

function readFound(value) {
  return value.endsWith(IN_GRAVEYARD) ? [value.slice(0, -IN_GRAVEYARD.length), true] : [value, false];
}

function graveyardCards() {
  return cards.filter((card) => card.pile === 'graveyard');
}

// Puts the named card on the playmat. It's face down, unless the source says it
// enters the battlefield. The search ends by itself once every card has been found.
function tutor(value) {
  const [name, isInGraveyard] = readFound(value);
  if (search && isInGraveyard) {
    const card = graveyardCards().find((other) => other.name === name);
    if (!card) return;
    returnCard(card, search.found >= search.entering, search.entersTapped); // see enter.js
    changeSearch({ found: search.found + 1 });
    if (search.found >= search.count) finishSearch();
    return;
  }
  const index = library.findIndex((card) => card.name === name);
  if (!search || index === -1) return;
  const [found] = library.splice(index, 1);
  updateLibrary();

  const isEntering = search.found < search.entering;
  const card = createCard(found, 'playmat', freeSpot(TUTOR_Y), TUTOR_Y,
    isEntering ? { tapped: search.entersTapped } : { faceDown: true, tutored: true, notEntered: true });
  if (isEntering) cardsEntered([card]);

  changeSearch({ found: search.found + 1 });
  if (search.found >= search.count || !library.length) finishSearch();
}

// The returned promise is done when the animation is.
function shuffleLibrary() {
  library = shuffle(library);
  updateLibrary();
  return animateShuffle();
}

// Splits the pile in two and merges it back together, three times.
// Only for show: the real order is already set by shuffle().
async function animateShuffle() {
  if (shuffling || library.length < 2) return;
  shuffling = true;
  const sheets = [];
  try {
    await backImage.decode().catch(() => {}); // wait for the card back to load
    announce('Shuffling library');
    for (let i = 0; i < 8; i++) {
      const sheet = document.createElement('div');
      sheet.className = 'back shuffle-card';
      sheet.style.left = `${spots.library.x}px`;
      sheet.style.top = `${spots.library.y}px`;
      playmat.append(sheet);
      sheets.push(sheet);
    }
    const side = spots.library.x < PLAYMAT_WIDTH / 2 ? 1 : -1; // split towards the middle
    await Promise.all(sheets.map((sheet, i) => {
      const lift = -i * 2;
      const apart = i % 2
        ? `translate(${136 * side}px, ${lift}px) rotate(${4 * side}deg)`
        : `translate(${-8 * side}px, ${lift}px) rotate(${-3 * side}deg)`;
      return sheet.animate(
        [{ transform: 'none' }, { transform: apart, offset: 0.45 }, { transform: 'none' }],
        { duration: 550, iterations: 3, delay: i * 30, easing: 'ease-in-out' }
      ).finished;
    }));
  } finally {
    sheets.forEach((sheet) => sheet.remove());
    shuffling = false;
  }
}

// Switches to a deck and its saved look. A new deck keeps the look already showing.
let deckRequest = 0; // so a deck that loads slowly can't replace a newer choice
function useDeck(deck) {
  deckRequest += 1;
  if (!loadLook(deck.name)) saveLook();
  store(CURRENT_KEY, deck.name);
  setUpGame(deck);
}

// Loads a saved deck. Returns false if it's gone or another was chosen meanwhile.
async function openSavedDeck(name) {
  const saved = loadSavedDeck(name);
  if (!saved) return false;
  deckRequest += 1;
  const request = deckRequest;
  const deck = await updateSavedDeck(saved).catch(() => saved); // offline: use what was saved
  if (request !== deckRequest) return false;
  useDeck(deck);
  return true;
}

// A deleted deck can still be played until the page is refreshed.
function deleteSavedDeck(name) {
  localStorage.removeItem(DECK_PREFIX + name);
  localStorage.removeItem(LOOK_PREFIX + name);
  if (readSaved(CURRENT_KEY) === name) localStorage.removeItem(CURRENT_KEY);
  if (name === currentDeck) currentDeck = '';
}

// Saves an edited deck, moving its look and saved game if it has a new name. Returns false,
// changing nothing, if the browser is out of space. A game being played goes on as it was.
function replaceSavedDeck(oldName, deck) {
  if (!saveDeck(deck)) return false;
  if (deck.name !== oldName) {
    const look = localStorage.getItem(LOOK_PREFIX + oldName);
    localStorage.removeItem(LOOK_PREFIX + oldName); // first, as there may not be room for both
    localStorage.removeItem(LOOK_PREFIX + deck.name);
    if (look) storeText(LOOK_PREFIX + deck.name, look);
    localStorage.removeItem(DECK_PREFIX + oldName);
    if (readSaved(CURRENT_KEY) === oldName) store(CURRENT_KEY, deck.name);
    if (currentDeck === oldName) currentDeck = deck.name;
    renameSavedGame(oldName, deck.name); // see undo.js
  }
  if (deck.name === currentDeck) {
    if (gameStarted) gameDeck = deck; // for Restart game
    else useDeck(deck);
  }
  return true;
}

// Earlier versions saved one deck, its colours and its layout separately.
function moveOldSave() {
  const deck = readSaved('playmat-deck');
  if (!deck?.commanders || !deck.library) return;
  const name = defaultDeckName(deck);
  const look = { colors: readSaved('playmat-colors'), spots: readSaved('playmat-layout') };
  if (!saveDeck({ ...deck, name }) || !store(LOOK_PREFIX + name, look) || !store(CURRENT_KEY, name)) return;
  ['playmat-deck', 'playmat-colors', 'playmat-layout'].forEach((key) => localStorage.removeItem(key));
}

// Clears both windows and lays out this deck, ready for Start game.
let gameDeck = null; // the deck being played, for Restart game
function setUpGame(deck) {
  gameDeck = deck;
  clearUndo(); // see undo.js
  clearLog(); // see log.js
  setLoop(null);
  hidePiles();
  closeSearch();
  closeLook();
  stopPicking();
  inspect(null);
  resolvingAll = false;
  isAddingToStack = false;
  setStack([]);
  [...reminders.values()].forEach(({ note }) => note.click()); // closes them
  cards.forEach(removeCard);
  topCard = null;
  gameStarted = false;
  mulligan = null;
  worldEffects = [];
  resetTurns();
  clearMana();
  commanderColors = MANA_COLORS.filter((color) =>
    deck.commanders.some((card) => card.colorIdentity?.includes(color)));

  fitCommandZone(deck.commanders.length);
  deck.commanders.forEach((card, i) => {
    const commandRaise = deck.commanders.length - 1 - i;
    createCard({ ...card, commandRaise }, 'playmat',
      spots.command.x, spots.command.y, { pile: 'command' });
  });

  library = [...deck.library]; // shuffled when the game starts
  updateLibrary();
  updateLabels();
}

// Locks the zones, then shuffles and deals where opponents can see it.
function startGame() {
  if (gameStarted || zoneDrag || !library.length) return;
  if (!handWindow) openHand(); // needed to see the opening hand
  if (!handWindow) return; // pop-ups are blocked
  gameStarted = true;
  dealOpeningHand(0);
}

// Starts again with the same deck, and deals a new opening hand.
function restartGame() {
  if (!gameStarted || !gameDeck) return;
  setUpGame(gameDeck);
  if (handWindow) handWindow.document.getElementById('keep-mana').checked = false;
  startGame();
}

// ---------- Opening hand ----------

// Each mulligan draws a full hand. The first is free, then each one after it
// means keeping one card fewer.
function keepSize() {
  return OPENING_HAND - Math.max(0, mulligan.taken - 1);
}

function handCards() {
  return cards.filter((card) => card.zone === 'hand');
}

// Cards put on the open playmat, to go on the bottom of the library.
function cardsToBottom() {
  return cards.filter((card) => card.zone === 'playmat' && !card.pile && !card.inLibrary);
}

// Shuffles any current hand back in, then draws a new one.
async function dealOpeningHand(taken) {
  const current = { taken, phase: 'dealing' };
  mulligan = current;
  for (const card of handCards()) {
    removeCard(card);
    library.push(card.data);
  }
  const shuffled = shuffleLibrary();
  updateLabels();
  await shuffled;

  for (let i = 0; i < OPENING_HAND; i++) {
    await new Promise((resolve) => setTimeout(resolve, DEAL_DELAY_MS));
    if (mulligan !== current) return; // a new deck was imported
    if (!topCard) break;
    const card = topCard;
    Object.assign(card, {
      zone: 'hand',
      x: HAND_GAP + i * (CARD_WIDTH + HAND_GAP),
      y: HAND_TOP,
      z: ++topZ,
      inLibrary: false,
    });
    settle(card);
    turnFaceUp(card);
    render(card);
    removeTopCard();
    updateLabels();
  }
  current.phase = 'choosing';
  updateLabels();
}

function keepHand() {
  if (handCards().length > keepSize()) {
    mulligan.phase = 'bottoming';
    updateLabels();
  } else {
    finishMulligan(`Kept ${handCards().length} cards`);
  }
}

// Cards for the bottom stay face down on the playmat, and can be taken back.
function dropInMulligan(card, target) {
  if (target.zone === 'playmat') {
    if (mulligan.phase !== 'bottoming' || findPile(card, target)) return;
    Object.assign(card, target);
    settle(card);
    card.faceDown = true;
    card.flipped = false;
    showSide(card, 'playmat');
    showSide(card, 'hand');
  } else {
    Object.assign(card, target);
    settle(card);
    turnFaceUp(card);
  }
}

// Goes left to right, so the rightmost card ends up at the very bottom.
function bottomCards() {
  const chosen = cardsToBottom().sort((a, b) => a.x - b.x);
  if (handCards().length !== keepSize()) return;
  for (const card of chosen) {
    removeCard(card);
    library.push(card.data);
  }
  updateLibrary();
  finishMulligan(`Kept ${keepSize()}, put ${chosen.length} on the bottom`);
}

function finishMulligan(message) {
  mulligan = null;
  announce(message);
  updateLabels();
}

// Shows the current choice on the playmat, so opponents can follow it.
function updateMulligan() {
  document.getElementById('mulligan').hidden = !mulligan;
  if (!mulligan) return;
  const { taken, phase } = mulligan;
  const size = keepSize();
  let text = 'Drawing opening hand';
  const buttons = [];

  if (phase === 'choosing') {
    if (taken === 0) text = `Opening hand: ${OPENING_HAND} cards`;
    else if (taken === 1) text = 'Free mulligan taken';
    else text = `Mulligan to ${size}`;
    buttons.push(createButton(size === OPENING_HAND ? `Keep ${size}` : `Keep ${size}, bottom ${OPENING_HAND - size}`, keepHand));
    if (size > 1) {
      buttons.push(createButton(taken === 0 ? 'Free mulligan' : `Mulligan to ${size - 1}`,
        () => dealOpeningHand(taken + 1)));
    }
  } else if (phase === 'bottoming') {
    const placed = cardsToBottom().length;
    const extra = handCards().length - size;
    text = `Drag cards from your hand onto the playmat: ${placed} of ${placed + extra}`;
    if (extra < 0) text = `Too many cards. Take ${-extra} back into your hand.`;
    const button = createButton('Bottom these cards', bottomCards);
    button.disabled = extra !== 0;
    buttons.push(button);
  }
  document.getElementById('mulligan-text').textContent = text;
  document.getElementById('mulligan-buttons').replaceChildren(...buttons);
}

// ---------- Hand window ----------

function isHandDown() {
  return cards.some((card) => card.handDown);
}

// Puts the whole hand face down on the playmat, so opponents can see that a
// card looked at from the library is kept apart from it.
function putHandDown() {
  let hand = handCards().sort((a, b) => a.x - b.x);
  if (!hand.length) return;
  // Otherwise opponents could tell which cards are lands.
  if (handOptions.separateLands) hand = shuffle(hand);
  if (selected?.zone === 'hand') selectCard(null); // or its outline would show
  if (promptCard?.zone === 'hand') closePrompt();
  const { centerX, y, maxWidth } = HAND_DOWN;
  const gaps = Math.max(1, hand.length - 1);
  const step = Math.min(HAND_DOWN.step, (maxWidth - CARD_WIDTH) / gaps);
  const left = centerX - ((hand.length - 1) * step + CARD_WIDTH) / 2;

  hand.forEach((card, i) => {
    card.handSpot = { x: card.x, y: card.y };
    Object.assign(card, { zone: 'playmat', x: left + i * step, y, z: ++topZ, faceDown: true, handDown: true });
    showSide(card, 'playmat');
    render(card);
  });
  announce(`Hand put face down (${hand.length} card${hand.length === 1 ? '' : 's'})`);
  updateLabels();
}

function pickHandUp() {
  cards.filter((card) => card.handDown).forEach((card) => {
    Object.assign(card, card.handSpot, { zone: 'hand', z: ++topZ });
    settle(card);
    turnFaceUp(card);
    render(card);
  });
  announce('Hand picked up');
  updateLabels();
}

function isLandInHand(card) {
  return /\bLand\b/.test((currentFace(card) ?? card.data).typeLine);
}

// Runs after anything changes, unless the player wants to arrange the hand freely.
function tidyHand() {
  if (handOptions.tidy) straightenHand();
}

// Stacks lands in columns on the left, with only their names showing. Returns where
// the rest of the hand starts.
function stackLands(lands) {
  const fullStep = CARD_WIDTH + HAND_GAP;
  const columnOf = (card) => Math.round((card.x - HAND_GAP) / fullStep);
  lands.sort((a, b) => columnOf(a) - columnOf(b) || a.y - b.y || a.x - b.x);
  // In a short window, the bottom of the last land can be cut off.
  const room = handWindow.innerHeight - HAND_TOP - CARD_HEIGHT / 2;
  const perColumn = Math.max(1, Math.floor(room / LAND_NAME_STEP) + 1);
  lands.forEach((card, i) => {
    card.x = HAND_GAP + Math.floor(i / perColumn) * fullStep;
    card.y = HAND_TOP + (i % perColumn) * LAND_NAME_STEP;
    card.z = ++topZ;
    render(card);
  });
  return HAND_GAP + Math.ceil(lands.length / perColumn) * fullStep + (lands.length ? HAND_GAP : 0);
}

// Lines the hand up in its current order. Uses more rows if the window is tall
// enough, and overlaps cards only when they don't fit. Each card overlaps the
// one to its left, so the start of every name stays visible.
function straightenHand() {
  if (!handWindow) return;
  const rowHeight = CARD_HEIGHT + HAND_GAP;
  const rowOf = (card) => Math.round((card.y - HAND_TOP) / rowHeight);
  const inHand = handCards().filter((card) => !card.drag);
  const isStacked = (card) => handOptions.separateLands && isLandInHand(card);
  const left = stackLands(inHand.filter(isStacked));
  const hand = inHand
    .filter((card) => !isStacked(card))
    .sort((a, b) => rowOf(a) - rowOf(b) || a.x - b.x);
  if (!hand.length) return;

  const fullStep = CARD_WIDTH + HAND_GAP;
  const width = handWidth() - left - HAND_GAP;
  const fitPerRow = Math.max(1, Math.floor((width + HAND_GAP) / fullStep));
  const maxRows = Math.max(1, Math.floor((handWindow.innerHeight - HAND_TOP) / rowHeight));
  const rows = Math.min(maxRows, Math.ceil(hand.length / fitPerRow));
  const perRow = Math.max(fitPerRow, Math.ceil(hand.length / rows));
  const step = perRow > 1
    ? clamp((width - CARD_WIDTH) / (perRow - 1), 0, fullStep)
    : 0;

  hand.forEach((card, i) => {
    card.x = left + (i % perRow) * step;
    card.y = HAND_TOP + Math.floor(i / perRow) * rowHeight;
    card.z = ++topZ;
    settle(card);
    render(card);
  });
}

// Puts cards from the library at the right of the hand. A tidy hand then lines them
// up. Otherwise they overlap there, and the rest of the hand stays where it is.
function addToHand(list) {
  const right = handOptions.tidy ? handWindow.innerWidth : handWidth() - CARD_WIDTH - HAND_GAP;
  list.forEach((data, i) => {
    const x = handOptions.tidy ? right : right - (list.length - 1 - i) * NEW_CARD_STEP;
    const card = createCard(data, 'hand', x, HAND_TOP);
    if (handOptions.tidy) return;
    settle(card);
    render(card);
  });
}

let openSearchPanel = null; // set each time the hand window opens
function setUpSearch(find) {
  const text = find('search-text');
  const results = find('search-results');
  const tutorButton = find('tutor');
  const sourceSelect = find('search-source');
  const countInput = find('search-count');
  const shuffleInput = find('search-shuffle');
  let sources = [];
  let rule = null; // what the chosen source can find, or null if it isn't known

  function createOption(value, label) {
    const option = results.ownerDocument.createElement('option');
    option.value = value;
    option.textContent = label;
    return option;
  }

  // Shows a large picture of the chosen card beside the list, see inspect.js.
  function showChosen() {
    const [name, isInGraveyard] = readFound(results.value);
    const places = isInGraveyard ? graveyardCards().map(({ data }) => data) : library;
    const chosen = results.selectedIndex === -1 ? null : places.find((card) => card.name === name);
    tutorButton.disabled = !chosen;
    if (chosen) inspectTutored(chosen);
  }

  // Lists names alphabetically, so the library's order stays unknown. Only has the cards
  // that the source can find, unless a deck saved long ago lacks the details to tell.
  function showResults() {
    const query = text.value.trim();
    const matches = new Map();
    const onlyFindable = rule?.isLimited && library.every((card) => card.typeLine !== undefined);
    for (const card of library) {
      if (!matchesSearch(card, query) || (onlyFindable && !rule.canFind(card))) continue;
      const match = matches.get(card.name) || {
        count: 0,
        altNames: new Set(),
        eligible: Boolean(rule?.isLimited && rule.canFind(card)),
      };
      match.count += 1;
      (card.altNames || []).forEach((altName) => match.altNames.add(altName));
      matches.set(card.name, match);
    }
    const names = [...matches.keys()].sort((a, b) =>
      matches.get(b).eligible - matches.get(a).eligible || a.localeCompare(b));
    results.replaceChildren(...names.map((name) => {
      const { count, altNames, eligible } = matches.get(name);
      const alternates = altNames.size ? ` / ${[...altNames].join(' / ')}` : '';
      const option = createOption(name,
        `${eligible ? '\u2713 ' : ''}${name}${alternates}${count > 1 ? ` (${count})` : ''}`);
      option.classList.toggle('eligible', eligible);
      return option;
    }));
    // Like Finale of Devastation
    const alsoFound = rule?.usesGraveyard ? [...new Set(graveyardCards().map(({ data }) => data)
      .filter((data) => matchesSearch(data, query) && rule.canFind(data)).map(({ name }) => name))].sort() : [];
    results.append(...alsoFound.map((name) => {
      const option = createOption(name + IN_GRAVEYARD, `\u2713 ${name}${IN_GRAVEYARD}`);
      option.classList.add('eligible');
      return option;
    }));
    results.selectedIndex = query && names.length + alsoFound.length ? 0 : -1;
    showChosen();
  }

  // Fills in the settings from the chosen card's rules text.
  function useSource() {
    const source = sources[sourceSelect.selectedIndex]; // undefined for "Other effect"
    rule = source?.rule || null;
    const { count, shuffleAfter, entering, entersTapped } = rule
      || { count: 1, shuffleAfter: true, entering: 0, entersTapped: false };
    countInput.value = count === Infinity ? '' : count;
    shuffleInput.checked = shuffleAfter;

    const tips = ['Card names are only shown here. Opponents see the settings above.'];
    if (rule?.isLimited) tips.push(`Only shows cards ${source.name} can find. For any card, choose Other effect.`);
    if (rule?.unclear.length) tips.push(`Check this part yourself: ${rule.unclear.join('; ')}.`);
    if (entering) {
      tips.push(`${entering === Infinity ? 'What you find' : `The first ${entering === 1 ? 'card' : `${entering} cards`} you find`} will enter the battlefield face up${entersTapped ? ', tapped' : ''}.`);
    }
    if (rule?.putOnTop) tips.push('After the shuffle, drag the card onto the library.');
    if (library.some((card) => card.typeLine === undefined)) {
      tips.push('Import your deck again so the app can read every card.');
    }
    find('search-tip').textContent = tips.join(' ');
    changeSearch({ source: source?.name || '', count, shuffleAfter, entering, entersTapped });
    showResults();
  }

  // If a search is already open, it starts again for the newly selected card.
  openSearchPanel = () => {
    if (shuffling || look || !library.length) return;
    if (search) changeSearch({ found: 0 });
    else startSearch();
    sources = findSearchSources();
    sourceSelect.replaceChildren(
      ...sources.map((source, i) => createOption(i, source.name)),
      createOption('other', 'Other effect')
    );
    sourceSelect.selectedIndex = 0;
    text.value = '';
    useSource(); // also fills in the list
    find('search-panel').hidden = false;
    text.focus();
  };
  find('open-search').addEventListener('click', openSearchPanel);
  sourceSelect.addEventListener('change', useSource);
  countInput.addEventListener('input', () => {
    const count = countInput.value === '' ? Infinity : Math.max(1, Math.floor(Number(countInput.value)));
    if (search) changeSearch({ count });
  });
  shuffleInput.addEventListener('change', () => {
    if (search) changeSearch({ shuffleAfter: shuffleInput.checked });
  });
  text.addEventListener('input', showResults);
  results.addEventListener('change', showChosen);
  tutorButton.addEventListener('click', () => {
    tutor(results.value);
    if (!search) return;
    text.value = ''; // ready for the next card
    showResults();
    text.focus();
  });
  // Double-clicking a name does the same. The empty space under them doesn't count.
  results.addEventListener('dblclick', (e) => {
    if (e.target.closest('option')) tutorButton.click();
  });
  find('finish-search').addEventListener('click', finishSearch);

  // Shows the hand behind the panel until the button is let go, wherever the mouse is.
  const peekButton = find('peek-hand');
  peekButton.addEventListener('mousedown', (e) => e.preventDefault()); // keeps the search box ready to type in
  peekButton.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    peekButton.setPointerCapture(e.pointerId);
    find('search-panel').classList.add('see-through');
  });
  peekButton.addEventListener('lostpointercapture', () => find('search-panel').classList.remove('see-through'));
}

function setUpColors(find) {
  const playmatInput = find('playmat-color');
  const sleeveInput = find('sleeve-color');
  const cardBackInput = find('use-card-back');
  const showStatus = (message) => { find('colors-status').textContent = message; };

  function showValues() {
    playmatInput.value = colors.playmat;
    sleeveInput.value = colors.sleeve;
    cardBackInput.checked = colors.useCardBack;
    find('remove-playmat-picture').disabled = !colors.playmatImage;
    find('remove-sleeve-picture').disabled = !colors.sleeveImage;
  }

  // Changes are saved with the deck straight away. The button saves them again,
  // such as after making room.
  function save() {
    showValues();
    if (!currentDeck) {
      showStatus('Load a deck first, so this look can be saved with it.');
    } else if (saveLook()) {
      showStatus(`Playmat, sleeves and zone layout saved with ${currentDeck}.`);
    } else {
      showStatus("The browser is out of space, so this look will be gone after a refresh. Delete a saved deck, then click Save to deck.");
    }
  }
  find('save-look').addEventListener('click', save);

  // Colours change live while picking, and are saved once picked. Changing the
  // sleeve turns the Magic card back off.
  playmatInput.addEventListener('input', () => changeColors({ playmat: playmatInput.value }));
  sleeveInput.addEventListener('input', () => changeColors({ sleeve: sleeveInput.value, useCardBack: false }));
  playmatInput.addEventListener('change', save);
  sleeveInput.addEventListener('change', save);
  cardBackInput.addEventListener('change', () => {
    changeColors({ useCardBack: cardBackInput.checked });
    save();
  });

  function setUpPicture(id, width, height, toChanges) {
    const input = find(id);
    input.addEventListener('change', async () => {
      const [file] = input.files;
      if (!file) return;
      const deckName = currentDeck;
      try {
        const picture = await fitPicture(file, width, height);
        if (deckName !== currentDeck) return; // another deck was loaded meanwhile
        changeColors(toChanges(picture));
        save();
      } catch {
        showStatus("The browser can't read that picture. Try a JPG or PNG.");
      } finally {
        input.value = ''; // so the same file can be chosen again
      }
    });
    find(`remove-${id}`).addEventListener('click', () => {
      changeColors(toChanges(null));
      save();
    });
  }
  setUpPicture('playmat-picture', PLAYMAT_WIDTH, PLAYMAT_HEIGHT, (picture) => ({ playmatImage: picture }));
  // Twice the size of a card, so it stays sharp.
  setUpPicture('sleeve-picture', CARD_WIDTH * 2, CARD_HEIGHT * 2,
    (picture) => ({ sleeveImage: picture, ...(picture && { useCardBack: false }) }));

  find('reset-layout').addEventListener('click', () => {
    if (gameStarted || zoneDrag) return;
    resetLayout();
    save();
  });

  find('open-colors').addEventListener('click', () => {
    showValues();
    find('reset-layout').disabled = gameStarted; // zones are locked during a game
    showStatus(currentDeck ? `Changes are saved with ${currentDeck}.` : '');
  });
}

// Closes the button menus after a choice, or a click anywhere else.
function setUpMenus(doc) {
  const closeMenus = (shouldClose) => doc.querySelectorAll('.menu[open]').forEach((menu) => {
    if (shouldClose(menu)) menu.open = false;
  });
  doc.addEventListener('pointerdown', (e) => closeMenus((menu) => !menu.contains(e.target)), true);
  doc.addEventListener('click', (e) => {
    if (e.target.closest('.menu-items button')) closeMenus(() => true);
  });
  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenus(() => true);
  });
}

// The buttons that open each page also fill it in, where they're set up.
function setUpSettings(find) {
  const pages = ['general', 'colors', 'import', 'shortcuts'];
  for (const page of pages) {
    find(`open-${page}`).addEventListener('click', () => {
      for (const other of pages) {
        find(`${other}-panel`).hidden = other !== page;
        find(`open-${other}`).classList.toggle('active', other === page);
      }
    });
  }
  find('open-settings').addEventListener('click', () => {
    find('open-general').click();
    find('settings-panel').hidden = false;
  });
  find('close-settings').addEventListener('click', () => { find('settings-panel').hidden = true; });

  const blingBox = find('use-bling');
  blingBox.checked = handOptions.bling;
  blingBox.addEventListener('change', () => {
    handOptions.bling = blingBox.checked;
    store(HAND_OPTIONS_KEY, handOptions);
    startStreaks(); // or stops them, see pings.js
  });
}

function setUpHandTools(doc) {
  const find = (id) => doc.getElementById(id);
  setUpMenus(doc);
  setUpSettings(find);
  const tidyBox = find('tidy-hand');
  const landsBox = find('separate-lands');
  tidyBox.checked = handOptions.tidy;
  landsBox.checked = handOptions.separateLands;
  landsBox.disabled = !handOptions.tidy;
  for (const box of [tidyBox, landsBox]) {
    box.addEventListener('change', () => {
      Object.assign(handOptions, { tidy: tidyBox.checked, separateLands: landsBox.checked });
      landsBox.disabled = !handOptions.tidy;
      store(HAND_OPTIONS_KEY, handOptions);
      tidyHand();
    });
  }
  find('straighten-board').addEventListener('click', straightenBoard);
  find('restart-game').addEventListener('click', () => {
    if (!gameStarted) announce('Click Start game first');
    else if (doc.defaultView.confirm('End this game and start again with the same deck?')) restartGame();
  });
  find('hand-down').addEventListener('click', () => {
    if (isHandDown()) pickHandUp();
    else putHandDown();
  });
  find('shuffle').addEventListener('click', () => {
    if (!shuffling) shuffleLibrary();
  });
  setUpSearch(find);
  setUpLook(find);
  setUpStack(find);
  setUpInspect(find);
  setUpColors(find);
  setUpTable(find);
  setUpPiles(find);
  setUpLog(find);
  setUpLoop(find);
  find('undo').addEventListener('click', undo);
  setUpManaTools(find);
  find('previous-phase').addEventListener('click', previousPhase);
  find('next-turn').addEventListener('click', () => (turnOwner ? nextTurn() : passTurn()));
  find('next-phase').addEventListener('click', () => (turnOwner ? passTurn() : nextPhase()));

  const panel = find('import-panel');
  const loadButton = find('load-deck');
  const showStatus = (message) => { find('import-status').textContent = message; };

  const deckList = find('saved-decks');
  let editing = null; // the saved deck being edited

  // Fills the boxes with a saved deck, or empties them with null.
  function setEditing(deck) {
    editing = deck;
    panel.reset();
    if (deck) {
      find('decklist').value = decklistText(deck);
      find('commander').value = deck.commanders[0]?.name ?? '';
      find('partner').value = deck.commanders[1]?.name ?? '';
      find('deck-name').value = deck.name;
    }
    find('edit-title').textContent = deck ? `Editing ${deck.name}` : '';
    find('edit-title').hidden = !deck;
    find('edit-tip').hidden = !deck;
    find('cancel-edit').hidden = !deck;
    loadButton.textContent = deck ? 'Save changes' : 'Import and save';
    for (const id of ['saved-decks', 'open-deck', 'edit-deck', 'delete-deck']) find(id).disabled = Boolean(deck);
    showSavedDecks();
  }

  // Shows the card on the line that was clicked, or moved to with the keyboard, in the inspect
  // area. Ones that aren't in the deck yet are looked up, once the cursor stops.
  const lookedUp = new Map(); // line -> card data
  let lineTimer = 0;
  let latestLine = '';
  function inspectLine() {
    clearTimeout(lineTimer);
    const entry = entryAtCursor(find('decklist'));
    latestLine = entry ? [entry.name, entry.set, entry.number].join('|') : '';
    if (!entry) return;
    const line = latestLine;
    const inDeck = editing && !entry.set
      && [...editing.commanders, ...editing.library].find((card) => nameKey(card.name) === nameKey(entry.name));
    const known = inDeck || lookedUp.get(line);
    if (known) {
      inspectTutored(known); // see inspect.js
      return;
    }
    lineTimer = setTimeout(async () => {
      if (loadButton.disabled) return; // already loading a deck
      await lookUpCards([entry], () => {}).catch(() => {}); // offline, or still being typed
      if (!entry.card) return;
      lookedUp.set(line, entry.card);
      if (line === latestLine && !panel.hidden) inspectTutored(entry.card);
    }, LINE_DELAY_MS);
  }
  for (const type of ['click', 'keyup']) find('decklist').addEventListener(type, inspectLine);

  async function saveEdit() {
    const old = editing;
    const deck = await editDeck(old, find('decklist').value,
      find('commander').value.trim(), find('partner').value.trim(), showStatus);
    deck.name = find('deck-name').value.trim() || defaultDeckName(deck);
    if (editing !== old) return; // closed while the cards were loading
    if (deck.name !== old.name && loadSavedDeck(deck.name)
      && !doc.defaultView.confirm(`Replace the other deck called ${deck.name}? This can't be undone.`)) {
      showStatus('Choose another name.');
      return;
    }
    if (!replaceSavedDeck(old.name, deck)) throw new Error("The browser is out of space, so nothing was changed.");
    setEditing(null);
    const total = deck.commanders.length + deck.library.length;
    showStatus([
      `Saved ${deck.name}: ${total} cards. Commander: ${defaultDeckName(deck)}.`,
      describeChanges(old, deck),
      deck.skipped && `Left out ${deck.skipped} sideboard, maybeboard or other extra cards.`,
      gameStarted && deck.name === currentDeck && 'This game goes on with the old list. Restart game uses the new one.',
    ].filter(Boolean).join(' '));
  }
  function showSavedDecks() {
    deckList.replaceChildren(...savedDeckNames().map((name) => {
      const option = doc.createElement('option');
      option.value = name;
      option.textContent = name;
      option.selected = name === currentDeck;
      return option;
    }));
  }

  find('open-import').addEventListener('click', () => {
    showStatus('');
    if (!editing) showSavedDecks();
  });

  find('open-deck').addEventListener('click', async () => {
    const name = deckList.value;
    if (!name || loadButton.disabled) return;
    if (gameStarted && !doc.defaultView.confirm(`End this game and load ${name}?`)) return;
    showStatus(`Loading ${name}...`);
    if (await openSavedDeck(name)) showStatus(`Loaded ${name}.`);
  });

  find('edit-deck').addEventListener('click', () => {
    const deck = loadSavedDeck(deckList.value);
    if (!deck || loadButton.disabled) return;
    showStatus('');
    setEditing(deck);
  });
  find('cancel-edit').addEventListener('click', () => {
    showStatus('');
    setEditing(null);
  });

  find('delete-deck').addEventListener('click', () => {
    const name = deckList.value;
    if (!name || !doc.defaultView.confirm(`Delete ${name} and its look? This can't be undone.`)) return;
    deleteSavedDeck(name);
    showSavedDecks();
    showStatus(`Deleted ${name}.`);
  });

  find('close-settings').addEventListener('click', () => {
    if (editing) setEditing(null);
  });

  panel.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (loadButton.disabled) return;
    loadButton.disabled = true;

    try {
      if (editing) {
        await saveEdit();
        return;
      }
      const deck = await importDeck(
        find('decklist').value,
        find('commander').value.trim(),
        find('partner').value.trim(),
        showStatus
      );
      deck.name = find('deck-name').value.trim() || defaultDeckName(deck);
      const saved = saveDeck(deck);
      useDeck(deck);
      panel.reset();
      showSavedDecks();

      const total = deck.commanders.length + deck.library.length;
      const messages = [`Loaded ${total} cards as ${deck.name}. Commander: ${defaultDeckName(deck)}.`];
      if (deck.skipped) messages.push(`Left out ${deck.skipped} sideboard, maybeboard or other extra cards.`);
      if (!saved) messages.push("The browser couldn't save this deck, so it will be gone after a refresh.");
      showStatus(messages.join(' '));
    } catch (error) {
      showStatus(error instanceof TypeError
        ? "Couldn't reach Scryfall. Check your connection and try again."
        : error.message);
    } finally {
      loadButton.disabled = false;
    }
  });
}

// The hand's cards are remembered, so reopening the window brings them back.
function handClosed() {
  measuredInsets.delete(handWindow);
  if (promptCard?.zone === 'hand') closePrompt();
  if (selected?.zone === 'hand') selectCard(null);
  handWindow = null;
  for (const card of cards) {
    card.elements.hand = null;
    endDrag(card);
  }
  cancelLook();
  finishSearch();
  openHandButton.hidden = false;
  recordSoon(); // see undo.js
}

function openHand() {
  if (handWindow) return;
  // Uses the space below this window, up to a height where inspected cards are easy to read.
  const top = window.screenY + window.outerHeight;
  const spaceBelow = (screen.availTop ?? 0) + screen.availHeight - top - 70; // less its title bar
  const height = Math.round(clamp(spaceBelow, 260, 420));
  // A blank window belongs to this page, so this works from a local file.
  const win = window.open('', '_blank',
    `popup,width=1280,height=${height},left=${window.screenX},top=${top}`);
  if (!win) {
    openHandButton.textContent = 'Allow pop-ups, then click again';
    return;
  }

  handWindow = win;
  const doc = win.document;
  doc.title = 'Hand (private)';
  for (const id of ['ui-style', 'card-style']) {
    doc.head.append(doc.importNode(document.getElementById(id), true));
  }
  doc.body.append(doc.importNode(document.getElementById('hand-template').content, true));
  setUpHandTools(doc);
  applyColors();
  trackWindow(win);

  win.addEventListener('pagehide', handClosed);
  win.addEventListener('keydown', changePhaseWithKeys);
  win.addEventListener('keydown', activateWithKey);
  win.addEventListener('keydown', triggerWithKey); // see events.js
  watchHoldKey(win); // see abilities.js
  watchActions(win); // see undo.js
  win.addEventListener('resize', () => {
    for (const card of cards) {
      if (card.zone !== 'hand' || card.drag) continue;
      settle(card);
      render(card);
    }
    tidyHand();
  });

  for (const card of cards) {
    addElement(card, 'hand');
    settle(card);
    render(card);
  }
  updateLabels(); // also straightens the hand
  openHandButton.textContent = 'Open hand window';
  openHandButton.hidden = true;
}

// Clicking an empty part of the playmat clears the selection.
playmat.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.card, button, #mana-tracker, .floating-mana, #stack, #prompt, #pairing, #picking, #owed, .reminder, #token-menu, #counter-menu')) return;
  selectCard(null);
  setAttaching(null);
});

document.getElementById('start-game').addEventListener('click', startGame);

openHandButton.addEventListener('click', openHand);
trackWindow(window);

// The hand window can't work without this page, so they close together.
window.addEventListener('pagehide', () => handWindow?.close());

applyColors();
applyLayout();
updateLabels();

// Bring back the last deck used, with its look showing straight away.
moveOldSave();
const lastDeck = readSaved(CURRENT_KEY) ?? '';
loadLook(lastDeck);
openSavedDeck(lastDeck);
