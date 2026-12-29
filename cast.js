// Casting: dragging a card from the hand, or a commander from the command zone, onto
// the playmat pays for it with mana, asking for more if needed (see owed.js). Holding Ctrl moves it without casting it.
// Uses functions from app.js, abilities.js, floating.js and mana.js.
//
// A commander's data has timesCast: how often it was cast from the command zone.

const COMMANDER_TAX = 2; // for each time it was cast before

function commanderTax(card) {
  // One that became something else, or swapped its text box, still counts.
  return ((card.original ?? card.data).timesCast || 0) * COMMANDER_TAX;
}

// Shows what each commander costs extra next time, at the bottom of the command zone. With
// two commanders, theirs are next to each other, with their names.
function updateCommanderTax() {
  const commanders = cards.filter((card) => card.data.commandRaise !== undefined);
  const taxed = commanders.filter(commanderTax).sort((a, b) => b.data.commandRaise - a.data.commandRaise);
  const box = document.getElementById('commander-tax');
  box.hidden = !taxed.length;
  box.replaceChildren(...taxed.map((card) => {
    const name = (card.original ?? card.data).name.replace(/^The /, '').split(/,| /)[0];
    const line = createPart(document, 'div', '');
    showWithSymbols(line, `${commanders.length > 1 ? name : 'Tax'} +{${commanderTax(card)}}`);
    return line;
  }));
}

// The parts of a card that can be cast, like a creature and its Adventure. Only the
// side facing up counts on a double-faced card. Lands have no mana cost.
function spellsOf(card, isCommander) {
  const names = card.name.split(' // ');
  return card.data.faces
    .map((face, i) => ({
      name: names[i] ?? card.name,
      manaCost: face.manaCost || '',
      data: { ...card.data, faces: [face] }, // so mana.js reads this face
      isCommander,
    }))
    .filter((spell, i) => spell.manaCost && (!card.data.backImage || i === (card.flipped ? 1 : 0)));
}

// Whether limited mana, like "Spend this mana only to cast creature spells", can
// pay for this spell. Anything the app can't read isn't allowed.
function allowsSpell(restriction, source, spell) {
  const isLimit = /can't be spent/i.test(restriction);
  const cast = restriction.match(/\bcast (.+)/i)?.[1];
  if (!cast) return isLimit && !/\bgeneric\b/i.test(restriction);

  if (!isLimit && spell.isCommander && /^your commander\b/i.test(cast)) return true;

  const parts = cast.matchAll(/(.*?)\bspells?\b((?: of the chosen type| from your hand| from anywhere other than your hand| with mana value \d+ or greater| with \{X\} in (?:its|their) mana costs?)?)(?=,| or | and |$)/gi);
  const matches = [...parts].some(([, words, condition]) => {
    if (/ from your hand/i.test(condition) && spell.isCommander) return false;
    if (/ other than your hand/i.test(condition) && !spell.isCommander) return false;
    const least = condition.match(/\d+/)?.[0];
    if (least && spell.data.manaValue < Number(least)) return false;
    if (/\{X\}/.test(condition) && !spell.manaCost.includes('{X}')) return false;
    const kinds = words.replace(/^[\s,]*(?:(?:or|and) )?/i, '')
      .split(/,\s*(?:(?:and\/or|or|and)\s+)?|\s+(?:and\/or|or|and)\s+/)
      .map((kind) => kind.replace(/^an?\b\s*/i, '').split(/\s+/).filter(Boolean));
    return kinds.some((kind) => !kind.length || fitsWords(spell, kind, source));
  });
  return isLimit ? !matches : matches;
}

