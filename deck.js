// Turns a pasted decklist into card data, and saves it in the browser.

const COLLECTION_URL = 'https://api.scryfall.com/cards/collection';
const BATCH_SIZE = 75; // Scryfall's limit per request
const BATCH_DELAY_MS = 600; // Scryfall allows 2 of these requests per second
const DECK_PREFIX = 'playmat-deck:'; // each saved deck is stored under its name

// Headings that can appear in an export. Cards under "skip" are left out.
const SECTIONS = {
  commander: 'commander',
  commanders: 'commander',
  deck: 'main',
  main: 'main',
  mainboard: 'main',
  about: 'skip',
  sideboard: 'skip',
  maybeboard: 'skip',
  considering: 'skip',
  companion: 'skip',
  tokens: 'skip',
  attractions: 'skip',
  stickers: 'skip',
};

// "1 Sol Ring", "1x Sol Ring (CMM) 703 *F* #Ramp"
const CARD_LINE = /^(\d+)x?\s+(.+?)(?:\s+\(([A-Za-z0-9]+)\)(?:\s+([^\s*#]+))?)?(?:\s+\*[A-Za-z]+\*)*(?:\s+#.*)?$/;

// Scryfall's collection endpoint only finds two-part cards by their front name.
function frontName(name) {
  return name.split(/\s+\/\/?\s+/)[0].trim();
}

// Ignores accents, curly quotes and capitals, so typed names match easily.
function simplify(text) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .toLowerCase();
}

// For the search box: also ignores punctuation, so "gaeas" finds "Gaea's Cradle".
function searchWords(text) {
  return simplify(text).replace(/'/g, '').split(/[^a-z0-9]+/).filter(Boolean);
}

// Every typed word must appear somewhere in the card's name or an alternate name.
function matchesSearch(card, query) {
  const words = searchWords(query);
  return [card.name, ...(card.altNames || [])].some((name) => {
    const target = searchWords(name).join(' ');
    return words.every((word) => target.includes(word));
  });
}

function nameKey(name) {
  return simplify(frontName(name));
}

function parseDecklist(text) {
  const deck = { commander: [], main: [], skipped: 0, unreadable: [] };
  let section = 'main';

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      // A blank line ends the commander section, even with no "Deck" heading.
      if (section === 'commander' && deck.commander.length) section = 'main';
      continue;
    }

    const heading = line
      .replace(/^\/\/\s*/, '')
      .replace(/\s*\(\d+\)$/, '')
      .replace(/:$/, '')
      .toLowerCase();
    if (Object.hasOwn(SECTIONS, heading)) {
      section = SECTIONS[heading];
      continue;
    }

    const match = line.match(CARD_LINE);
    if (!match) {
      if (section !== 'skip') deck.unreadable.push(line);
      continue;
    }

    const count = Number(match[1]);
    if (section === 'skip') {
      deck.skipped += count;
      continue;
    }
    deck[section].push({ count, name: match[2], set: match[3], number: match[4] });
  }
  return deck;
}

// The typed commander is taken out of the main list, or added if it isn't there.
function pullCommander(deck, name) {
  const index = deck.main.findIndex((entry) => nameKey(entry.name) === nameKey(name));
  if (index === -1) {
    deck.commander.push({ count: 1, name });
    return;
  }
  const entry = deck.main[index];
  deck.commander.push({ ...entry, count: 1 });
  entry.count -= 1;
  if (entry.count <= 0) deck.main.splice(index, 1);
}

async function fetchCollection(identifiers, onProgress) {
  const cards = [];
  for (let i = 0; i < identifiers.length; i += BATCH_SIZE) {
    const batch = identifiers.slice(i, i + BATCH_SIZE);
    onProgress(`Loading cards ${i + 1}-${i + batch.length} of ${identifiers.length}...`);
    const response = await fetch(COLLECTION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifiers: batch }),
    });
    if (!response.ok) {
      throw new Error(`Scryfall returned error ${response.status}. Wait a minute and try again.`);
    }
    cards.push(...(await response.json()).data);
    await new Promise((resolve) => setTimeout(resolve, BATCH_DELAY_MS));
  }
  return cards;
}

