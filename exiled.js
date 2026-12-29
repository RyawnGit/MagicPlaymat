// Cards that exile others and share their abilities, like Agatha's Soul Cauldron, or use
// their colours, like Chrome Mox, or cast copies of them, like Isochron Scepter. A card it exiled goes to the exile pile with exiledWith set
// to it, and the playmat lists them on it. Also cards with the abilities of others in play,
// like Marvin. Uses functions from app.js, abilities.js, cast.js, enter.js, mana.js, tokens.js and untap.js.

// "Creatures you control with +1/+1 counters on them have all activated abilities of all
// creature cards exiled with Agatha's Soul Cauldron." The parts are who, and which cards.
const SHARED_ABILITIES = /^(.+?) (?:have|has) all activated abilities of (?:all|each) (.*?)cards? exiled with\b/i;
const EXILES_CARD = /\bexile target (.*?)cards? from a graveyard\b/i;

function exiledCards(source) {
  return cards.filter((card) => card.exiledWith === source);
}

// Whether every word before "card", like "creature", fits. No words means any card.
function fitsExileKind(data, kind) {
  return !kind.trim() || readRequirements([`a ${kind}card`]).canFind(data);
}

// ---------- Sharing abilities ----------

// The activated abilities in a card's text, which is its front's unless another is given.
// Its own name becomes "this creature", as that's what it means on the creature that gets
// the ability.
function activatedLines(data, text = data.faces?.[0].text ?? '', isBack = false) {
  const names = data.name.split(' // ');
  const name = (isBack && names[1]) || names[0];
  const pattern = [name, name.split(',')[0]]
    .map((words) => words.replace(/[^\p{L}\p{N}\s]/gu, '.')).join('|');
  return text.replace(/^\((\{T\}[^)]*)\)$/gm, '$1') // a basic land's ability is only in brackets
    .replace(/\([^)]*\)/g, '')
    .replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, 'gu'), 'this creature')
    .split('\n').map((line) => line.trim())
    .filter((line) => TAP_ABILITY.test(line) || readUntappedAbilities(line, { name }).length);
}

// The abilities a card gets from exiled cards, without repeats.
function exiledAbilities(card, sources) {
  return [...new Set(sources.filter((source) => !source.foreign).flatMap((source) => {
    const exiled = exiledCards(source);
    if (!exiled.length) return [];
    return linesOf(source).map((line) => line.match(SHARED_ABILITIES))
      .filter((match) => match && isIncluded(card, match[1], source))
      .flatMap(([, , kind]) => exiled.filter(({ data }) => fitsExileKind(data, kind)))
      .flatMap(({ data }) => activatedLines(data));
  }))];
}

