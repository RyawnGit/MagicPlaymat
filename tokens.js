// The card menu: press T with a card selected. It activates that card's abilities
// (see abilities.js), makes its tokens,
// copies it, or finds any other card on Scryfall. Uses functions from app.js.

const SEARCH_URL = 'https://api.scryfall.com/cards/search';
const SEARCH_DELAY_MS = 500; // Scryfall allows 2 searches per second
const MAX_RESULTS = 24;
const MAX_TOKENS = 20; // made at once
const COLUMN_WIDTH = 134; // a card plus a small gap
const GIVEN_PEEK = 22; // how much of a card another player controls shows: half as much as the hand's
const GIVEN_WIDTH = 700; // fits between the mana tracker and the turn display
const TOKEN_STEP = 30; // keeps the names of stacked tokens visible

const tokenMenu = document.getElementById('token-menu');
const tokenAmount = document.getElementById('token-amount');
const tokenList = document.getElementById('token-list');
const tokenStatus = document.getElementById('token-status');
const tokenActions = document.getElementById('token-actions');
const tokenSearch = document.getElementById('token-search');
const searchStatus = document.getElementById('token-search-status');
const chosenActions = document.getElementById('chosen-actions');
const tokenResults = document.getElementById('token-results');

const knownTokens = new Map(); // Scryfall ID -> card data, so each is loaded once
let menuCard = null; // the card the menu is open for
let searchTimer = 0;
let latestSearch = 0; // so a slow, older search can't replace a newer one

// ---------- Finding cards ----------

async function loadTokens(ids) {
  const missing = ids.filter((id) => !knownTokens.has(id));
  if (missing.length) {
    const found = await fetchCollection(missing.map((id) => ({ id })), () => {});
    found.forEach((card) => knownTokens.set(card.id, toCard(card)));
  }
  return ids.map((id) => knownTokens.get(id)).filter(Boolean);
}