function printingKey(set, number) {
  return `${set}/${number}`.toLowerCase();
}

function toCard(scryfallCard) {
  const faces = scryfallCard.card_faces || [];
  const images = scryfallCard.image_uris || faces[0].image_uris;
  const alternates = [scryfallCard, ...faces].flatMap((part) => [part.flavor_name, part.printed_name]);
  // In the library, only a card's front counts. Split cards are the exception.
  const typeLine = scryfallCard.type_line ?? faces[0].type_line;
  const front = { ...faces[0], ...scryfallCard };
  return {
    typeLine: scryfallCard.layout === 'split' ? typeLine : typeLine.split(' // ')[0],
    // Each face's own type and text, for double-faced lands.
    faces: (faces.length ? faces : [scryfallCard]).map((face) => ({
      typeLine: face.type_line ?? '',
      text: face.oracle_text ?? '',
      manaCost: face.mana_cost ?? '',
      power: face.power ?? null,
      toughness: face.toughness ?? null,
      loyalty: face.loyalty ?? null,
    })),
    colorIdentity: scryfallCard.color_identity ?? [],
    colors: front.colors ?? [],
    manaValue: scryfallCard.cmc ?? faces[0].cmc,
    manaCost: front.mana_cost ?? '',
    power: front.power ?? null,
    toughness: front.toughness ?? null,
    name: scryfallCard.name,
    image: images.normal,
    frame: scryfallCard.frame, // the year of its design, for textbox.js
    // Only double-faced cards have an image per face. Split cards don't.
    backImage: scryfallCard.image_uris ? null : faces[1]?.image_uris?.normal ?? null,
    text: scryfallCard.oracle_text ?? faces.map((face) => face.oracle_text).join('\n'),
    altNames: [...new Set(alternates.filter((name) => name && name !== scryfallCard.name))],
    // Scryfall IDs of the tokens and emblems this card makes.
    tokens: (scryfallCard.all_parts || [])
      .filter((part) => part.id !== scryfallCard.id
        && (part.component === 'token' || /^Emblem\b/.test(part.type_line)))
      .map((part) => part.id),
  };
}

const NUMBER_WORDS = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};
const SEARCH_TEXT = /(?:search your library|each player[^.]*?search(?:es)? their library)[^.]*? for ([^.]*?\bcards?\b[^.,]*)/gi;

// "a Forest card and a Plains card" is 2. "up to X cards" is Infinity.
function countSearched(phrase) {
  return phrase
    .split(/\s+and(?:\/or)?\s+(?=(?:up to|an?|one|two|three)\b)/i)
    .reduce((sum, part) => {
      const word = part.match(/^(?:up to )?([a-z]+)\b/i)?.[1].toLowerCase();
      // "any card" is one, but "any number of cards" isn't.
      const isOne = word === 'any' && !/\bany number\b/i.test(part);
      return sum + (isOne ? 1 : NUMBER_WORDS[word] ?? Infinity);
    }, 0);
}

const COLOR_LETTERS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const BASIC_LAND_TYPES = ['plains', 'island', 'swamp', 'mountain', 'forest'];
const CARD_TYPES = [
  'creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'instant', 'sorcery',
  'battle', 'kindred', 'basic', 'legendary', 'snow',
];

function typesOf(card) {
  return card.typeLine.toLowerCase().split(/[\s\u2014/]+/);
}

