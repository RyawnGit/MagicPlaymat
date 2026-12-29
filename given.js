// Abilities that instants and sorceries give a creature until end of turn, like Retraction
// Helix's. The creature has them like its own, see linesOf in mana.js. They're shown over its
// text box, with a faded picture of the spell behind it, as the spell itself goes to the
// graveyard. Uses functions from app.js, attach.js, counters.js, effects.js and symbols.js.
//
// Each is one of the turnEffects in counters.js, as { source, line, to, name, image, lines,
// shown }. to is the creature, and lines are the abilities. line is only for other effects.

const GIVABLE = /^(?:flying|(?:first|double) strike|deathtouch|haste|hexproof(?: from .+)?|indestructible|lifelink|menace|reach|trample|vigilance|shroud|fear|intimidate|undying|persist|infect|wither|skulk|shadow|horsemanship|flanking|prowess|ward .+|protection from .+|\w+walk)$/i;

// What a sentence gives, as { isTarget, lines, shown }, or null. isTarget is false if it's to
// "it" or "that creature", so to the target before it.
function readGiven(face, { sentence, line }) {
  if (!/\buntil end of turn\b/i.test(sentence) || /^if\b/i.test(sentence)) return null;
  const match = sentence.match(/^(.+?)(?: each)? (?:gets?|gains?|becomes?)\b/i);
  const rest = sentence.match(/\bgains?\b(.*)$/i)?.[1]; // empty when it's all in quotes
  if (!match || rest === undefined) return null;
  const isTarget = /\btarget\b/i.test(match[1]);
  if (!isTarget && !/(?:^|, |\b(?:and|then) )(?:it|they|(?:that|those|the) \w+)$/i.test(match[1])) return null;

  // Sentences have no quotes, so those come from the whole line.
  const whole = face.text.split('\n').map((other) => other.replace(/\([^)]*\)/g, ''))
    .find((other) => other.replace(/"[^"]*"/g, '').trim() === line) ?? '';
  const quotes = [...whole.matchAll(/\bgains? [^".]*"([^"]+)"(?:[^".]*\band "([^"]+)")?/gi)]
    .flatMap(([, first, second]) => [first, second]).filter(Boolean);
  const hasChoice = /\byour choice of\b|\bor\b/i.test(rest);
  const keywords = hasChoice ? [] : rest.replace(/ until end of turn\b.*$|,? and\s*$/gi, '').split(/,\s*(?:and )?| and /i)
    .map((word) => word.trim().replace(/^gains? /i, '').replace(/\.$/, '')).filter((word) => GIVABLE.test(word));
  const lines = [...keywords.map(capitalize), ...quotes];
  if (!lines.length) return null;
  const size = sentence.match(/\bgets? ([+\u2212-]\d+\/[+\u2212-]\d+)/i)?.[1];
  const short = [size, ...keywords].filter(Boolean).join(', ');
  return { isTarget, lines, shown: [short && capitalize(short), ...quotes].filter(Boolean).join('\n') };
}

function giveAbilities(spell, to, { lines, shown }) {
  turnEffects = [...turnEffects, { source: spell, line: '', isCancelled: false, to, name: spell.name, image: shownImage(spell), lines, shown }];
  announce(`${to.name} gains ${shorten(lines.join(', '), 90)} until end of turn`, 5000);
  showGiven(to);
}

function givenTo(card) {
  return turnEffects.filter(({ to }) => to === card);
}

// Runs when a card leaves play. If it comes back, it's a new one.
function forgetGiven(card) {
  if (givenTo(card).length) turnEffects = turnEffects.filter(({ to }) => to !== card);
  showGiven(card);
}

// ---------- Showing them ----------

function showGiven(card) {
  const el = card.elements.playmat;
  if (!el) return;
  el.querySelector('.given-text')?.remove();
  el.querySelector('.given-spells')?.remove();
  const given = isOnBattlefield(card) ? givenTo(card) : [];
  if (!given.length) return;

  const words = given.map(({ shown }) => shown).join('\n');
  const box = document.createElement('div');
  box.className = 'given-text';
  box.classList.toggle('long', words.length > 130);
  showWithSymbols(box, words);
  el.querySelector('.badge').before(box); // under the size, and it turns with the card

  // Past any Auras, with only the part that shows, so it doesn't cover them.
  const spells = document.createElement('div');
  spells.className = 'given-spells';
  const auras = attachedCards(card).length;
  spells.append(...given.map(({ name, image }, i) => {
    const offset = attachedY(card.y, auras + i) - card.y;
    const picture = document.createElement('img');
    picture.src = image;
    picture.alt = name;
    picture.draggable = false;
    picture.style.top = `${offset}px`;
    const hidden = CARD_HEIGHT - ATTACH_STEP;
    if (auras + i > 0) picture.style.clipPath = offset < 0 ? `inset(0 0 ${hidden}px 0)` : `inset(${hidden}px 0 0 0)`;
    return picture;
  }));
  el.append(spells);
}