// Finds cards and tokens with every typed word in their name. The most played
// come first, after any exact match.
async function searchScryfall(text, filter = '') {
  const words = text.replace(/[\u2018\u2019]/g, "'").replace(/["\\]/g, ' ')
    .split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
  if (!words.length) return [];
  const query = `${words.map((word) => `name:"${word}"`).join(' ')} ${filter} -layout:art_series`;
  const params = new URLSearchParams({
    q: query, unique: 'cards', order: 'edhrec', include_extras: 'true',
  });
  const response = await fetch(`${SEARCH_URL}?${params}`);
  if (response.status === 404) return []; // nothing found
  if (!response.ok) throw new Error(`Scryfall returned error ${response.status}. Wait a minute and try again.`);

  const isExact = (card) => nameKey(card.name) === nameKey(text);
  return (await response.json()).data
    .filter((card) => card.image_uris || card.card_faces?.[0].image_uris)
    .sort((a, b) => isExact(b) - isExact(a))
    .slice(0, MAX_RESULTS)
    .map(toCard);
}

function errorMessage(error) {
  return error instanceof TypeError
    ? "Couldn't reach Scryfall. Check your connection and try again."
    : error.message;
}

// ---------- Making and changing cards ----------

// The first free spot beside a card. New cards run down a column so their names
// stay visible, then start another column towards the middle of the playmat.
function findFreeSpot(source) {
  const start = source.pile
    ? { x: (PLAYMAT_WIDTH - CARD_WIDTH) / 2, y: 380 }
    : { x: source.x, y: clamp(source.y, 0, 380) };
  const direction = start.x > PLAYMAT_WIDTH / 2 ? -1 : 1;
  const isTaken = (x, y) => cards.some((card) => card.zone === 'playmat'
    && Math.abs(card.x - x) < 20 && Math.abs(card.y - y) < 20);

  let spot = start;
  for (let column = source.pile ? 0 : 1; ; column++) {
    const x = start.x + direction * column * COLUMN_WIDTH;
    if (x < 0 || x > PLAYMAT_WIDTH - CARD_WIDTH) return spot; // full, so stack on the last spot
    for (let y = start.y; y <= 500; y += TOKEN_STEP) {
      spot = { x, y };
      if (!isTaken(x, y)) return spot;
    }
  }
}

// Options say what the new cards are: { token: true } or { borrowed: true }. Returns them.
function addCards(source, data, amount, options) {
  const entered = [];
  for (let i = 0; i < amount; i++) {
    const { x, y } = findFreeSpot(source);
    // Only the real commander can go to the command zone.
    entered.push(createCard({ ...data, commandRaise: undefined }, 'playmat', x, y, options));
  }
  cardsEntered(entered);
  if (options.token) entered.forEach((card) => startEvents('created', card)); // see events.js
  return entered;
}

function makeTokens(source, data, options = {}) {
  const amount = clamp(Math.floor(Number(tokenAmount.value)) || 1, 1, MAX_TOKENS);
  addCards(source, data, amount, { ...options, token: true });
  announce(`Created ${amount} \u00d7 ${data.name}`);
  closeTokenMenu();
}

// Cards like Gilded Drake go to the other player in exchange for what they take.
function swapsItself(card) {
  return isOnBattlefield(card)
    && /\bexchange control of this \w+ and\b/i.test(currentFace(card)?.text);
}

function takeCard(source, data) {
  const isSwap = swapsItself(source);
  addCards(source, data, 1, { borrowed: true });
  closeTokenMenu();
  if (isSwap) giveAway(source);
  announce(isSwap ? `Swapped ${source.name} for ${data.name}` : `Took ${data.name} from another player`);
}

// Another player controls the card now, so it peeks in upside down from their
// side of the playmat. Dragging it off the edge takes it back.
function giveAway(card) {
  closePrompt(card);
  closeCounterMenu(card);
  unpair(card);
  detach(card);
  detachAll(card);
  if (card === attaching) setAttaching(null);
  if (card === selected) selectCard(null);
  Object.assign(card, { given: true, tapped: false });
  raise(card);
  updateLabels();
}

// Lines up the cards other players control along the top edge, in the middle.
function arrangeGiven() {
  const given = cards.filter((card) => card.given);
  const step = Math.min(COLUMN_WIDTH, (GIVEN_WIDTH - CARD_WIDTH) / Math.max(1, given.length - 1));
  given.forEach((card, i) => {
    card.x = (PLAYMAT_WIDTH - CARD_WIDTH) / 2 + (i - (given.length - 1) / 2) * step;
    card.y = GIVEN_PEEK - CARD_HEIGHT;
    render(card);
  });
}

// Changes what a card is. Its place, and whether it's tapped, stay the same.
function setIdentity(card, data) {
  Object.assign(card, { data, name: data.name, image: data.image, flipped: false });
  if (data.backImage) new Image().src = data.backImage;
  if (card.pairedWith) [card, card.pairedWith].forEach(showPair); // the name or ability changed
  updateAnyColor();
}

function becomeCard(card, data) {
  const oldName = card.name;
  const isEntering = enteringCopy === card; // a clone, see enter.js
  closePrompt(card);
  card.original ??= card.data;
  setIdentity(card, { ...data, commandRaise: card.original.commandRaise });
  animateTurn(card, () => showSide(card, 'playmat'));
  announce(`${oldName} became ${data.name}`);
  closeTokenMenu();
  enteringCopy = null;
  if (isEntering) cardsEntered([card], false, card.castFrom);
  else startLoyalty(card);
}

function turnBack(card) {
  const oldName = card.name;
  const wasSwapped = Boolean(card.data.textBox); // see textbox.js
  closePrompt(card);
  setIdentity(card, card.original);
  card.original = null;
  animateTurn(card, () => showSide(card, 'playmat'));
  announce(wasSwapped ? `${card.name} has its own text box again` : `${oldName} turned back into ${card.name}`);
  closeTokenMenu();
}

// Runs when a card goes to a pile, the library or the hand. Tokens and other
// players' cards are removed, and then this returns true. A card that became
// something else is itself again.
function leavePlay(card) {
  if (card.token || card.borrowed) {
    removeCard(card);
    announce(card.token ? `${card.name} token removed` : `${card.name} returned to its owner`);
    return true;
  }
  if (card.original) {
    setIdentity(card, card.original);
    card.original = null;
    showSide(card, 'playmat');
    showSide(card, 'hand');
  }
  return false;
}

// ---------- The menu ----------

function createPicture(data, onClick) {
  const button = createButton('', onClick);
  button.title = data.name;
  const image = document.createElement('img');
  image.src = data.image;
  image.alt = data.name;
  button.append(image);
  return button;
}

async function showTokens(card) {
  // Also those of abilities it has from other cards, like Marvin's.
  const lenders = isOnBattlefield(card) && currentFace(card) ? findLenders(card, currentBoard()) : [];
  const borrowed = lenders.filter(({ lines }) => lines.some((line) => /\bcreate/i.test(line)))
    .flatMap((lender) => lender.card.data.tokens || []);
  const ids = [...new Set([...(card.data.tokens || []), ...borrowed])];
  tokenList.replaceChildren();
  tokenStatus.textContent = ids.length ? 'Loading tokens...' : 'This card makes no tokens of its own.';
  if (!ids.length) return;
  try {
    const tokens = await loadTokens(ids);
    if (card !== menuCard) return;
    tokenStatus.textContent = 'Click a token to create it:';
    tokenList.replaceChildren(...tokens.map((data) =>
      createPicture(data, () => makeTokens(card, data))));
  } catch (error) {
    if (card === menuCard) tokenStatus.textContent = errorMessage(error);
  }
}

// Asks what to do with a card found on Scryfall.
function chooseResult(card, data) {
  const title = document.createElement('p');
  title.textContent = `${data.name}:`;
  chosenActions.replaceChildren(title);
  if (!card.pile) {
    chosenActions.append(createButton(`Turn ${card.name} into it`, () => becomeCard(card, data)));
  }
  chosenActions.append(
    ...exileButtons(card, data), // see exiled.js
    createButton(swapsItself(card) ? `Swap ${card.name} for it` : 'Take it from another player', () => takeCard(card, data)),
    createButton('Create it as a token', () => makeTokens(card, data))
  );
  chosenActions.scrollIntoView({ block: 'nearest' });
}

function clearResults() {
  clearTimeout(searchTimer);
  latestSearch += 1;
  searchStatus.textContent = '';
  chosenActions.replaceChildren();
  tokenResults.replaceChildren();
}

async function showResults(card, text) {
  latestSearch += 1;
  const thisSearch = latestSearch;
  searchStatus.textContent = 'Searching...';
  try {
    const results = await searchScryfall(text, exchanging ? 'type:creature' : '');
    if (thisSearch !== latestSearch) return;
    if (exchanging) {
      const own = ownCreatures(text);
      searchStatus.textContent = own.length ? 'Yours first, then any other creature:'
        : results.length ? "Another player's creature:" : 'No creatures found.';
      tokenResults.replaceChildren(...own, ...results.map((data) => createPicture(data, () => exchangeWith({ data }))));
      return;
    }
    searchStatus.textContent = results.length ? 'Click a card to choose it:' : 'No cards found.';
    tokenResults.replaceChildren(...results.map((data) =>
      createPicture(data, () => chooseResult(card, data))));
  } catch (error) {
    if (thisSearch === latestSearch) searchStatus.textContent = errorMessage(error);
  }
}

// Opens a menu on whichever side of the playmat the card isn't, or clear of the stack.
function placeMenu(menu, card) {
  const onRight = card.x + CARD_WIDTH / 2 > PLAYMAT_WIDTH / 2;
  const sides = [Math.max(10, card.x - 360), card.x + CARD_WIDTH + 35];
  menu.hidden = false;
  menu.style.left = `${menuLeft(onRight ? sides : sides.reverse(), menu.offsetWidth)}px`; // see boxes.js
  menu.scrollTop = 0;
}

function openTokenMenu(card) {
  closeCounterMenu();
  menuCard = card;
  document.getElementById('token-title').textContent = card.name;
  tokenAmount.value = 1;
  tokenSearch.value = '';
  clearResults();

  tokenActions.replaceChildren(createButton(`Create a token copy of ${card.name}`,
    () => makeTokens(card, printedData(card.data), { flipped: card.flipped })));
  if (card.original && !card.pile) {
    tokenActions.append(createButton(card.data.textBox ? 'Give back its own text box' : `Turn back into ${card.original.name}`, () => turnBack(card)));
  }

  tokenActions.append(...pairButtons(card), ...exchangeButtons(card), ...damageButtons(card), ...eventButtons(card));

  showAbilities(card);
  placeMenu(tokenMenu, card);
  showTokens(card);
}

// Without a card, closes any menu. With one, only that card's menu.
function closeTokenMenu(card = menuCard) {
  if (!menuCard || card !== menuCard) return;
  menuCard = null;
  enteringCopy = null;
  tokenMenu.hidden = true;
  clearResults();
  stopExchange(); // see textbox.js
}

tokenSearch.addEventListener('input', () => {
  clearResults();
  const card = menuCard;
  const text = tokenSearch.value.trim();
  if (!text && exchanging) showOwnCreatures(); // see textbox.js
  if (text.length < 2) return;
  searchTimer = setTimeout(() => showResults(card, text), SEARCH_DELAY_MS);
});

document.getElementById('close-tokens').addEventListener('click', () => closeTokenMenu());

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeTokenMenu();
    return;
  }
  if (e.key.toLowerCase() !== 't' || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.target.matches?.('input, select, textarea') || !gameStarted || mulligan) return;
  e.preventDefault();
  if (menuCard) closeTokenMenu();
  else if (selected && canSelect(selected)) openTokenMenu(selected);
  else announce(selected ? 'For a card in your hand, press A' : 'Click a card first, then press T');
});
