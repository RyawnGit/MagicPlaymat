// Mana that can only be spent on some things, like Food Chain's or Shang-Chi's. It
// stays under the card that made it, outside the main pool. Uses functions from
// app.js and mana.js.

const FLOATING_HEIGHT = 40; // matches the CSS

// Each is { card, restriction, mana, x, y }. x and y are where its card was last
// seen on the playmat, in case the card leaves before the mana is spent.
let floating = [];
const floatingElements = new Map(); // card -> the box under it

// ---------- What it can be spent on ----------

// Whether a restriction, like "Spend this mana only to activate abilities of
// creature sources", allows this card's ability. The app can't see a chosen type,
// so it leaves that part to the player.
function allowsAbility(restriction, source, card, ability) {
  if (/can't be spent/i.test(restriction)) return !/\bgeneric\b|\babilit/i.test(restriction);
  const match = restriction.match(/\bactivate (?:an? )?(equip )?abilit(?:y|ies)\b(?: of (.+))?/i);
  if (!match) return false;
  const [, equip, subject] = match;
  if (equip) return ability.keyword === 'equip';
  if (!subject) return true;
  return subject.split(/,\s*(?:or\s+)?|\s+(?:or|and)\s+/).some((phrase) => {
    const words = phrase
      .replace(/\bof the chosen type\b/i, '')
      .replace(/^an?\s+/i, '')
      .replace(/\b(?:source|permanent)s?\b/gi, '')
      .split(/\s+/).filter(Boolean).map(singular);
    return !words.length || fitsWords(card, words, source);
  });
}

function floatingFor(card, ability) {
  return floating.filter(({ restriction, card: source }) => (ability.spell
    ? allowsSpell(restriction, source, ability.spell)
    : allowsAbility(restriction, source, card, ability)));
}

function totalMana(entries) {
  return entries.reduce((total, { mana }) => combineMana(total, mana), {});
}

// Takes what it can from these. Returns what's left to pay from the main pool.
function spendFloating(entries, cost) {
  const left = { ...cost };
  for (const { mana } of entries) {
    for (const color of Object.keys(left)) {
      const amount = Math.min(left[color], mana[color] || 0);
      if (!amount) continue;
      mana[color] -= amount;
      noteLoopMana({ [color]: amount }, -1); // see loop.js
      left[color] -= amount;
    }
  }
  showFloating();
  return left;
}

// ---------- Adding and losing it ----------

function isSameFloating(a, b) {
  return a.card === b.card && a.restriction === b.restriction;
}

function floatMana(card, mana, restriction) {
  noteLoopMana(mana, 1); // see loop.js
  const added = { card, restriction, mana: {}, x: card.x, y: card.y };
  const entry = floating.find((other) => isSameFloating(other, added));
  if (entry) entry.mana = combineMana(entry.mana, mana);
  else floating.push({ ...added, mana: combineMana({}, mana) });
  showFloating();
}

function copyFloating() {
  return floating.map((entry) => ({ ...entry, mana: { ...entry.mana } }));
}

function setFloating(entries) {
  floating = entries;
  showFloating();
}

// What's left when a phase ends. keeps says whether a colour is kept, and newColor
// is what lost mana turns into, if anything.
function floatingAfterPhase(keeps, newColor) {
  return floating.map((entry) => {
    let mana = {};
    for (const [color, amount] of Object.entries(entry.mana)) {
      const becomes = keeps(color) ? color : newColor;
      if (becomes) mana = combineMana(mana, { [becomes]: amount });
    }
    return { ...entry, mana };
  });
}

// For going back a phase: what was there before, with anything added or spent
// since the phase ended still counted.
function restoreFloating(before, after) {
  const now = copyFloating();
  const all = [...now, ...before, ...after]
    .filter((entry, i, list) => list.findIndex((other) => isSameFloating(entry, other)) === i);
  const amountIn = (list, entry, color) =>
    list.find((other) => isSameFloating(entry, other))?.mana[color] || 0;
  setFloating(all.map((entry) => ({
    ...entry,
    mana: Object.fromEntries(MANA_COLORS.map((color) => [color, Math.max(0,
      amountIn(before, entry, color) + amountIn(now, entry, color) - amountIn(after, entry, color))])),
  })));
}

// ---------- Showing it ----------

// Keeps a card's mana under it. Runs whenever the card is drawn.
function placeFloating(card) {
  const box = floatingElements.get(card);
  if (!box) return;
  const entries = floating.filter((entry) => entry.card === card);
  if (card.zone === 'playmat' && !card.faceDown && cards.includes(card)) {
    const y = card.y - (card.tapped ? TAPPED_MARGIN : 0); // a tapped card's edge is higher
    entries.forEach((entry) => Object.assign(entry, { x: card.x, y }));
  }
  const [{ x, y }] = entries;
  const halfWidth = box.offsetWidth / 2;
  box.style.left = `${clamp(x + CARD_WIDTH / 2, halfWidth, PLAYMAT_WIDTH - halfWidth)}px`;
  box.style.top = `${clamp(y + CARD_HEIGHT, 0, PLAYMAT_HEIGHT - FLOATING_HEIGHT)}px`;
}

function showFloating() {
  floating = floating.filter(({ mana }) => Object.values(mana).some((amount) => amount > 0));
  floatingElements.forEach((box) => box.remove());
  floatingElements.clear();
  for (const entry of floating) {
    let box = floatingElements.get(entry.card);
    if (!box) {
      box = document.createElement('div');
      box.className = 'floating-mana';
      floatingElements.set(entry.card, box);
      playmat.append(box);
    }
    for (const color of MANA_COLORS.filter((name) => entry.mana[name] > 0)) {
      const count = createManaCount(document, color);
      count.textContent = entry.mana[color];
      count.title = `${entry.restriction}. Click to spend 1.`;
      count.addEventListener('click', () => {
        entry.mana[color] -= 1;
        showFloating();
      });
      box.append(count);
    }
  }
  [...floatingElements.keys()].forEach(placeFloating);
}
