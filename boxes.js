// Keeps the pop-up boxes on the playmat from covering each other. Questions and notes line
// up under the stack while there is one, or go by their card.
// Uses elements from app.js, counters.js, loop.js, owed.js, soulbond.js, stack.js, tokens.js and untap.js.

const BOX_GAP = 6;
const homes = new WeakMap(); // box -> where it goes if nothing is in the way, as { left, top } or { left, bottom }

// These stay where they are, so the others move out of their way.
const cornerBoxes = ['mana-tracker', 'turn-display'].map((id) => document.getElementById(id));
const fixedBoxes = [stackBox, owedBox, pairingBox, pickingBox, tokenMenu, counterMenu, ...cornerBoxes];
const promptOnPlaymat = document.getElementById('prompt');
const announcementBox = document.getElementById('announcement');
homes.set(announcementBox, { left: 390, top: 60 });
homes.set(loopBox, { left: 330, top: 10 });

// Runs whenever a box opens, closes or changes size.
const boxWatcher = new ResizeObserver(() => arrangeBoxes());
[...fixedBoxes, promptOnPlaymat, announcementBox, stackText, loopBox].forEach((box) => boxWatcher.observe(box));

// Some boxes move to the hand window, where they aren't in the way.
function isShown(box) {
  return !box.hidden && box.closest('#playmat') !== null;
}

function rectOf(box) {
  return { left: box.offsetLeft, top: box.offsetTop, width: box.offsetWidth, height: box.offsetHeight };
}

function isOverlapping(a, b) {
  return a.left < b.left + b.width && b.left < a.left + a.width
    && a.top < b.top + b.height && b.top < a.top + a.height;
}

// The closest place to where the box wants to be that's clear of the taken ones. If there
// isn't one, it goes where it wants.
function findClearPlace({ left, top, width, height }, taken) {
  const inside = (x, y) => ({
    left: clamp(x, 0, Math.max(0, PLAYMAT_WIDTH - width)),
    top: clamp(y, 0, Math.max(0, PLAYMAT_HEIGHT - height)),
    width,
    height,
  });
  const wanted = inside(left, top);
  const xs = [left, ...taken.flatMap((box) => [box.left, box.left - width - BOX_GAP, box.left + box.width + BOX_GAP])];
  const ys = [top, ...taken.flatMap((box) => [box.top, box.top - height - BOX_GAP, box.top + box.height + BOX_GAP])];
  const distance = (spot) => Math.hypot(spot.left - wanted.left, spot.top - wanted.top);
  return xs.flatMap((x) => ys.map((y) => inside(x, y)))
    .filter((spot) => !taken.some((box) => isOverlapping(spot, box)))
    .sort((a, b) => distance(a) - distance(b))[0] ?? wanted;
}

// Questions choose first, so they don't move while being answered.
function arrangeBoxes() {
  const taken = fixedBoxes.filter(isShown).map(rectOf);
  const stackRect = isShown(stackBox) && rectOf(stackBox);
  const underStack = stackRect && { left: stackRect.left, top: stackRect.top + stackRect.height + BOX_GAP };
  const notes = [...reminders.values()].map(({ note }) => note);
  for (const box of [promptOnPlaymat, loopBox, ...notes, stackText, announcementBox]) {
    if (!isShown(box)) continue;
    const { width, height } = rectOf(box);
    const home = (![announcementBox, loopBox].includes(box) && underStack) || homes.get(box) || { left: 0, top: 0 };
    const spot = findClearPlace({ left: home.left, top: home.top ?? home.bottom - height, width, height }, taken);
    Object.assign(box.style, { left: `${spot.left}px`, top: `${spot.top}px`, bottom: 'auto' });
    taken.push(spot);
  }
}

// Where a menu opens: beside its card, on a side that's clear of the stack if there is one.
// It's as tall as the playmat allows, so only the sides matter.
function menuLeft(sides, width) {
  if (!isShown(stackBox)) return sides[0];
  const { left, width: stackWidth } = rectOf(stackBox);
  const isClear = (x) => x >= 0 && x + width <= PLAYMAT_WIDTH
    && (x + width <= left || x >= left + stackWidth);
  return [...sides, left - width - BOX_GAP, left + stackWidth + BOX_GAP].find(isClear) ?? sides[0];
}