// Turns one word, like "green" or "nonland", into a check. Returns null for
// words the app doesn't know. Subtypes such as "Forest" start with a capital.
function readWord(word) {
  const lower = word.toLowerCase();
  if (COLOR_LETTERS[lower]) return (card) => card.colors.includes(COLOR_LETTERS[lower]);
  if (lower === 'colorless') return (card) => card.colors.length === 0;
  if (lower === 'multicolored') return (card) => card.colors.length > 1;
  if (lower === 'permanent') {
    return (card) => !typesOf(card).some((type) => type === 'instant' || type === 'sorcery');
  }
  if (lower === 'historic') return (card) => typesOf(card).some((type) => ['artifact', 'legendary', 'saga'].includes(type));
  if (lower === 'outlaw') {
    return (card) => typesOf(card).some((type) => ['assassin', 'mercenary', 'pirate', 'rogue', 'warlock'].includes(type));
  }
  const negated = word.match(/^non-?(.+)$/i);
  if (negated) {
    const check = readWord(negated[1]);
    return check && ((card) => !check(card));
  }
  if (CARD_TYPES.includes(lower) || /^[A-Z]/.test(word)) return (card) => typesOf(card).includes(lower);
  return null;
}

// Reads the words before "card": "green creature", or "Island or Swamp".
function readKinds(words, unclear) {
  const kinds = words
    .split(/\s*,\s*(?:(?:and\/or|or|and)\s+)?|\s+(?:and\/or|or)\s+/)
    .map((kind) => kind.split(/\s+/).filter(Boolean))
    .filter((kind) => kind.length);
  if (!kinds.length) return null;

  const isColor = (word) => word.toLowerCase() in COLOR_LETTERS;
  const lastNouns = kinds.at(-1).filter((word) => !isColor(word));
  const checks = kinds.map((kind, i) => {
    // "blue or green creature" means "blue creature or green creature".
    if (kind.every(isColor)) kind = [...kind, ...lastNouns];
    // "basic Forest or Plains" means both are basic.
    if (i && kinds[0][0].toLowerCase() === 'basic' && BASIC_LAND_TYPES.includes(kind[0].toLowerCase())) {
      kind = ['basic', ...kind];
    }
    return kind.map((word) => {
      const check = readWord(word);
      if (!check) unclear.push(word);
      return check;
    }).filter(Boolean);
  });
  return (card) => checks.some((kind) => kind.every((check) => check(card)));
}

// Reads the words after "card": "with mana value 3 or less".
function readCondition(words, unclear) {
  let condition = words.replace(/\s*\band (?:put|reveal|exile)\b.*$/i, '').trim();
  if (!condition) return null;
  // Limits on all of them together are left to check, but each one has to fit too.
  const together = condition.match(/^with different names that each have (?=mana value)|^with total (?=mana value)/i);
  if (together) {
    unclear.push(condition);
    condition = condition.replace(together[0], 'with ');
  }
  if (/^with a mana ability$/i.test(condition)) return (card) => /: Add\b/.test(card.text);

  const number = condition.match(/^with (mana value|power|toughness) (\d+)(?: or (less|greater))?$/i);
  if (number) {
    const field = number[1].toLowerCase() === 'mana value' ? 'manaValue' : number[1].toLowerCase();
    const limit = Number(number[2]);
    return (card) => {
      if (card[field] === null) return false;
      const value = Number.parseFloat(card[field]) || 0; // "*" counts as 0 in the library
      if (number[3] === 'less') return value <= limit;
      if (number[3] === 'greater') return value >= limit;
      return value === limit;
    };
  }
  const cost = condition.match(/^with mana cost (.+)$/i);
  if (cost) return (card) => cost[1].split(' or ').includes(card.manaCost);
  const named = condition.match(/^named (.+)$/i);
  if (named) return (card) => nameKey(card.name) === nameKey(named[1]);
  if (/^with a basic land type$/i.test(condition)) {
    return (card) => typesOf(card).some((type) => BASIC_LAND_TYPES.includes(type));
  }
  unclear.push(condition);
  return null;
}

