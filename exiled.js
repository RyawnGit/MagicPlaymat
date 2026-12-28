// Cards that exile others and share their abilities, like Agatha's Soul Cauldron, or use
// their colours, like Chrome Mox. A card
// it exiled goes to the exile pile with exiledWith set to it, and the playmat lists them
// on it. Uses functions from app.js, abilities.js, enter.js, mana.js, tokens.js and untap.js.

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

// The activated abilities in a card's text. Its own name becomes "this creature", as
// that's what it means on the creature that gets the ability.
function activatedLines(data) {
  const name = data.name.split(' // ')[0];
  const pattern = [name, name.split(',')[0]]
    .map((words) => words.replace(/[^\p{L}\p{N}\s]/gu, '.')).join('|');
  return (data.faces?.[0].text ?? '').replace(/\([^)]*\)/g, '')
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
  raise(card);
  dropCard(card, { zone: 'playmat', ...pileSpot(card, 'exile') });
  endDrag(card);
  finishExile(source, card);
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
// "{T}: Add one mana of any of the exiled card's colors."
const IMPRINTS_CARD = /^you may exile an? (.*?)card from your hand\b/i;
const EXILED_COLORS = /\bof the exiled card's colors?\b/i;

let imprinting = null; // while its question is open: { source, kind }

// Which cards can be imprinted, like "nonartifact nonland ", or null if it doesn't imprint
// for colours. Both words must fit, so the comma is left out.
function readImprint(source, text) {
  const match = text.match(IMPRINTS_CARD);
  return match && linesOf(source).some((line) => EXILED_COLORS.test(line))
    ? match[1].replace(/,\s*/g, ' ') : null;
}

// The hand is private, so the playmat can't list it. The card is dragged to exile instead.
function askToImprint(source, kind) {
  showPrompt(source, `${source.name}: drag a ${kind}card from your hand to exile`, []);
  imprinting = { source, kind };
}

// Runs when a card goes from the hand to exile. It's only linked while the question is open.
function imprintCard(card) {
  if (!imprinting || imprinting.source !== promptCard) return;
  const { source, kind } = imprinting;
  if (!fitsExileKind(card.data, kind)) return;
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