// Runs once the card is on the playmat. Cancel leaves it there, without paying. What
// the spell does is in effects.js. Returns false if there was nothing to cast.
// fromWay is how it's cast from somewhere else, see zones.js.
function castCard(card, isCommander, from = 'hand', fromWay = null) {
  const spells = card.data.faces ? spellsOf(card, isCommander) : [];
  if (!spells.length) return false;
  inspect(card); // so it's ready to add to the stack

  const tax = isCommander ? commanderTax(card) : 0;
  const pay = (spell, way = null) => {
    const baseCost = [...manaSymbols(way ? way.mana : spell.manaCost), ...(tax ? [String(tax)] : [])];
    chooseExtras(card, spell, baseCost, (extras) => payAll(spell, way, baseCost, extras)); // see extras.js
  };
  const payAll = (spell, way, baseCost, extras) => {
    const manaCost = [...baseCost, ...extras.flatMap(({ mana }) => manaSymbols(mana))];
    const added = [way?.keyword, describeExtras(extras.filter(({ keyword, mode }) => keyword || mode))]
      .filter(Boolean).join(', ');
    const byHand = [way?.also, ...new Set(extras.map(({ also }) => also))].filter(Boolean).join('. ');
    // For a card another card puts onto the battlefield, like with Sneak Attack
    const notCast = isInstantOrSorcery(spell.data.faces[0]) ? null : () => {
      announce(`${spell.name} was put onto the battlefield`);
      cardsEntered([card]);
    };
    payCost(card, { text: '', spell, manaCost, notCast }, (takeMana, ability, isShort) => {
      noteLoopStep(card, 'Cast', isInstantOrSorcery(spell.data.faces[0]) ? spell.data.faces[0].text : ''); // see loop.js
      const paid = takeMana();
      card.castFrom = isCommander ? 'command' : from;
      card.extraCosts = countExtras(extras);
      card.castX = ability.x ?? null;
      card.exiledNext = Boolean(fromWay?.exiles);
      card.paidMana = isShort || /\{/.test(paid);
      card.paidLife = Number(paid.match(/(\d+) life/)?.[1] ?? 0);
      if (isCommander) {
        card.data.timesCast = (card.data.timesCast || 0) + 1;
        updateCommanderTax();
      }
      announce(`Casting ${spell.name}${added ? ` with ${added}` : ''}${tax ? `, commander tax {${tax}}` : ''}${paid ? `, paid ${paid}` : ''}`
        + (byHand ? `. Also: ${byHand}` : '')
        + (isShort ? '. Paying was skipped' : ''), byHand ? 7000 : 4000);
      resolveAfterTriggers(card, spell, way?.keyword === 'overload'); // see triggers.js
    });
  };
  // Emerge costs less for the creature sacrificed. Only generic mana gets cheaper.
  const payEmerge = (spell, way) => showPrompt(card, `Mana value of the creature you sacrifice?`, [{
    label: 'Continue',
    run: (amount) => pay(spell, {
      ...way,
      mana: way.mana.replace(/\{(\d+)\}/, (whole, generic) => `{${Math.max(0, generic - amount)}}`),
    }),
  }], 1);
  // Asks first if it can be cast another way, like Force of Will or with overload.
  const chooseWay = (spell) => checkCastLimits(card, spell, isCommander ? 'command' : from, () => chooseCost(spell)); // see theirs.js
  const chooseCost = (spell) => {
    if (fromWay) {
      pay(spell, { ...fromWay, mana: fromWay.mana ?? spell.manaCost });
      return;
    }
    const ways = alternativeCosts(spell);
    if (!ways.length) {
      pay(spell);
      return;
    }
    showPrompt(card, `How do you want to cast ${spell.name}?`, [
      { label: `Pay ${spell.manaCost}`, run: () => pay(spell) },
      ...ways.map((way) => ({ label: way.label, run: () => (way.keyword === 'emerge' ? payEmerge : pay)(spell, way) })),
    ]);
  };
  cancelUntaps = false;
  if (spells.length === 1) {
    chooseWay(spells[0]);
    return true;
  }
  showPrompt(card, 'Cast which part?', spells.map((spell) => ({
    label: `${spell.name} ${spell.manaCost}`,
    run: () => chooseWay(spell),
  })));
  return true;
}