// Works out which cards a search can find. Conditions the app can't check, such
// as "with mana value X or less", are listed in unclear.
function readRequirements(phrases) {
  const unclear = [];
  const requirements = phrases
    .flatMap((phrase) => phrase.split(/\s+(?:and(?:\/or)?|or)\s+(?=(?:up to|an?|one|two|three)\b)/i))
    .map((part) => {
      const [, before, after] = part.match(/^(.*?)\bcards?\b(.*)$/i) || [null, '', ''];
      const kinds = before.replace(
        /^(?:up to )?(?:any number of|any|that many|x|an?|one|two|three|four|five|six|seven|eight|nine|ten)\s+/i, '');
      return [readKinds(kinds, unclear), readCondition(after, unclear)].filter(Boolean);
    });
  return {
    unclear,
    // False for "search your library for a card", which can find anything.
    isLimited: requirements.every((checks) => checks.length > 0),
    canFind: (card) => card.typeLine !== undefined
      && requirements.some((checks) => checks.every((check) => check(card))),
  };
}

// How many of the found cards the text puts straight onto the battlefield, and whether
// they're tapped. It's none when that depends on something, like "if it's a land card".
function readEntering(text) {
  const none = { entering: 0, entersTapped: false };
  const rules = text.replace(/\([^)]*\)/g, ''); // without reminders, like landcycling's
  const results = [...rules.matchAll(SEARCH_TEXT)].map((match) => {
    const [passage] = rules.slice(match.index + match[0].search(/library/i)).split(/\n|\bshuffle|\bsearch(?:es)? (?:your|their) library/i);
    const [, before, what, tapped, after] = passage
      .match(/([^.]*)\bputs? ([^.]*?) onto the battlefield( tapped)?([^.]*)/i) || [];
    if (!what || /\binto\b/i.test(what) || /\b(?:if|may|instead)\b/i.test(before) || /\bif\b|face down/i.test(after)) return none;
    const some = what.match(/^(one|two|three)\b/i)?.[1].toLowerCase(); // like Cultivate
    if (!some && /into your hand/i.test(passage)) return none;
    return { entering: NUMBER_WORDS[some] ?? Infinity, entersTapped: Boolean(tapped) };
  });
  const [first] = results;
  const isSame = results.every((result) => result.entering === first.entering
    && result.entersTapped === first.entersTapped);
  return isSame && first ? first : none;
}

// Reads a card's rules text. Returns null if it doesn't search your library.
function readSearchRule(text = '') {
  const phrases = [...text.matchAll(SEARCH_TEXT)].map((match) => match[1]);
  if (!phrases.length) return null;
  return {
    ...readRequirements(phrases),
    ...readEntering(text),
    count: Math.max(...phrases.map(countSearched)),
    shuffleAfter: /\bshuffle/i.test(text),
    putOnTop: /shuffle and put [^.]*on top/i.test(text),
    usesGraveyard: /\bsearch your library and\/or graveyard\b/i.test(text),
  };
}

// Some printings carry an alternate name, and Moxfield exports that one:
// "Dol Amroth (LTC) 369" is Minamo, School at Water's Edge.
function hasName(card, name) {
  return [card, ...(card.card_faces || [])]
    .flatMap((part) => [part.name, part.flavor_name])
    .some((candidate) => candidate && nameKey(candidate) === nameKey(name));
}

// Fills in entry.card:first by exact printing, then by name for the rest.
async function lookUpCards(entries, onProgress) {
  const printings = new Map();
  for (const { set, number } of entries) {
    if (set && number) {
      printings.set(printingKey(set, number), { set: set.toLowerCase(), collector_number: number });
    }
  }
  const byPrinting = new Map();
  for (const card of await fetchCollection([...printings.values()], onProgress)) {
    byPrinting.set(printingKey(card.set, card.collector_number), card);
  }
  for (const entry of entries) {
    const card = entry.set && entry.number && byPrinting.get(printingKey(entry.set, entry.number));
    // The name check stops a wrong set code from loading a different card.
    if (card && hasName(card, entry.name)) entry.card = toCard(card);
  }

  const names = new Map();
  for (const entry of entries) {
    if (!entry.card) names.set(nameKey(entry.name), { name: frontName(entry.name) });
  }
  const byName = new Map();
  for (const card of await fetchCollection([...names.values()], onProgress)) {
    byName.set(nameKey(card.name), card);
  }
  for (const entry of entries) {
    const card = byName.get(nameKey(entry.name));
    if (!entry.card && card) entry.card = toCard(card);
  }
}