// "Marvin has all activated abilities of creatures you control that don't have the same name
// as this creature." The parts are who has them, whose they are, and whether names matter.
const BORROWS_ABILITIES = /^(?:[^".]* \u2014 )?(?:as long as [^,]+ is on the battlefield, )?([^".]+?) has all activated abilities of (?:all |each )?([^".]+?)( that don't have the same name as this \w+)?\.(?:\s|$)/i;

// The cards whose abilities this one has, as { card, lines }. Only the player's own cards
// count, as the app can't see the others.
function findLenders(card, board) {
  const inPlay = board.inPlay.filter((other) => !other.notEntered); // not ones only being shown
  return linesOf(card).flatMap((line) => {
    const [, subject, phrase, isByName] = line.match(BORROWS_ABILITIES) || [];
    if (!subject || !(/^it$/i.test(subject) || isAboutItself(subject, card.name))) return [];
    const whose = phrase.replace(/ in all graveyards$/i, ' in your graveyard');
    const hasPlace = /(?:you control|on the battlefield|in your graveyard)$/i.test(whose);
    const group = findGroup(hasPlace ? whose : `${whose} you control`, true, card, { ...board, inPlay });
    return (group?.found ?? [])
      .filter((other) => other !== card && !(isByName && other.name === card.name))
      .map((other) => ({
        card: other,
        // In play, it also has any abilities other cards give it.
        lines: other.pile ? activatedLines(other.data) : activatedLines(other.data,
          `${withLandTypes(other, board.sources).text}\n${grantedAbilities(other, board.sources)}`, other.flipped),
      }));
  });
}

// Those abilities, one per line, without repeats or any it already has.
function borrowedAbilities(card, board, ownText) {
  const own = ownText.split('\n');
  const lines = findLenders(card, board).flatMap((lender) => lender.lines);
  return [...new Set(lines)].filter((line) => !own.includes(line)).join('\n');
}

// Lists what a card has exiled, on the playmat.
function showExiled(source) {
  const el = source.elements.playmat;
  if (!el) return;
  el.querySelector('.exiled-with')?.remove();
  const names = exiledCards(source).map((card) => card.name.split(/,| \/\/ /)[0]);
  if (!names.length) return;
  const label = document.createElement('div');
  label.className = 'exiled-with';
  label.textContent = ['Exiled:', ...names].join('\n');
  el.append(label);
}

// ---------- Exiling ----------

// The ability that exiles a card to share it, as { text, kind }, or null.
function readExileAbility(source) {
  const lines = currentFace(source) ? linesOf(source) : [];
  if (!lines.some((line) => SHARED_ABILITIES.test(line))) return null;
  const text = lines.find((line) => EXILES_CARD.test(line));
  return text ? { text, kind: text.match(EXILES_CARD)[1] } : null;
}

function isExileAbility(source, text) {
  return EXILES_CARD.test(text) && Boolean(readExileAbility(source));
}

// Your graveyard is listed. Other players' cards are found with the T menu's search.
function askWhatToExile(source) {
  const { kind } = readExileAbility(source);
  const found = cards.filter((card) => card.pile === 'graveyard' && fitsExileKind(card.data, kind))
    .sort((a, b) => a.name.localeCompare(b.name));
  showPrompt(source, `${source.name}: exile which card?`, [
    ...found.map((card) => ({ label: card.name, run: () => exileOwn(source, card) })),
    { label: "Another player's card", run: () => findTheirCard(source) },
  ]);
}

function exileOwn(source, card) {
  moveToExile(card); // see copies.js
  finishExile(source, card);
}

// For abilities that exile a card, like Deathrite Shaman's. kind is which card, like "land ", or
// undefined without one. Asks whose, then passes on what does it, for once it's all paid, and
// the card if it's yours.
function askWhoseToExile(source, kind, onChosen) {
  if (kind === undefined) {
    onChosen(() => {});
    return;
  }
  const what = kind.trim() || 'card';
  const oneOf = `${/^[aeiou]/i.test(what) ? 'an' : 'a'} ${what}`;
  const own = new Map(graveyardCards().filter((card) => card !== source && fitsExileKind(card.data, kind))
    .sort((a, b) => b.name.localeCompare(a.name)).map((card) => [card.name, card])); // one of each name
  const exileYours = (card) => onChosen(() => {
    moveToExile(card);
    announce(`${source.name} exiled ${card.name} from your graveyard`);
  }, card);
  const exileTheirCard = () => onChosen(() => announce(`${source.name} exiled ${oneOf} from an opponent's graveyard`));
  if (!own.size) { // it can only be an opponent's
    exileTheirCard();
    return;
  }
  const yours = [...own.values()].reverse();
  const askWhich = () => showPrompt(source, `${source.name}: exile which ${what}?`,
    yours.map((card) => ({ label: card.name, run: () => exileYours(card) })));
  showPrompt(source, `${source.name}: exile ${oneOf} from whose graveyard?`, [
    yours.length === 1 ? { label: `Yours (${yours[0].name})`, run: () => exileYours(yours[0]) } : { label: 'Yours', run: askWhich },
    { label: "An opponent's", run: exileTheirCard },
  ]);
}

function exileTheirs(source, data) {
  closeTokenMenu();
  const { x, y } = spots.exile;
  const card = createCard({ ...data, commandRaise: undefined }, 'playmat', x, y, { pile: 'exile', borrowed: true });
  updateLabels();
  finishExile(source, card);
}

function finishExile(source, card) {
  card.exiledWith = source;
  showExiled(source);
  announce(`${source.name} exiled ${card.name}`);
  const { text } = readExileAbility(source);
  if (/\bwhen a creature card is exiled this way\b/i.test(text) && !/\bCreature\b/.test(card.data.typeLine)) return;
  const counters = readCounters(text, source, source.name);
  if (counters) whenFree(source, counters.run);
}

// For the T menu, after finding another player's card.
function exileButtons(source, data) {
  const ability = isOnBattlefield(source) && readExileAbility(source);
  if (!ability || !fitsExileKind(data, ability.kind)) return [];
  return [createButton(`Exile it with ${source.name}`, () => exileTheirs(source, data))];
}

// ---------- Imprint ----------

// Cards like Chrome Mox: "you may exile a nonartifact, nonland card from your hand", then
// "{T}: Add one mana of any of the exiled card's colors." Isochron Scepter exiles "an instant
// card with mana value 2 or less", and copies it instead.
const IMPRINTS_CARD = /^you may exile an? ([^.]*?card(?: with [^.]*?)?) from your hand\b/i;
const EXILED_COLORS = /\bof the exiled card's colors?\b/i;

const CASTS_COPY = /\b(?:you may )?copy the exiled card\. (?:if you do, )?you may cast the copy without paying its mana cost\b/i;

let imprinting = null; // while its question is open: { source, kind }

// Which cards can be imprinted, like "nonartifact nonland card", or null if the app doesn't use
// what it exiles. Both words must fit, so the comma is left out.
function readImprint(source, text) {
  const match = text.match(IMPRINTS_CARD);
  return match && linesOf(source).some((line) => EXILED_COLORS.test(line) || CASTS_COPY.test(line))
    ? match[1].replace(/,\s*/g, ' ') : null;
}

// The hand is private, so the playmat can't list it. The card is dragged to exile instead.
function askToImprint(source, kind) {
  showPrompt(source, `${source.name}: drag ${/^[aeiou]/i.test(kind) ? 'an' : 'a'} ${kind} from your hand to exile`, []);
  imprinting = { source, kind };
}

// Runs when a card goes from the hand to exile. It's only linked while the question is open.
function imprintCard(card) {
  if (!imprinting || imprinting.source !== promptCard) return;
  const { source, kind } = imprinting;
  if (kind !== 'card' && !readRequirements([`a ${kind}`]).canFind(card.data)) return;
  imprinting = null;
  closePrompt(source);
  card.exiledWith = source;
  showExiled(source);
  announce(`${source.name} exiled ${card.name}`);
}

// Whether mana like { G: 1 } is one of the colours of a card this one exiled.
function isExiledColor(source, mana) {
  return exiledCards(source).some(({ data }) =>
    Object.keys(mana).every((color) => data.colors?.includes(color)));
}

// "You may copy the exiled card. If you do, you may cast the copy without paying its mana
// cost." Read like the effects in enter.js. The copy is cast from exile, where the card stays.
function readCastCopy(text, card) {
  const match = text.match(CASTS_COPY);
  if (!match) return null;
  const run = () => {
    const found = exiledCards(card);
    if (!found.length) announce(`${card.name} hasn't exiled a card`);
    else if (found.length === 1) castCopy(card, found[0]);
    else {
      showPrompt(card, `${card.name}: copy which card?`,
        found.map((other) => ({ label: other.name, run: () => castCopy(card, other) })));
    }
  };
  return { start: match.index, part: match[0], isAsked: false, run };
}

function castCopy(source, card) {
  castCard(card, false, 'exile', { mana: '', keyword: source.name }); // see cast.js
}

// ---------- Leaving ----------

// Runs when a card leaves exile.
function leaveExile(card) {
  const source = card.exiledWith;
  if (!source) return;
  card.exiledWith = null;
  showExiled(source);
}

// Runs when a card leaves play. If it comes back, it's a new one, so the cards it exiled
// aren't linked to it.
function forgetExiled(source) {
  exiledCards(source).forEach((card) => { card.exiledWith = null; });
  showExiled(source);
}
