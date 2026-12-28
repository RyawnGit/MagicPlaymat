// The "Straighten board" button: lines up the cards in play in rows. Every
// card is placed as if it's untapped, and stays tapped if it was. Loads after app.js.

// The rows' heights are fixed: moving the zones doesn't move them.
const BOARD_ROWS = { creatures: 80, others: 293, lands: 506 };
const BOARD_STEP = CARD_WIDTH + 8; // between cards when there's plenty of room
// With too many creatures and other cards to share the middle row.
const CROWDED_ROWS = { creatures: 190, others: 330 };
const CLEAR_STEP = 108; // most of every card shows. Creatures closer than this start a new row
const READABLE_STEP = CARD_WIDTH / 2; // at least half of every card shows
const GROUP_GAP = 2 * TAPPED_MARGIN + 10; // lands and artifacts don't touch, even tapped
const ZONE_GAP = TAPPED_MARGIN + 8; // so tapped cards don't cover a zone
const HIGHEST_ATTACHED = 50; // attached cards' names stay below the mana tracker

// The widest part of a row with no zone in it.
function freeSpace(y) {
  const zones = Object.keys(spots).map((name) => zoneArea(name))
    .filter((area) => area.top < y + CARD_HEIGHT && area.bottom > y)
    .sort((a, b) => a.left - b.left);
  let best = { left: 0, width: 0 };
  let left = TAPPED_MARGIN;
  for (const zone of [...zones, { left: PLAYMAT_WIDTH - TAPPED_MARGIN + ZONE_GAP, right: 0 }]) {
    const width = zone.left - ZONE_GAP - left;
    if (width > best.width) best = { left, width };
    left = Math.max(left, zone.right + ZONE_GAP);
  }
  return best;
}

// The space left in a row after its groups' first cards and the gaps between them.
function spareWidth({ width, groups }) {
  return width - groups.length * CARD_WIDTH - Math.max(0, groups.length - 1) * GROUP_GAP;
}

// How many cards after the first in each group the row has.
function overlappingCount({ groups }) {
  return groups.reduce((sum, group) => sum + group.length - 1, 0);
}

// How many cards a new group could have with every card still readable.
function roomInRow(row) {
  const spare = spareWidth({ ...row, groups: [...row.groups, []] })
    - overlappingCount(row) * READABLE_STEP;
  return spare < 0 ? 0 : Math.floor(spare / READABLE_STEP) + 1;
}

// Adds as many cards as fit to each row in turn. Returns those that don't fit.
function fillRows(group, rows) {
  let rest = group;
  for (const row of rows) {
    const count = Math.min(rest.length, roomInRow(row));
    if (count) row.groups.push(rest.slice(0, count));
    rest = rest.slice(count);
  }
  return rest;
}

// Which row a card belongs in. Lands that are also creatures stay with the lands.
function boardGroup(card) {
  const typeLine = printedTypeLine(card);
  if (/\bLand\b/.test(typeLine)) return 'lands';
  if (/\bCreature\b/.test(typeLine)) return 'creatures';
  const tapsForMana = /\bArtifact\b/.test(typeLine) && readTappedCard(card).options.length > 0;
  return tapsForMana ? 'manaArtifacts' : 'others';
}

function countAttached(card) {
  return attachedCards(card).reduce((sum, other) => sum + 1 + countAttached(other), 0);
}

function createRow(y, groups = []) {
  return { y, ...freeSpace(y), groups };
}

// Whether every card in the row can be almost fully seen.
function isClear(row) {
  return spareWidth(row) >= overlappingCount(row) * CLEAR_STEP;
}