function expand(entries) {
  return entries.flatMap(({ count, card }) => Array.from({ length: count }, () => card));
}

// Reads a pasted list, or throws an Error with a message to show.
function readDecklist(text) {
  const deck = parseDecklist(text);
  if (deck.unreadable.length) {
    throw new Error(`Can't read these lines: ${deck.unreadable.join(' | ')}`);
  }
  if (!deck.main.length) throw new Error('Paste a decklist first.');
  return deck;
}

// Returns { commanders, library, skipped }, or throws an Error with a message to show.
async function importDeck(text, typedCommander, typedPartner, onProgress) {
  const deck = readDecklist(text);
  if (!deck.commander.length) {
    // "Copy for Moxfield" puts the commander first without marking it. It is also
    // the only export with set codes, which is how we recognise it here.
    const first = deck.main[0];
    const commander = typedCommander || (first.set && first.number && first.name);
    if (!commander) {
      throw new Error("The list doesn't mark a commander. Type its name in the Commander box.");
    }
    pullCommander(deck, commander);
    if (typedPartner) pullCommander(deck, typedPartner);
  }

  return finishDeck(deck, onProgress);
}

// Finds every card in a list that has its commanders.
async function finishDeck(deck, onProgress) {
  const entries = [...deck.commander, ...deck.main];
  await lookUpCards(entries, onProgress);
  const missing = entries.filter((entry) => !entry.card).map((entry) => entry.name);
  if (missing.length) throw new Error(`Scryfall couldn't find: ${missing.join(' | ')}`);

  return {
    commanders: expand(deck.commander),
    library: expand(deck.main),
    skipped: deck.skipped,
  };
}

// ---------- Editing a saved deck ----------

// The library as a list to edit. The commanders have their own boxes.
function decklistText({ library }) {
  const counts = new Map();
  library.forEach(({ name }) => counts.set(name, (counts.get(name) ?? 0) + 1));
  return [...counts].map(([name, count]) => `${count} ${name}`).join('\n');
}

// Cards without a set code keep the printings the deck already has, one line for each copy.
// Any more copies are like the last one.
function keepPrintings(entries, { commanders, library }) {
  const copies = new Map();
  for (const card of [...commanders, ...library]) {
    const key = nameKey(card.name);
    copies.set(key, [...(copies.get(key) ?? []), card]);
  }
  return entries.flatMap((entry) => {
    const known = !entry.set && copies.get(nameKey(entry.name));
    if (!known) return [entry];
    return Array.from({ length: entry.count }, () => ({
      ...entry, count: 1, card: known.length > 1 ? known.shift() : known[0],
    }));
  });
}

// Chooses the commanders of an edited list. The boxes start with the old ones, so if they
// weren't changed, a new list that says who its commanders are is right instead.
function chooseCommanders(deck, old, typed) {
  const before = old.commanders.map((card) => nameKey(card.name));
  const isChanged = typed.map(nameKey).join('|') !== before.join('|');
  if (deck.commander.length) {
    if (!isChanged) return;
    deck.main.unshift(...deck.commander.splice(0));
  }
  const inList = (name) => deck.main.some((entry) => nameKey(entry.name) === nameKey(name));
  // "Copy for Moxfield" is the only one with set codes, and has the commander first.
  const isFullCopy = deck.main.every((entry) => entry.set && entry.number);
  let names = isFullCopy && !isChanged ? typed.filter(inList) : typed;
  if (!names.length && isFullCopy) names = [deck.main[0].name];
  if (!names.length) throw new Error('Type a name in the Commander box.');
  names.forEach((name) => pullCommander(deck, name));
}

