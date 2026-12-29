// Abilities used from the hand, like Elvish Spirit Guide's, channel and cycling: click
// the card in the hand window, then press A. Any questions stay in that window, and
// the playmat only shows the card once it's used. Uses functions from app.js and
// abilities.js. Suspend, foretell and plot aren't activated abilities, so they're left out.

// Keywords whose rules are only in their reminder text. The parts are the keyword,
// then its cost: "Cycling {2}", or "Cycling\u2014Pay 2 life."
const HAND_KEYWORD = /(?:^|, )((?:\w+ )?\w*cycling|transmute|reinforce (?:\d+|X)|(?:commander )?ninjutsu)(?: ((?:\{[^}]+\})+)|\u2014([^.]+))/gi;
const HAND_COST = /\b(exile|discard|reveal) this card(?: from your hand)?(?! from)\b/i;
const PLAYS_ITSELF = /\bput this card (?:from your hand onto the battlefield|onto the battlefield from your hand)( tapped)?/i;

// What happened to the card, for the announcement.
const HAND_RESULTS = {
  exile: 'exiled from hand',
  discard: 'discarded',
  reveal: 'revealed from hand',
  play: 'put onto the battlefield',
};

// What a keyword does, in the words the rest of the app reads.
function handKeywordEffect(keyword) {
  if (/^cycling$/i.test(keyword)) return 'Draw a card.';
  if (/^transmute$/i.test(keyword)) return 'Search your library for a card with the same mana value as this card.';
  if (/ninjutsu$/i.test(keyword)) return 'Put this card onto the battlefield from your hand tapped and attacking.';
  const reinforce = keyword.match(/^reinforce (\S+)$/i);
  if (reinforce) return `Put ${reinforce[1]} +1/+1 counters on target creature.`;
  return `Search your library for a ${keyword.replace(/cycling$/i, '')} card.`; // like landcycling
}

// Each is an ability like those in abilities.js, with fromHand for what happens to
// the card: 'exile', 'discard', 'reveal' or 'play'.
function readHandAbilities(card) {
  // Only the front of a double-faced card counts in the hand.
  const text = (card.data.backImage && card.data.faces?.[0].text) || card.data.text || '';
  const createAbility = (cost, effect, keyword, fromHand) => {
    const { otherCosts, ...costs } = readCost(cost, card.name);
    const added = effect.match(/^add ([^.]*)/i);
    const restriction = readRestriction(effect);
    const options = (added ? readManaPhrase(added[1], commanderColors) : [])
      .map((option) => ({ ...option, restriction }));
    return {
      ...costs,
      otherCosts: otherCosts.split(', ').filter((part) => part && !HAND_COST.test(part)).join(', '),
      text: effect,
      keyword,
      fromHand,
      isMana: options.length > 0,
      options,
    };
  };

  return text.split('\n').flatMap((fullLine) => {
    const line = fullLine.replace(/\([^)]*\)/g, '').trim();
    const keywords = [...line.matchAll(HAND_KEYWORD)].map(([, keyword, mana, otherCost]) => {
      const isNinjutsu = /ninjutsu$/i.test(keyword);
      const cost = (mana || otherCost) + (isNinjutsu ? ', Return an unblocked attacker to hand' : '');
      return createAbility(cost, handKeywordEffect(keyword), keyword, isNinjutsu ? 'play' : 'discard');
    });
    if (keywords.length) return keywords;

    // "Channel \u2014 {1}{G}, Discard this card: Destroy target artifact."
    const match = line.match(/^(?:([^"{:]*?) \u2014 )?([^":]+): (.+)$/);
    if (!match) return [];
    const [, word, cost, effect] = match;
    const action = cost.match(HAND_COST)?.[1].toLowerCase() ?? (PLAYS_ITSELF.test(effect) ? 'play' : null);
    return action ? [createAbility(cost, effect, word, action)] : [];
  });
}

// Moves the card once its ability has been paid for, face up so everyone sees it.
function useFromHand(card, ability) {
  if (ability.fromHand === 'reveal') return; // stays in the hand, and is announced
  const isPlayed = ability.fromHand === 'play';
  const spot = isPlayed ? { x: freeSpot(TUTOR_Y), y: TUTOR_Y }
    : spots[ability.fromHand === 'exile' ? 'exile' : 'graveyard'];
  raise(card);
  dropCard(card, { zone: 'playmat', x: spot.x, y: spot.y });
  if (isPlayed && PLAYS_ITSELF.exec(ability.text)?.[1]) card.tapped = true;
  endDrag(card);
  if (isPlayed) cardsEntered([card]);
}

// For the A key. With more than one ability, asks which.
function activateFromHand(card) {
  const isHeld = isHoldingAbilities; // see abilities.js
  const choices = readHandAbilities(card).map((ability) => ({
    label: describeAbility(card, ability),
    run: () => activateAbility(card, { ...ability, isHeld }),
  }));
  cancelUntaps = false;
  // Doesn't name the card, as opponents can see this.
  if (!choices.length) announce('No abilities to use from the hand on that card');
  else if (choices.length === 1) choices[0].run();
  else showPrompt(card, `${card.name}: which ability?`, choices);
}