// Decides which cards go in which row, from the top down.
function arrangeRows({ lands, creatures, manaArtifacts, others }) {
  const top = createRow(BOARD_ROWS.creatures);
  const middle = createRow(BOARD_ROWS.others);
  const bottom = createRow(BOARD_ROWS.lands);
  const extraLands = fillRows(lands, [bottom]);
  const extraArtifacts = fillRows(manaArtifacts, [bottom]);
  const rest = [...extraLands, ...extraArtifacts, ...others];

  // Too many creatures start a second row. A very full board splits them evenly.
  const clearCount = Math.max(1, Math.floor(spareWidth({ ...top, groups: [[]] }) / CLEAR_STEP) + 1);
  const firstCount = Math.max(clearCount, Math.ceil(creatures.length / 2));
  const secondCreatures = creatures.slice(firstCount);
  if (creatures.length) top.groups.push(creatures.slice(0, firstCount));

  if (!secondCreatures.length) {
    squeezeIn(fillRows(rest, [middle, top, bottom]), middle);
    return [top, middle, bottom];
  }

  // The second row of creatures is on the left, and everything else is on the right.
  middle.groups.push(secondCreatures);
  if (!rest.length) return [top, middle, bottom];
  const shared = { ...middle, groups: [secondCreatures, rest], lastOnRight: true };
  if (isClear(shared)) return [top, shared, bottom];

  // Without room for both, they get a row each, slightly overlapping.
  const second = createRow(CROWDED_ROWS.creatures, [secondCreatures]);
  const lower = createRow(CROWDED_ROWS.others);
  squeezeIn(fillRows(rest, [lower, bottom]), lower);
  return [top, second, lower, bottom];
}

// Only a very full board needs this. It overlaps the row's cards more tightly.
function squeezeIn(extra, row) {
  if (!extra.length) return;
  if (row.groups.length) row.groups.at(-1).push(...extra);
  else row.groups.push(extra);
}

// Gives the row's cards their positions, and returns them from left to right.
function placeRow(row) {
  const step = clamp(spareWidth(row) / Math.max(1, overlappingCount(row)), 0, BOARD_STEP);
  let x = row.left;
  row.groups.forEach((group, i) => {
    if (row.lastOnRight && i === row.groups.length - 1) {
      x = row.left + row.width - CARD_WIDTH - (group.length - 1) * step;
    }
    for (const card of group) {
      card.x = x;
      card.y = Math.max(row.y, HIGHEST_ATTACHED + countAttached(card) * ATTACH_STEP);
      x += step;
    }
    x += CARD_WIDTH - step + GROUP_GAP;
  });
  return row.groups.flat();
}

function straightenBoard() {
  if (!gameStarted || mulligan) return;
  // Attached cards follow the card they're on. The rest keep their order, row by row.
  const rowHeight = BOARD_ROWS.others - BOARD_ROWS.creatures;
  const rowOf = (card) => Math.round((card.y - BOARD_ROWS.creatures) / rowHeight);
  const inPlay = cards
    .filter((card) => isOnBattlefield(card) && !card.attachedTo)
    .sort((a, b) => rowOf(a) - rowOf(b) || a.x - b.x);
  if (!inPlay.length) {
    announce('No cards in play to straighten');
    return;
  }

  const groups = { lands: [], creatures: [], manaArtifacts: [], others: [] };
  for (const card of inPlay) groups[currentFace(card) ? boardGroup(card) : 'others'].push(card);

  for (const row of arrangeRows(groups)) {
    const placed = placeRow(row);
    // Untapped cards overlap the one to their left, so the start of every name shows.
    // A tapped card's name is on its right, so those go the other way, in front.
    // Each row is in front of the one above, so no names are covered if rows overlap.
    placed.forEach(raise);
    [...placed].reverse().forEach((card) => { card.tappedZ = ++topZ; });
    placed.forEach((card) => {
      render(card);
      arrangeAttached(card);
    });
  }
  // A hand put face down, or a tutored card, stays in front of the rows.
  cards.filter((card) => card.zone === 'playmat' && card.faceDown && !card.inLibrary)
    .sort((a, b) => a.z - b.z)
    .forEach(raise);
  announce('Board straightened');
}