// Like importDeck, for a deck that's already saved.
async function editDeck(old, text, typedCommander, typedPartner, onProgress) {
  const deck = readDecklist(text);
  chooseCommanders(deck, old, [typedCommander, typedPartner].filter(Boolean));
  deck.commander = keepPrintings(deck.commander, old);
  deck.main = keepPrintings(deck.main, old);
  return finishDeck(deck, onProgress);
}

// The card on the line the cursor is in, as { count, name, set, number }, or undefined.
function entryAtCursor({ value, selectionStart }) {
  const start = value.lastIndexOf('\n', selectionStart - 1) + 1;
  return parseDecklist(value.slice(start).split('\n')[0]).main[0];
}

// What an edit changed, like "Added Sol Ring. Removed 2 Island."
function describeChanges(old, deck) {
  const counts = new Map();
  const count = ({ commanders, library }, by) => [...commanders, ...library]
    .forEach(({ name }) => counts.set(name, (counts.get(name) ?? 0) + by));
  count(deck, 1);
  count(old, -1);
  const list = (sign) => [...counts].filter(([, amount]) => amount * sign > 0)
    .map(([name, amount]) => (Math.abs(amount) > 1 ? `${Math.abs(amount)} ${name}` : name)).join(', ');
  const [added, removed] = [list(1), list(-1)];
  return [added && `Added ${added}.`, removed && `Removed ${removed}.`].filter(Boolean).join(' ');
}

// ---------- Saving ----------

// Reads something saved in the browser, or returns null.
function readSaved(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

// Returns false if the browser can't save it, such as when it's out of space.
function store(key, value) {
  return storeText(key, JSON.stringify(value));
}

function storeText(key, text) {
  try {
    localStorage.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

// The name a deck gets if none is typed.
function defaultDeckName(deck) {
  return deck.commanders.map((card) => card.name).join(' and ');
}

function saveDeck({ name, commanders, library }) {
  return store(DECK_PREFIX + name, { commanders, library });
}

function loadSavedDeck(name) {
  const deck = readSaved(DECK_PREFIX + name);
  return Array.isArray(deck?.commanders) && Array.isArray(deck?.library) ? { ...deck, name } : null;
}

function savedDeckNames() {
  try {
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(DECK_PREFIX))
      .map((key) => key.slice(DECK_PREFIX.length))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

// Decks saved by an older version lack some card details. This looks the same
// printings up again, using the Scryfall ID in each image address.
async function updateSavedDeck(deck) {
  const isOld = (card) => card.tokens === undefined || card.faces?.[0]?.manaCost === undefined
    || card.faces.some((face) => /\bPlaneswalker\b/.test(face.typeLine) && face.loyalty === undefined)
    || (card.frame === undefined && /\bexchange [^.]*\btext box/i.test(card.text)); // like Deadpool, see textbox.js
  if (![...deck.commanders, ...deck.library].some(isOld)) return deck;

  const idOf = (card) => card.image.match(/([0-9a-f-]{36})\.jpg/)?.[1];
  const ids = new Set([...deck.commanders, ...deck.library].map(idOf).filter(Boolean));
  const found = new Map();
  for (const card of await fetchCollection([...ids].map((id) => ({ id })), () => {})) {
    found.set(card.id, toCard(card));
  }
  const update = (card) => found.get(idOf(card)) || card;
  const updated = {
    name: deck.name,
    commanders: deck.commanders.map(update),
    library: deck.library.map(update),
  };
  saveDeck(updated);
  return updated;
}

// Whole number from 0 to max - 1, with every value equally likely.
function randomInt(max) {
  const limit = Math.floor(2 ** 32 / max) * max;
  const buffer = new Uint32Array(1);
  do {
    crypto.getRandomValues(buffer);
  } while (buffer[0] >= limit);
  return buffer[0] % max;
}

// Fisher-Yates shuffle. Returns a new array.
function shuffle(cards) {
  const result = [...cards];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
