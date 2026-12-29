// Attaches Auras and Equipment to other cards. An attached one sits behind its card with its
// name showing, and moves with it. Uses functions from app.js, mana.js and triggers.js.

const ATTACH_STEP = 30; // how much of each attached card shows

let attaching = null; // the Aura or Equipment waiting for a card to be clicked

function isOnBattlefield(card) {
  return card.zone === 'playmat' && !card.pile && !card.inLibrary && !card.faceDown && !card.given;
}

function attachedCards(host) {
  return cards.filter((card) => card.attachedTo === host);
}

// The Attach button shows on Auras and Equipment in play that aren't attached to anything.
function updateAttachButton(card) {
  const button = card.elements.playmat?.querySelector('.attach');
  if (!button) return;
  const canAttach = /\b(?:Aura|Equipment)\b/.test(currentFace(card)?.typeLine);
  button.hidden = !canAttach || !isOnBattlefield(card) || Boolean(card.attachedTo);
  button.textContent = card === attaching ? 'Cancel' : 'Attach';
}

function setAttaching(aura) {
  const previous = attaching;
  attaching = aura;
  if (previous) updateAttachButton(previous);
  if (aura) updateAttachButton(aura);
}

// Uses the selected card, or waits for one to be clicked.
function clickAttach(aura) {
  if (aura === attaching) {
    setAttaching(null);
  } else if (selected && selected !== aura && isOnBattlefield(selected)) {
    attach(aura, selected);
  } else {
    setAttaching(aura);
    announce(`Click a card to attach ${aura.name} to`);
  }
}

function attach(aura, host) {
  // Two cards can't be attached to each other, even through a third.
  for (let card = host; card; card = card.attachedTo) {
    if (card === aura) return;
  }
  if (!isOnBattlefield(aura) || !isOnBattlefield(host)) return;
  setAttaching(null);
  aura.attachedTo = host;
  selectCard(null);
  raise(host);
  arrangeAttached(host);
  announce(`${aura.name} attached to ${host.name}`);
}

// An Aura dropped on something it can enchant is attached to it. The closest one counts.
// Equipment works too, once it's in play.
function attachWhereDropped(aura, wasInPlay) {
  const face = currentFace(aura);
  const kind = (/\bAura\b/.test(face?.typeLine) && face.text.match(/^enchant ([^(\n]+)/im)?.[1].trim())
    || (wasInPlay && /\bEquipment\b/.test(face?.typeLine) && 'creature you control');
  if (!kind) return;
  const distance = (card) => Math.hypot(card.x - aura.x, card.y - aura.y);
  const [host] = cards.filter((card) => card !== aura && isOnBattlefield(card)
    && Math.abs(card.x - aura.x) < CARD_WIDTH / 2 && Math.abs(card.y - aura.y) < CARD_HEIGHT / 2
    && fitsSubject(card, kind, aura))
    .sort((a, b) => distance(a) - distance(b));
  if (host) attach(aura, host);
}

// Takes a card off whatever it's attached to.
function detach(card) {
  const host = card.attachedTo;
  if (!host) return;
  card.attachedTo = null;
  arrangeAttached(host); // closes the gap
}

// Leaves everything attached to this card where it is, no longer attached.
function detachAll(host) {
  for (const card of attachedCards(host)) {
    card.attachedTo = null;
    updateAttachButton(card);
  }
}

// Brings a card to the front, with its attached cards just behind it.
function raise(card) {
  attachedCards(card).reverse().forEach(raise);
  card.z = ++topZ;
  card.tappedZ = null;
  for (const el of Object.values(card.elements)) {
    if (el) el.style.zIndex = card.z;
  }
}

// Above the card, or below it when there's no room at the top of the playmat.
function attachedY(hostY, index) {
  const offset = (index + 1) * ATTACH_STEP;
  return hostY >= offset ? hostY - offset : hostY + offset;
}

function arrangeAttached(host) {
  attachedCards(host).forEach((card, i) => {
    card.x = host.x;
    card.y = attachedY(host.y, i);
    settle(card);
    render(card);
    arrangeAttached(card);
  });
}

// While a card is dragged, shows its attached cards following it.
function followDrag(host, x, y) {
  attachedCards(host).forEach((card, i) => {
    const cardY = attachedY(y, i);
    place(card.elements.playmat, x, cardY, true);
    followDrag(card, x, cardY);
  });
}
