// When there isn't enough mana for a cost, this asks the player to tap cards for it, then
// pays by itself once there's enough. Uses functions from app.js, abilities.js and enter.js.

const OWED_CHECK_MS = 150;

// Costs waiting for mana. The last is asked about first, as a card tapped to pay for
// one, like a Signet, can have a cost too.
const owed = [];
let isCheckingOwed = false;
let shownOwed = ''; // what the box shows, so its buttons aren't replaced while being clicked

const owedBox = document.createElement('div');
owedBox.id = 'owed';
owedBox.hidden = true;

// Paying life for Phyrexian mana is never done without asking.
function isPayable(payments) {
  return payments.length > 0 && !payments[0].P;
}

// findNow returns every way to pay with the mana there is now. onEnough gets those, and
// onSkip carries on without paying. notCast is for a card that wasn't cast after all.
function waitForMana(card, name, cost, findNow, onEnough, onSkip, notCast) {
  owed.push({
    card, name, cost, findNow, onEnough, onSkip, notCast, place: placeOf(card), untaps: cancelUntaps,
  });
  showOwed();
  checkOwed();
}

function placeOf(card) {
  return `${card.zone} ${card.pile || ''}`;
}

// False once the card has left, or been untapped when tapping it was part of the cost.
function isStillOwed({ card, place, untaps }) {
  return cards.includes(card) && placeOf(card) === place && !(untaps && !card.tapped)
    && (card.zone !== 'hand' || Boolean(handWindow));
}

async function checkOwed() {
  if (isCheckingOwed) return;
  isCheckingOwed = true;
  try {
    while (owed.length) {
      await new Promise((resolve) => setTimeout(resolve, OWED_CHECK_MS));
      for (const entry of owed.filter((other) => !isStillOwed(other))) removeOwed(entry);
      const entry = owed.at(-1);
      // Waits for questions about the cards being tapped.
      if (entry && !isBusy()) {
        const payments = entry.findNow();
        if (isPayable(payments)) {
          removeOwed(entry);
          entry.onEnough(payments);
        }
      }
      showOwed();
    }
  } finally {
    isCheckingOwed = false;
  }
}

function removeOwed(entry) {
  const index = owed.indexOf(entry);
  if (index !== -1) owed.splice(index, 1);
  cancelUntaps = entry.untaps; // tapping other cards may have changed it
  showOwed();
}

function showOwed() {
  const entry = owed.at(-1);
  owedBox.hidden = !entry;
  if (!entry) {
    shownOwed = '';
    return;
  }
  const { card, name, cost, findNow, onEnough, onSkip, notCast, untaps } = entry;
  const canPayLife = findNow().length > 0;
  const shown = `${owed.length} ${name} ${cost} ${canPayLife}`;
  if (shown === shownOwed) return;
  shownOwed = shown;

  const question = document.createElement('span');
  showWithSymbols(question, `${name} costs ${cost}. Tap cards for mana to pay for it.`);
  const buttons = [
    ...(canPayLife ? [createButton('Pay with life', () => {
      const payments = findNow();
      removeOwed(entry);
      if (payments.length) onEnough(payments);
    })] : []),
    createButton('Skip paying', () => {
      removeOwed(entry);
      onSkip();
    }),
    ...(notCast ? [createButton('Not cast', () => {
      removeOwed(entry);
      notCast();
    })] : []),
    createButton('Cancel', () => {
      removeOwed(entry);
      if (!untaps) return;
      card.tapped = false;
      render(card);
    }),
  ];
  owedBox.replaceChildren(question, ...buttons);
  // Hand cards are private, so theirs shows in the hand window.
  (card.zone === 'hand' && handWindow ? handWindow.document.body : playmat).append(owedBox);
}
