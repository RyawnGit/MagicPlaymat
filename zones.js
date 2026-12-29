// Playing cards from somewhere other than the hand: the graveyard, like with flashback or
// Underworld Breach, the top of the library, like with Bolas's Citadel, and exile, like cards
// Prosper exiles. Dragging one onto the playmat asks how it's being played.
// Uses functions from app.js, abilities.js, cast.js, copies.js, enter.js, events.js, extras.js
// and triggers.js.

const PLACES = { graveyard: 'your graveyard', library: 'the top of your library', exile: 'exile' };
// Keywords with a cost for using a card in the graveyard. exiles is for after it's used.
const GRAVEYARD_KEYWORDS = {
  flashback: { exiles: true },
  harmonize: { exiles: true, also: 'you may tap a creature to pay less, by its power' },
  escape: {},
  mayhem: { when: 'if you discarded it this turn' },
};
const PLAY_PERMISSION = /\byou may (play|cast) ([^.]+?) from (your graveyard|the top of your library)\b([^.]*)/i;

let turnPermissions = []; // lines from spells like Yawgmoth's Will, until the turn ends

// ---------- Which ways there are ----------

// Whether words like "lands and cast spells" or "a permanent spell with mana value 2 or
// less" are about this card.
function fitsPermission(card, verb, words, source) {
  const isLand = /\bLand\b/.test(currentFace(card).typeLine);
  const [first, second] = words.split(/ and cast /i);
  if (/^cards$/i.test(first)) return true;
  if (isLand) return verb.toLowerCase() === 'play' && /\blands?\b/i.test(first);
  const kinds = second ?? (verb.toLowerCase() === 'cast' ? first : '');
  return kinds !== '' && kinds.replace(/ of each permanent type\b/i, '').split(/ and /i)
    .some((kind) => fitsSubject(card, /\bspells\b/i.test(kind) ? `one or more ${kind}` : kind, source) === true);
}

// What the cards in play, and spells like Past in Flames, allow. Each way is like those in
// effects.js, with source for the card that allows it.
function permissionsFor(card, from) {
  const inPlay = cards.filter((source) => isOnBattlefield(source) && !source.notEntered && currentFace(source)
    && !isInstantOrSorcery(currentFace(source)));
  const lines = [...inPlay.flatMap((source) => linesOf(source).map((line) => ({ source, line }))), ...turnPermissions];
  return lines.flatMap(({ source, line }) => {
    const exiles = /\bexile (?:it|that card) instead\b/i.test(currentFace(source)?.text);
    const gains = line.match(/^(?:each|target) ([^.]+?) cards? in your graveyard (?:has|gains) (escape|flashback)\b/i);
    if (gains) {
      const kind = gains[1].replace(/ and /gi, ' or ');
      if (from !== 'graveyard' || fitsSubject(card, `a ${kind}`, source) !== true) return [];
      const also = line.match(/\bplus (exile [^.]+)/i)?.[1] ?? '';
      return [{ keyword: gains[2].toLowerCase(), source, also, exiles: /flashback/i.test(gains[2]) }];
    }
    const match = line.match(PLAY_PERMISSION);
    if (!match || match[3].toLowerCase() !== PLACES[from] || /^(?:when|whenever|at) /i.test(line)
      || !fitsPermission(card, match[1], match[2], source)) return [];
    const isLife = /\bpay life equal to its mana value rather than pay its mana cost\b/i.test(line); // Bolas's Citadel
    const more = match[4].match(/\bby (\w+)ing (.+?) in addition\b/i);
    return [{
      source,
      exiles,
      mana: isLife ? '' : undefined,
      also: (isLife && `pay ${card.data.manaValue} life`) || (more ? `${more[1].replace(/ific$/i, 'ifice')} ${more[2]}` : ''),
    }];
  });
}

// Every way to play this card from there.
function waysToPlay(card, from) {
  const face = currentFace(card);
  if (!face) return [];
  const text = face.text.replace(/\([^)]*\)/g, '');
  const ways = [];
  if (from === 'graveyard') {
    for (const [keyword, { exiles, also, when }] of Object.entries(GRAVEYARD_KEYWORDS)) {
      const cost = text.match(new RegExp(`^${keyword}(?: (?=\\{)|\\u2014)(.+)$`, 'im'))?.[1].replace(/\.?\s*$/, '');
      if (!cost) continue;
      const { mana, others } = splitCost(cost); // see extras.js
      ways.push({ keyword, label: `${capitalize(keyword)}: ${cost}${when ? ` (${when})` : ''}`, mana, exiles, also: [others, also].filter(Boolean).map(capitalize).join('. ') });
    }
    const discards = text.match(/^(jump-start|retrace)\s*$/im)?.[1].toLowerCase();
    if (discards) ways.push({ keyword: discards, exiles: discards === 'jump-start', also: `discard a ${discards === 'retrace' ? 'land ' : ''}card` });
  }
  const own = text.match(/\byou may cast this card from ([^.]+)/i)?.[1];
  if (own && new RegExp(`\\b${from}\\b`, 'i').test(own)) ways.push({ label: 'Cast it' });
  if (from === 'exile' && card.playable) ways.push({ source: card.playable.source, mana: card.playable.isFree ? '' : undefined });
  ways.push(...permissionsFor(card, from));
  return ways.map((way) => ({ also: '', ...way, label: way.label ?? labelWay(way) }));
}

function labelWay({ keyword, source, mana, also }) {
  const name = keyword ? capitalize(keyword) : 'Play it';
  const details = [source && shownName(source).split(',')[0], mana === '' && !also && 'free', also].filter(Boolean).join(', ');
  return details ? `${name} (${details})` : name;
}

