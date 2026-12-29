// Choosing the targets of instants and sorceries as they're cast, like Octopus Form's
// "target creature you control". Uses functions from app.js, attach.js, deck.js, effects.js,
// enter.js, given.js and untap.js.

// The parts are the words before "target", and what it can be.
const OWN_TARGET = /\b((?:[\w-]+ ){0,4}?)target ((?:(?!(?:target|that|with|for|to|equal|if|unless|gets?|gains?|has|have|from|on|and|then|spells?|abilit(?:y|ies)|players?|opponents?|you|their|is|are)\b)[\w'-]+,? )+)you (?:both )?control\b/gi;
// The same without "you control", for spells that give a creature an ability.
const ANY_TARGET = /\b((?:[\w-]+ ){0,4}?)target ((?!STOP)[\w'-]+(?:,? (?!STOP)[\w'-]+)*)( you (?:both )?control\b)?/;
const TARGET_ENDS = '(?:target|that|with|for|to|equal|if|unless|until|gets?|gains?|has|have|from|on|and|then|spells?|cards?|abilit(?:y|ies)|players?|opponents?|you|their|is|are|becomes?|each|can\'t|loses?|deals?|fights?|where|named|attached|an?|by|in|onto|into|instead|this|of|or until)\\b';
const GIVEN_TARGET = new RegExp(ANY_TARGET.source.replaceAll('STOP', TARGET_ENDS), 'gi');
const spellTargets = new WeakMap(); // spell being used -> its targets, as readOwnTargets lists them

function simplifyList(words) {
  return words.replace(/ and\/or /gi, ' or ').replace(/, (?:or )?/gi, ' or ').trim().toLowerCase();
}

// The sentences whose target gets an ability, like "Target creature gains flying", or "Untap
// target creature." before "It gains reach".
function sentencesWithGiven(face, entries) {
  const found = new Set();
  let last = null; // the last sentence with a target
  for (const entry of entries) {
    if (/\btarget\b/i.test(entry.sentence)) last = entry;
    const given = readGiven(face, entry); // see given.js
    if (given && last) found.add(given.isTarget ? entry : last);
  }
  return found;
}

// Finds targets in a sentence, as [before, subject, whether it says "you control"].
function matchTargets(sentence, isGiven) {
  const text = sentence.replace(/ and\/or /gi, ' or ');
  if (!isGiven) return [...text.matchAll(OWN_TARGET)].map(([, before, subject]) => [before, subject, true]);
  if (/\bgain control of\b/i.test(text)) return []; // another player's
  return [...text.matchAll(GIVEN_TARGET)]
    .filter((match) => !/^ (?:you don't|an? opponent|that player|defending)\b/i.test(text.slice(match.index + match[0].length)))
    .map(([, before, subject, isOwn]) => [before, subject, Boolean(isOwn)]);
}

// Each thing of yours that the spell can target, as { words, whole, amount, isOther, sentence,
// line, isMode, cards }. whole is the words with "you control", and cards is what was chosen.
function readOwnTargets(card, face) {
  const entries = spellSentences(card, face).filter(({ sentence, isCost }) => !isCost && !HAPPENS_LATER.test(sentence));
  const giving = sentencesWithGiven(face, entries);
  return entries
    .flatMap((entry) => matchTargets(entry.sentence, giving.has(entry)).map((found) => ({ ...entry, found })))
      .map(({ sentence, line, isMode, found: [before, subject, isOwn] }) => ({
        words: simplifyList(subject),
        whole: `${simplifyList(subject)}${isOwn ? ' you control' : ''}`,
        amount: /\bX\b/i.test(before) ? card.castX ?? Infinity : readTargetCount(before),
        isOther: /\b(?:another|other)\b/i.test(before),
        sentence,
        line,
        isMode,
        cards: [],
      }));
}

// Leaves out words the app doesn't know, like "attacking", so there can be too many to
// choose from but never too few.
function ownTargetCards(words, spell) {
  const known = words.split(/\s+/).filter((word) => isClearSubject(word)).join(' ').replace(/^(?:or )+|(?: or)+$/g, '');
  return cardsInPlay(known, spell, true).filter((card) => !card.notEntered && !spellBeingUsed(card)
    && !stack.some(({ spellCard }) => spellCard === card));
}

// Asks for each target in turn, then runs onChosen with them. Done leaves one out.
function chooseTargets(card, spell, onChosen) {
  const face = spell.data.faces[0];
  const targets = isInstantOrSorcery(face) ? readOwnTargets(card, face) : [];
  const isOneMode = /^choose one \u2014/im.test(face.text);
  const ask = (i) => {
    if (i === targets.length) {
      if (targets.some((target) => target.cards.length)) announce(`${spell.name} targets ${targetNames(targets)}`, 5000);
      onChosen(targets);
      return;
    }
    const { words, amount, isOther, sentence, line, isMode, cards: chosen } = targets[i];
    const earlier = targets.slice(0, i);
    const isOtherMode = isMode && isOneMode && earlier.some((other) => other.line !== line && other.cards.length);
    const taken = isOther ? earlier.flatMap((other) => other.cards) : [];
    const fits = isOtherMode ? [] : ownTargetCards(words, card).filter((other) => !taken.includes(other));
    const action = isMode ? `to target, for "${shorten(sentence.replace(/^(?:\u2022|\+) ?/, ''), 80)}"` : 'to target';
    pickCards(card, fits, amount, action, (other) => chosen.push(other), null, () => ask(i + 1));
  };
  ask(0);
}

function targetNames(targets) {
  return targets.flatMap((target) => target.cards.map(({ name }) => name)).join(', ');
}

// Whether everything the spell targets is gone, so it doesn't resolve. Not if it has targets
// that the app doesn't know.
function hasLostTargets(card, face, targets) {
  const chosen = targets.flatMap((target) => target.cards);
  const mentioned = spellSentences(card, face).flatMap(({ sentence }) => sentence.match(/\btarget\b/gi) ?? []).length;
  return chosen.length > 0 && !chosen.some(isOnBattlefield) && mentioned === targets.length;
}

// Does something to the cards already chosen for words like "creature you control". Returns
// false if they weren't chosen as the spell was cast, so they have to be now.
function useChosenTargets(card, words, run) {
  const found = spellTargets.get(card)?.find((target) => !target.isUsed && simplifyList(words).startsWith(target.whole));
  if (!found) return false;
  found.isUsed = true;
  found.cards.filter(isOnBattlefield).forEach(run);
  return true;
}

// ---------- "Untap it" ----------

const THOSE = '(?:it|them|that \\w+|(?:each of )?(?:them|those \\w+))\\b';
const UNTAPS_THOSE = new RegExp(`\\buntap ${THOSE}`, 'i');
const COUNTERS_ON_THOSE = new RegExp(`\\b(put (?:a number of|\\w+) (?:additional )?(?:(?:first|double) strike|\\S+) counters? on) ${THOSE}`, 'i');

// The target that "it" means after this sentence. It's null if the app can't tell, like after
// a target you don't control.
function targetMeant(sentence, targets, before) {
  const mentioned = sentence.match(/\btarget\b/gi)?.length;
  if (!mentioned) return before;
  const own = targets.filter((target) => target.sentence === sentence);
  return own.length === 1 && mentioned === 1 ? own[0] : null;
}

// What a sentence does to a target that's already been chosen, as { run }, in order.
function targetEffects(card, sentence, target) {
  if (!target?.cards.length) return [];
  const text = sentence.slice(sentence === target.sentence ? sentence.search(/\byou (?:both )?control\b/i) : 0);
  const each = (run) => () => target.cards.filter(isOnBattlefield).forEach(run);
  const untap = text.match(UNTAPS_THOSE);
  const counters = text.match(COUNTERS_ON_THOSE);
  const actions = [];
  if (untap) actions.push({ match: untap, run: each((other) => { if (other.tapped) untapCard(other); }) });
  if (counters) {
    const words = text.replace(COUNTERS_ON_THOSE, '$1 it');
    actions.push({ match: counters, run: each((other) => readCounters(words, card, card.name, other)?.run()) });
  }
  return actions.sort((a, b) => a.match.index - b.match.index).map(({ match, run }) => ({
    run: /\b(?:if|may|unless)\b/i.test(text.slice(0, match.index))
      ? () => showPrompt(card, `${card.name}: ${shorten(text, 160)}`, [{ label: 'Do it', run }]) : run,
  }));
}