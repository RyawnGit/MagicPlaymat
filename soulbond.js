// Soulbond: pairs two creatures when either enters, and gives both the ability that
// comes with it, like Deadeye Navigator's. The playmat asks, and shows who is paired.
// Uses functions from app.js, attach.js, mana.js and tokens.js.

const SOULBOND = /^(?:[^(."\n]*, )?soulbond\b/im;
// 'As long as this creature is paired with another creature, each of those creatures
// has "{1}{U}: ..."', or "both creatures have flying". The parts are an ability in
// quotes, or anything else both get.
const PAIR_BONUS = /\bis paired with another creature, (?:each of those|both) creatures (?:(?:has|have) "([^"]+)"|((?:has|have|gets?) [^."]+))/gi;
const BLINKS_ITSELF = /^exile this \w+, then return it to the battlefield under (?:your|its owner's) control/i;

let pairing = null; // while asking: { card, partners }

const pairingBox = document.createElement('div');
pairingBox.id = 'pairing';
pairingBox.hidden = true;
document.getElementById('playmat').append(pairingBox);

function hasSoulbond(card) {
  return SOULBOND.test(currentFace(card)?.text);
}

function isUnpairedCreature(card) {
  return isOnBattlefield(card) && !card.pairedWith && Boolean(currentFace(card))
    && /\bCreature\b/.test(withLandTypes(card, effectSources()).typeLine);
}

// Every creature this one could be paired with. One of the two needs soulbond.
function partnersFor(card) {
  if (!isUnpairedCreature(card)) return [];
  return cards.filter((other) => other !== card && isUnpairedCreature(other)
    && (hasSoulbond(card) || hasSoulbond(other)));
}

// ---------- What a pair gives ----------

function pairBonuses(card) {
  if (!card.pairedWith) return [];
  return [card, card.pairedWith]
    .flatMap((source) => [...(currentFace(source)?.text || '').matchAll(PAIR_BONUS)]);
}

// The abilities a card has from being paired, without repeats.
function pairedAbilities(card) {
  return [...new Set(pairBonuses(card).map(([, ability]) => ability).filter(Boolean))];
}

// Shows who the card is paired with, and anything simple it gets, like "+2/+2".
function showPair(card) {
  const el = card.elements.playmat;
  if (!el) return;
  el.querySelector('.pair')?.remove();
  if (!card.pairedWith) return;
  const label = document.createElement('div');
  label.className = 'pair';
  const simple = pairBonuses(card).map(([, , bonus]) => bonus?.replace(/^(?:has|have|gets?) /i, '')).filter(Boolean);
  label.textContent = [`Paired: ${card.pairedWith.name.split(',')[0]}`, ...new Set(simple)].join('\n');
  el.append(label);
}

// ---------- Pairing ----------

function pairCards(card, partner) {
  stopPairing();
  card.pairedWith = partner;
  partner.pairedWith = card;
  showPair(card);
  showPair(partner);
  announce(`Soulbond: ${card.name} is paired with ${partner.name}`, 4000);
}

// Runs when a card leaves play, or changes sides.
function unpair(card) {
  if (pairing?.card === card) stopPairing();
  else if (pairing?.partners.includes(card)) {
    askToPair(pairing.card, pairing.partners.filter((other) => other !== card));
  }
  const partner = card.pairedWith;
  if (!partner) return;
  card.pairedWith = null;
  partner.pairedWith = null;
  showPair(card);
  showPair(partner);
}

// Highlights the possible partners and waits for one to be clicked.
function askToPair(card, partners) {
  stopPairing();
  if (!partners.length) return;
  pairing = { card, partners };
  partners.forEach((partner) => partner.elements.playmat.classList.add('can-pair'));
  const question = document.createElement('span');
  question.textContent = `Soulbond: click a highlighted creature to pair with ${card.name}`;
  pairingBox.replaceChildren(question, createButton("Don't pair", stopPairing));
  pairingBox.hidden = false;
}

function stopPairing() {
  pairing?.partners.forEach((partner) => partner.elements.playmat?.classList.remove('can-pair'));
  pairing = null;
  pairingBox.hidden = true;
}

// Runs when cards enter the battlefield together. Soulbond works when either creature
// enters, so this also asks when a creature joins one that has it. Other enter abilities
// start here too (see enter.js), unless the card is being cast, as they wait for payment.
// castFrom is where they were cast from, if they were, for "if you cast it".
function cardsEntered(entered, isBeingCast = false, castFrom = null) {
  if (mulligan) return;
  entered.forEach((card) => { card.notEntered = false; });
  if (!isBeingCast) {
    entered.forEach((card) => {
      card.castFrom = castFrom;
      card.castX = null;
      card.paidLife = 0;
      if (!castFrom) card.extraCosts = {};
      useEnterAbilities(card);
    });
    triggerOnEnter(entered); // cards already in play, see triggers.js
  }
  const newCreatures = entered.filter((card) => partnersFor(card).length);
  if (!newCreatures.length) return;
  const card = newCreatures.find(hasSoulbond) ?? newCreatures[0];
  if (hasSoulbond(card) || newCreatures.length === 1) {
    askToPair(card, partnersFor(card));
    return;
  }
  // Several creatures at once, like tokens, so choose which one gets the pair.
  const bonded = partnersFor(card)[0];
  askToPair(bonded, newCreatures);
}

// For the T menu, to change your mind.
function pairButtons(card) {
  if (card.pairedWith) {
    return [createButton(`Unpair from ${card.pairedWith.name}`, () => {
      closeTokenMenu();
      announce(`${card.name} and ${card.pairedWith.name} are no longer paired`);
      unpair(card);
    })];
  }
  if (!partnersFor(card).length) return [];
  return [createButton('Pair with soulbond', () => {
    closeTokenMenu();
    askToPair(card, partnersFor(card));
  })];
}

// ---------- Leaving and coming back ----------

// Deadeye Navigator's ability. The card comes back as if it was new, so it's untapped,
// with nothing on it, and can be paired again. It stays in the same place.
function blinkCard(card, { isTapped = false, hasCounter = false, isFlipped = false } = {}) {
  if (!isOnBattlefield(card)) return;
  cardLeaving(card, 'exile'); // see events.js
  unpair(card);
  forgetExiled(card);
  forgetGiven(card); // see given.js
  if (card.token) { // tokens can't come back
    leavePlay(card);
    return;
  }
  closePrompt(card);
  closeCounterMenu(card);
  detach(card);
  detachAll(card);
  clearCounters(card);
  if (card.original) {
    setIdentity(card, card.original);
    card.original = null;
  }
  Object.assign(card, { tapped: isTapped, flipped: isFlipped && Boolean(card.data.backImage) });
  if (hasCounter) putCounters(card, '+1/+1', 1);
  settle(card);
  render(card);
  animateTurn(card, () => showSide(card, 'playmat'));
  cardsEntered([card]);
}

// "Exile another target creature you control, then return it to the battlefield under its
// owner's control", like Emiel the Blessed. Read like the effects in enter.js. ask has the
// card chosen, and use exiles and returns it.
const BLINKS_TARGET = /\bexile ((?:[\w-]+ ){0,4}?)target ([^.]+?), then return (?:it|them|that card|those cards) to the battlefield( tapped)?( under [^.]*?\bcontrol)?( with an? \+1\/\+1 counter on it)?/i;

function readBlink(text, card) {
  const match = text.match(BLINKS_TARGET);
  if (!match) return null;
  const [part, before, subject, tapped, control = '', counter] = match;
  const kinds = trimSubject(subject.replace(/,? and\/or |, (?:or )?/gi, ' or '));
  const blink = (other) => {
    if (!isOnBattlefield(other)) return;
    // A card you borrowed goes back to the player who owns it.
    if (other.borrowed && /\bowners?\b/i.test(control)) {
      leavePlay(other);
      return;
    }
    blinkCard(other, { isTapped: Boolean(tapped), hasCounter: Boolean(counter) });
    announce(`${other.name} ${other.token ? "exiled. A token can't return" : 'exiled and returned'}`);
  };
  const ask = (run) => {
    if (useChosenTargets(card, subject, run)) return; // see targets.js
    const targets = cardsInPlay(kinds, card, /\b(?:another|other)\b/i.test(before))
      .filter((other) => !(other.borrowed && /\byou own\b/i.test(subject)) && other !== spellBeingUsed(card));
    pickCards(card, targets, readTargetCount(before), 'to exile and return', run);
  };
  return { start: match.index, part, ask, use: blink, run: () => ask(blink) };
}

// An instant or sorcery is still on the playmat while it's used, but can't be chosen.
function spellBeingUsed(card) {
  const face = currentFace(card);
  return face && isInstantOrSorcery(face) ? card : null;
}