// ---------- Playing it ----------

// Runs when a card is dragged onto the open playmat from one of these places. Returns false
// if it can only be put there.
function askHowToPlay(card, from) {
  const ways = waysToPlay(card, from);
  const revivals = from === 'graveyard' ? graveyardAbilities(card) : [];
  card.playable = null;
  if (!ways.length && !revivals.length) return false;
  const isLand = /\bLand\b/.test(currentFace(card).typeLine);
  card.notEntered = true; // until something is chosen
  cancelUntaps = false;
  showPrompt(card, `${card.name}, from ${PLACES[from]}:`, [
    ...ways.map((way) => ({ label: way.label, run: () => (isLand ? playLandFrom(card, from) : castFrom(card, from, way)) })),
    ...revivals,
    { label: isInstantOrSorcery(currentFace(card)) ? 'Just move it' : 'Put it onto the battlefield', run: () => cardsEntered([card]) },
  ]);
  return true;
}

function playLandFrom(card, from) {
  card.playedFrom = from;
  announce(`Played ${card.name} from ${PLACES[from]}`);
  triggerOnPlay(card); // see triggers.js
  cardsEntered([card]);
  card.playedFrom = null;
}

function castFrom(card, from, way) {
  if (castCard(card, false, from, way)) cardsEntered([card], true);
}

// Abilities used from the graveyard that need no cards chosen, as choices for a question.
function graveyardAbilities(card) {
  const text = currentFace(card).text.replace(/\([^)]*\)/g, '');
  return [...text.matchAll(/^(embalm|eternalize|unearth|encore) ((?:\{[^}]+\})+)/gim)].map(([label, word, cost]) => ({
    label,
    run: () => payCost(card, { text: '', manaCost: manaSymbols(cost) }, (pay) => {
      announce(`${card.name}: ${word.toLowerCase()}, paid ${pay()}`);
      useGraveyardAbility(card, word.toLowerCase());
    }),
  }));
}

function useGraveyardAbility(card, keyword) {
  if (keyword === 'unearth') {
    cardsEntered([card]);
    card.exiledNext = true;
    doLater('End step', card, `Exile ${card.name}`, () => { if (isStillInPlay(card)) moveToExile(card); });
    return;
  }
  moveToExile(card);
  if (keyword === 'encore') {
    whenFree(card, () => showPrompt(card, `${card.name}: how many opponents?`, [{
      label: 'Create copies',
      run: async (amount) => loseAtEnd(card, await createTokens(card, card.data, amount, { token: true }), 'sacrifice'),
    }], opponentCount));
    return;
  }
  const difference = keyword === 'eternalize' ? "it's a 4/4 black Zombie" : "it's a white Zombie in addition to its other types";
  createTokens(card, changeCopy(card.data, difference), 1, { token: true });
}

// Spells like Past in Flames, until the turn ends.
function startPermissions(card, face) {
  for (const { line } of spellLines(face.text)) {
    if (/\bin your graveyard gains flashback until end of turn\b|^until end of turn, you may play [^.]* from your graveyard\b/i.test(line)
      || EXILES_INSTEAD.test(line)) { // see effects.js
      turnPermissions.push({ source: card, line });
    }
  }
}

// ---------- Exiling cards to play ----------

// "Exile the top three cards of your library. You may play them this turn."
const EXILES_TOP = /\bexile the top (?:(\w+) )?cards? of your library\b/i;

function readImpulse(text, card) {
  const match = text.match(EXILES_TOP);
  if (!match) return null;
  const after = text.slice(match.index);
  const isStored = /\bplay cards exiled with\b/i.test(currentFace(card)?.text); // Evendo Brushrazer
  if (!/\byou may (?:play|cast)\b/i.test(after) && !isStored) return null;
  let until = 'always';
  if (/\byour next (?:turn|end step)\b/i.test(after)) until = 'next turn';
  else if (/\bthis turn\b|\buntil end of turn\b/i.test(after)) until = 'this turn';
  const isFree = /\bwithout paying (?:its|their) mana costs?\b/i.test(after);
  return {
    start: match.index,
    part: after,
    run: () => withAmount(card, 'exile how many cards?', readAmount(match[1] ?? 'one', '', card),
      (amount) => exileToPlay(card, amount, { until, isFree })),
  };
}

// The cards are in exile, but wait in the middle of the playmat so each can be seen.
function exileToPlay(source, amount, { until, isFree }) {
  const names = [];
  for (let i = 0; i < amount && topCard; i++) {
    const card = topCard;
    raise(card);
    dropCard(card, { zone: 'playmat', ...spots.exile });
    card.playable = { source, until, isFree, turn };
    Object.assign(card, { x: freeSpot(TUTOR_Y), y: TUTOR_Y });
    endDrag(card);
    showSide(card, 'playmat');
    names.push(card.name);
  }
  if (names.length) announce(`${source.name} exiled ${names.join(', ')}. Can be played${until === 'always' ? '' : ` until the end of ${until}`}`, 5000);
}

// Runs as any player's turn ends. Cards that can't be played any more go to the exile pile.
// yourNext is the number of your next turn.
function endPermissions(yourNext) {
  turnPermissions = [];
  for (const card of cards.filter(({ playable }) => playable)) {
    const { until, turn: since } = card.playable;
    if (until === 'always' || yourNext <= since + (until === 'next turn' ? 1 : 0)) continue;
    card.playable = null;
    if (card.pile !== 'exile') continue;
    Object.assign(card, pileSpot(card, 'exile'));
    render(card);
    showSide(card, 'playmat');
  }
}
