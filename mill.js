// Milling your own library, for effects and costs. Opponents mill their own.
// Uses functions from app.js, deck.js and enter.js.

const MILLS = /\b(mills?) (?:(\w+|that many) )?cards?\b((?: for each| equal to|,? where X is) [^.;]+)?/i;
const OTHERS_MILL = /\b(?:opponents?|controller|owner|they|that player|defending player)(?: may)?(?: each)? $/i;
// "You may put a land card from among them into your hand", straight after milling. The parts
// are how many, which cards, and where to.
const TAKES_MILLED = /^[.,]? (?:then )?(?:you may )?put (an?|up to \w+|any number of|one|two|all) ([^.]*?)cards?((?: with| that)[^.]*?)? (?:from among (?:them|those cards|the milled cards|the cards milled this way)|milled this way) (into your hand|onto the battlefield)( tapped)?/i;

// Read like the effects in enter.js.
function readMill(text, card) {
  const match = text.match(MILLS);
  if (!match) return null;
  const [words, verb, amount = 'that many', rest = ''] = match;
  const before = text.slice(0, match.index);
  if (OTHERS_MILL.test(before) || /\b(?:would|instead of) $/i.test(before)) return null;
  // Who mills is part of what the app does, so it isn't left as a reminder.
  const anyone = before.match(/\b(?:any number of )?target players?(?: each)? $/i)?.[0] ?? '';
  if (/s$/i.test(verb) && !anyone && !/\beach player $/i.test(before)) return null;

  const take = text.slice(match.index + words.length).match(TAKES_MILLED);
  const run = () => withAmount(card, 'mill how many cards?', readAmount(amount, rest, card), (count) => {
    const milled = millCards(card, count);
    if (take) takeMilled(card, milled, take);
  });
  return {
    start: match.index - anyone.length,
    part: anyone + words + (take ? take[0] : ''),
    run: !anyone ? run : () => showPrompt(card, `${card.name}: who mills?`, [
      { label: 'I do', run },
      { label: 'Another player', run: () => {} },
    ]),
  };
}

// Returns the cards that were milled.
function millCards(source, amount) {
  const milled = [];
  while (milled.length < amount && topCard) {
    const card = topCard;
    raise(card);
    dropCard(card, { zone: 'playmat', ...spots.graveyard });
    endDrag(card);
    milled.push(card);
  }
  const names = milled.map(({ name }) => name).join(', ') || 'nothing';
  announce(`${source.name}: milled ${names}${milled.length < amount ? ', and the library is empty' : ''}`, 5000);
  return milled;
}

function takeMilled(card, milled, [, count, kind, condition = '', place, isTapped]) {
  const { canFind } = readRequirements([`a ${kind}card${condition}`]);
  const isHand = /hand/i.test(place);
  const ask = (left) => {
    const found = milled.filter((other) => other.pile === 'graveyard' && canFind(other.data));
    if (!left || !found.length) return;
    showPrompt(card, `${card.name}: put which card ${place}?`, [
      ...found.map((other) => ({
        label: other.name,
        run: () => {
          returnCard(other, isHand, Boolean(isTapped));
          ask(left - 1);
        },
      })),
      { label: 'None', run: () => {} },
    ]);
  };
  ask(/^all$/i.test(count) ? Infinity : readTargetCount(count));
}
