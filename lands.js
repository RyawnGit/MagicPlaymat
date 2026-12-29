// How many lands can still be played this turn, shown on each land in the hand. Uses functions
// from app.js, deck.js, enter.js, mana.js and turns.js.

let landsPlayed = 0; // this turn
let extraLands = 0; // from spells and abilities like Explore's, until the turn ends

const EXTRA_LANDS = /\bplay (?:up to )?(\w+) additional lands?\b/i;
// "You may play an additional land on each of your turns", also after "3+ |" with Station, or
// "As long as you control another Elf,".
const EXTRA_EACH_TURN = /^(?:(\d+)\+ \| )?(?:as long as you control (an?|another) ([^,]+), )?(?:you|each player) may play [^.]*\badditional lands? (?:on|during) each of (?:your|their) turns/i;

function extraLandCount(text, card) {
  const word = text.match(EXTRA_LANDS)[1].toLowerCase();
  return word === 'x' ? card.castX ?? 0 : NUMBER_WORDS[word] ?? 1;
}

// How many more a card in play allows each turn.
function extraLandsFrom(card) {
  return linesOf(card).reduce((total, line) => {
    const match = line.match(EXTRA_EACH_TURN);
    if (!match) return total;
    const [, charge, one, subject] = match;
    if (charge && counterCount(card, 'charge') < Number(charge)) return total;
    if (subject && !cardsInPlay(subject, card, /another/i.test(one)).length) return total;
    return total + extraLandCount(line, card);
  }, 0);
}

function landsLeft() {
  if (turnOwner) return 0; // another player's turn
  const inPlay = cards.filter((card) => isOnBattlefield(card) && !card.notEntered && !card.given && currentFace(card));
  const allowed = inPlay.reduce((total, card) => total + extraLandsFrom(card), 1 + extraLands);
  return Math.max(0, allowed - landsPlayed);
}

function resetLands() {
  landsPlayed = 0;
  extraLands = 0;
}

// "You may play an additional land this turn."
function readExtraLands(text, card) {
  const match = text.match(/\byou may play [^.]*\badditional lands? this turn\b/i);
  if (!match) return null;
  return {
    start: match.index,
    part: match[0],
    run: () => {
      const amount = extraLandCount(match[0], card);
      extraLands += amount;
      announce(`${card.name}: ${amount} more ${amount === 1 ? 'land' : 'lands'} can be played this turn`);
      showLandsLeft();
    },
  };
}

// Before turn 1, turns aren't being used.
function showLandsLeft() {
  const left = landsLeft();
  for (const card of cards) {
    const el = card.elements.hand;
    if (!el) continue;
    const isShown = turn > 0 && card.zone === 'hand' && /\bLand\b/.test(currentFace(card)?.typeLine);
    let tag = el.querySelector('.lands-left');
    if (!isShown) {
      tag?.remove();
      continue;
    }
    if (!tag) {
      tag = el.ownerDocument.createElement('div');
      tag.className = 'lands-left';
      el.append(tag);
    }
    tag.classList.toggle('none', !left);
    tag.textContent = `${left} ${left === 1 ? 'land' : 'lands'} for turn remaining`;
  }
}