// Sagas, which get a lore counter as they enter and each turn after the draw step, and
// creatures with level up, like Joraga Treespeaker. Uses functions from app.js, counters.js,
// enter.js, events.js and mana.js.

const CHAPTER = /^([IVX]+(?:, [IVX]+)*) \u2014 (.+)$/;
const ROMAN_NUMBERS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

function isSaga(card) {
  return /\bSaga\b/.test(currentFace(card)?.typeLine);
}

// Each chapter as { numbers, text, modes }, with any choices listed below it.
function chaptersOf(card) {
  const lines = (currentFace(card)?.text ?? '').replace(/\([^)]*\)/g, '').split('\n').map((line) => line.trim());
  return lines.flatMap((line, i) => {
    const match = line.match(CHAPTER);
    if (!match) return [];
    const after = lines.slice(i + 1);
    const end = after.findIndex((other) => !other.startsWith('\u2022'));
    return [{
      numbers: match[1].split(', ').map((number) => ROMAN_NUMBERS.indexOf(number) + 1),
      text: match[2],
      modes: after.slice(0, end === -1 ? undefined : end),
    }];
  });
}

// Urza's Saga only has the abilities its chapters have given it so far.
function sagaLines(card, lines) {
  return lines.filter((line) => {
    const match = line.match(CHAPTER);
    return !match || !/\bgains "/i.test(match[2])
      || ROMAN_NUMBERS.indexOf(match[1].split(', ')[0]) < counterCount(card, 'lore');
  });
}

function startSaga(card) {
  if (!isSaga(card)) return;
  if (/^read ahead\b/im.test(currentFace(card).text)) {
    whenFree(card, () => showPrompt(card, `${card.name}: start at which chapter?`,
      [{ label: 'Continue', run: (chapter) => putCounters(card, 'lore', Math.max(1, chapter)) }], 1));
  } else putCounters(card, 'lore', 1);
}

// Runs as the first main phase starts.
function addLoreCounters() {
  cards.filter((card) => isOnBattlefield(card) && !card.notEntered && isSaga(card))
    .forEach((card) => putCounters(card, 'lore', 1));
}

// Every chapter reached by adding lore counters triggers. After the last one, it's sacrificed.
function triggerChapters(card, before, now) {
  if (!isSaga(card) || !isOnBattlefield(card)) return;
  const chapters = chaptersOf(card);
  const last = Math.max(0, ...chapters.flatMap(({ numbers }) => numbers));
  for (const { numbers, text, modes } of chapters) {
    for (const number of numbers.filter((one) => one > before && one <= now)) {
      const words = text.replace(/^[^".]*? \u2014 /, ''); // the name of a Summon's ability
      queueTriggered(card, card, `Chapter ${ROMAN_NUMBERS[number - 1]}: ${[text, ...modes].join(' ')}`, () => {
        if (!/^this saga gains "/i.test(words)) useTriggerText(card, words, modes, shownName(card));
        if (number === last) whenFree(card, () => endSaga(card, last));
      });
    }
  }
}

function endSaga(card, last) {
  if (isOnBattlefield(card) && isSaga(card) && counterCount(card, 'lore') >= last) sacrificeCard(card);
}

// ---------- Level up ----------

const LEVEL_LINE = /^LEVEL (\d+)(?:-(\d+)|\+)$/;

// The lines for the card's level now, as { lines, size }, or null for other cards. size is
// like ['1', '4'], or null at its printed size.
function readLevels(card) {
  const lines = (currentFace(card)?.text ?? '').split('\n');
  const starts = lines.flatMap((line, i) => (LEVEL_LINE.test(line) ? [i] : []));
  if (!starts.length) return null;
  const level = counterCount(card, 'level');
  const at = starts.findIndex((start) => {
    const [, least, most = Infinity] = lines[start].match(LEVEL_LINE);
    return level >= Number(least) && level <= Number(most);
  });
  const base = lines.slice(0, starts[0]);
  if (at === -1) return { lines: base, size: null };
  const [size, ...abilities] = lines.slice(starts[at] + 1, starts[at + 1]);
  return { lines: [...base, ...abilities], size: size.split('/') };
}

// Its power or toughness at this level, or undefined.
function levelStat(card, name) {
  return readLevels(card)?.size?.[name === 'power' ? 0 : 1];
}
