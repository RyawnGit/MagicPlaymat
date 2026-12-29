// King T'Challa cares about each player's second card each turn, so he has a die in each corner
// for how many that player has drawn. The corners go clockwise from the top left, in the order of
// the seats. Click an opponent's to count a card. Yours counts by itself, and they're all cleared
// when the turn passes.
// Uses functions from app.js, events.js, stack.js and triggers.js.

const COUNTS_DRAWS = /^whenever a player draws their second card each turn\b/im;
// Opponents' second cards, also in a list like Trouble in Pairs'.
const SECOND_DRAW = /^whenever (?:a player|an opponent) (?:.*, )?(?:or )?draws their second card each turn\b/i;

let playerDraws = {}; // player -> 1 or 2, for the opponents who have drawn this turn

// His trigger always waits on the stack. The card it draws can be your second, which triggers him
// again, and that would be easy to miss if both happened at once.
function countsDraws(card) {
  return COUNTS_DRAWS.test(currentFace(card)?.text ?? '');
}

function drawsOf(player) {
  return Math.min(2, player ? playerDraws[player] ?? 0 : drawnThisTurn); // see events.js
}

// After 2 it goes back to none, in case of a wrong click.
function countDraw(player) {
  if (!player) {
    announce('Your own cards are counted by themselves');
    return;
  }
  const count = (drawsOf(player) + 1) % 3;
  playerDraws = { ...playerDraws, [player]: count };
  cards.forEach(showDraws);
  if (count !== 2) return;
  cancelUntaps = false;
  for (const trigger of findTriggers(EVENT_TRIGGER)) {
    if (SECOND_DRAW.test(trigger.line)) startTrigger(trigger, trigger.match[2].replace(MORE_CAUSES, ''), trigger.watcher, true);
  }
  placeTriggers(null, true); // onto the stack, like with G
}

function showDraws(card) {
  const el = card.elements.playmat;
  if (!el) return;
  el.querySelector('.draws')?.remove();
  if (!isOnBattlefield(card) || !countsDraws(card)) return;
  const corners = document.createElement('div');
  corners.className = 'draws';
  corners.append(...seatOrder().map((player) => {
    const count = drawsOf(player);
    const die = createButton(count ? String(count) : '', () => countDraw(player));
    die.title = player ? `${players[player]}: click for each card drawn` : 'Your cards this turn';
    die.style.setProperty('--player', PLAYER_COLORS[player]);
    die.classList.toggle('filled', count > 0);
    die.classList.toggle('out', outPlayers.includes(player));
    for (const type of ['pointerdown', 'dblclick']) { // don't drag or tap the card
      die.addEventListener(type, (e) => e.stopPropagation());
    }
    return die;
  }));
  el.append(corners);
}
