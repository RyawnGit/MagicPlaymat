// Abilities that untap cards, like Grim Monolith's or Formidable Speaker's, and choosing
// cards in play by clicking highlighted ones. Uses functions from app.js, attach.js,
// counters.js, deck.js and mana.js.

let picking = null; // while choosing cards: what pickCards was given

const pickingBox = document.createElement('div');
pickingBox.id = 'picking';
pickingBox.hidden = true;
document.getElementById('playmat').append(pickingBox);

// Leaves out conditions, like "you control".
function trimSubject(subject) {
  return subject.replace(/\s*\b(?:you|an opponent|that|with|if|and|until|of|to)\b.*$/i, '');
}

function subjectWords(subject) {
  return subject.split(/\s+/).filter(Boolean).map(singular);
}

// Whether the app knows every word.
function isClearSubject(subject) {
  return subjectWords(subject).every((word) => /^(?:or|token|nontoken)$/i.test(word) || readWord(word));
}

// The number in words before "target", like "up to two other".
function readTargetCount(before) {
  if (/\bany number\b/i.test(before)) return Infinity;
  return before.split(/\s+/).filter(Boolean)
    .map((word) => NUMBER_WORDS[word.toLowerCase()] ?? Number(word)).filter((number) => number >= 0).at(-1) ?? 1; // the most, for "one or two"
}

// Reads "Untap this artifact" as { self }, "Untap all creatures you control" as { all },
// "Untap enchanted creature" as { attached }, and "Untap up to two target lands" as
// { target, amount, isOther }. Returns null for anything else.
function readUntapRule(fullText, card) {
  const text = fullText.replace(/\([^)]*\)|"[^"]*"/g, '');
  const shortName = card.name.split(',')[0].toLowerCase();
  for (const sentence of text.split(/(?<=\.)\s+/)) {
    if (/^(?:at|when|whenever)\b/i.test(sentence)) continue; // happens later
    const match = sentence.match(/(?<!n't )\buntap (.+)/i);
    if (!match) continue;
    const words = match[1];
    if (/^this \w+/i.test(words) || words.toLowerCase().startsWith(shortName)) return { self: true };
    if (/^enchanted \w+/i.test(words)) return { attached: true };
    const all = words.match(/^(?:all|each) (?:(other) )?([^.,]+)/i);
    if (all) {
      const subject = trimSubject(all[2]);
      const isOther = Boolean(all[1]);
      // Najeela's "all attacking creatures" has to be chosen by hand, and so do
      // "all creatures that attacked this turn".
      const isClear = isClearSubject(subject) && !/\b(?:that|with|target)\b/i.test(all[2]);
      return isClear ? { all: subject, isOther } : { target: subject, amount: Infinity, isOther };
    }
    // Twiddle lists "artifact, creature, or land". Cloud of Faeries just says "up to two lands".
    const target = words.match(/^((?:[\w-]+ ){0,4}?)target ((?:\w+, )+or \w+|[^.,;]+)/i)
      ?? words.match(/^((?:up to )?(?:one|two|three|four|five|six|seven|X|\d+) (?:other )?)([^.,;]+)/i);
    if (!target) continue;
    const [, before, subject] = target;
    return {
      target: trimSubject(subject.replace(/, (?:or )?/gi, ' or ')),
      words: subject,
      amount: readTargetCount(before),
      isOther: /\b(?:another|other)\b/i.test(before),
    };
  }
  return null;
}

// Tapped cards that fit. If the app doesn't know a word, like "attacking", every tapped
// card can be chosen.
function untapTargets(rule, source) {
  const isClear = isClearSubject(rule.target);
  return cards.filter((card) => isOnBattlefield(card) && card.tapped && currentFace(card)
    && !(rule.isOther && card === source)
    && (!isClear || isOneOf(card, subjectWords(rule.target).join(' '), source)));
}

// A stun counter is removed instead of untapping.
function untapCard(card) {
  if (counterCount(card, 'stun')) {
    changeCounters(card, 'stun', -1);
    return;
  }
  closePrompt(card);
  card.tapped = false;
  render(card);
  arrangeAttached(card);
}

function useUntapRule(source, rule) {
  if (rule.target !== undefined) {
    const untap = (card) => {
      if (!card.tapped) return;
      untapCard(card);
      announce(`${source.name}: untapped ${card.name}`);
    };
    if (rule.words && useChosenTargets(source, rule.words, untap)) return; // see targets.js
    pickCards(source, untapTargets(rule, source), rule.amount, 'to untap', untap);
    return;
  }
  let list = [source];
  if (rule.attached) list = source.attachedTo ? [source.attachedTo] : [];
  if (rule.all) {
    list = cards.filter((card) => isOnBattlefield(card) && currentFace(card)
      && !(rule.isOther && card === source) && isIncluded(card, rule.all, source));
  }
  list.filter((card) => card.tapped).forEach(untapCard);
}

// ---------- Choosing cards ----------

// Highlights cards and waits for them to be clicked, up to the number left. action says
// what for, like "to untap". extra is one more button, as { label, run }. onEnd runs once
// the choosing is over, even if nothing was chosen.
function pickCards(source, targets, left, action, run, extra = null, onEnd = null) {
  const interrupted = picking?.onEnd;
  stopPicking();
  if (interrupted) Promise.resolve().then(interrupted);
  if ((!targets.length && !extra) || left <= 0) {
    onEnd?.();
    return;
  }
  picking = { source, targets, left, action, run, extra, onEnd };
  targets.forEach((card) => card.elements.playmat.classList.add('can-pick'));
  const question = document.createElement('span');
  const amount = Math.min(left, targets.length);
  const which = amount > 1 ? `click up to ${amount} highlighted cards` : 'click a highlighted card';
  question.textContent = `${source.name}: ${targets.length ? which : 'choose a card'} ${action}`;
  const buttons = extra ? [createButton(extra.label, () => {
    stopPicking();
    extra.run();
  })] : [];
  pickingBox.replaceChildren(question, ...buttons, createButton('Done', () => {
    stopPicking();
    onEnd?.();
  }));
  pickingBox.hidden = false;
}

function pickCard(card) {
  const { source, targets, left, action, run, onEnd } = picking;
  stopPicking();
  run(card);
  pickCards(source, targets.filter((other) => other !== card && isOnBattlefield(other)), left - 1, action, run, null, onEnd);
}

function stopPicking() {
  picking?.targets.forEach((card) => card.elements.playmat?.classList.remove('can-pick'));
  picking = null;
  pickingBox.hidden = true;
}