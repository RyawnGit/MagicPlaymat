// Activated abilities: reading them, working out what they cost, and paying with
// mana from the pool. Uses functions from app.js, mana.js and count.js.
//
// An ability is { text, manaCost, otherCosts, sacrifice, keyword, isMana, options }.
// manaCost is a list like ['5', 'G', 'U']. options is only for mana abilities.

const MAX_PAYMENTS_LISTED = 6; // with more ways to pay, mana is picked one at a time

// ---------- Reading abilities ----------

// The mana in a cost, whether the card itself is sacrificed, and anything else,
// like "Discard a card", which the player does by hand.
function readCost(cost, name) {
  const shortName = name.split(',')[0].toLowerCase();
  const isOwnSacrifice = (part) => /^sacrifice (?:this|it)\b/i.test(part)
    || part.toLowerCase().startsWith(`sacrifice ${shortName}`);
  return {
    manaCost: manaSymbols(cost),
    sacrifice: sacrificesItself(cost, name),
    otherCosts: cost.replace(/^[^{]*(?:\u2014|\|) /, '').split(/,\s+/)
      .filter((part) => !/^(?:\{[WUBRGCSXTQP\d/]+\})+$/.test(part) && !isOwnSacrifice(part))
      .join(', '),
  };
}

const COST_START = /^(?:\{|(?:sacrifice|discard|exile|pay|remove|tap|untap|return|reveal|put|mill|unattach)\b)/i;
const KEYWORD_ABILITY = /^((equip|fortify|reconfigure|level up)\b(?! abilities)[^{.]*?) ((?:\{[^}]+\})+)(.*)$/i;

const LOYALTY_COST = /^(?:[+\u2212-](?:\d+|X)|0)$/; // "+1", "\u22122", "\u2212X" or "0"

// The abilities that don't tap the card, for the A key and the T menu. Leaves out those
// used from the hand or graveyard. loyalty is a planeswalker's cost, like "+1".
function readUntappedAbilities(text, card) {
  return text.split('\n').flatMap((fullLine, i, lines) => {
    const line = fullLine.replace(/\([^)]*\)/g, '').trim();
    const keyword = line.match(KEYWORD_ABILITY);
    if (keyword) {
      const [, words, name, cost, rest] = keyword;
      return [{ text: `${words}${rest}`, keyword: name.toLowerCase(), ...readCost(cost, card.name) }];
    }
    const match = line.match(/^(?:[^"{:]* \u2014 |\d+\+ \| )?([^":]+): (.+)$/);
    if (!match) return [];
    const [, cost, effect] = match;
    const loyalty = LOYALTY_COST.test(cost) ? cost : null;
    if (!(loyalty || COST_START.test(cost)) || /\{[TQ]\}|\bthis card\b/i.test(cost)
      || /\bonto the battlefield from the command zone\b/i.test(effect) // Derevi's
      || /\bthis card from your (?:graveyard|hand)\b/i.test(effect)) return [];
    if (isConditionUnmet(card, effect)) return []; // see mana.js
    const added = effect.match(/^add ([^.]*)/i);
    const restriction = readRestriction(effect);
    const options = (added ? readManaPhrase(added[1], commanderColors) : [])
      .map((option) => ({ ...option, restriction }));
    if (loyalty) {
      const after = lines.slice(i + 1); // any choices are listed below it
      const end = after.findIndex((other) => !other.startsWith('\u2022'));
      const modes = after.slice(0, end === -1 ? undefined : end);
      return [{ text: effect, isMana: options.length > 0, options, loyalty, modes, manaCost: [], otherCosts: '', sacrifice: false }];
    }
    return [{ text: effect, isMana: options.length > 0, options, ...readCost(cost, card.name) }];
  });
}

// ---------- What an ability costs ----------

// Cards that change what abilities cost, like Training Grounds' "Activated
// abilities of creatures you control cost {2} less to activate."
const COST_CHANGE = /^(?:(?:activated )?abilities(?: you activate)?(?: of (.+?))?( that aren't mana abilities)?|(enchanted \w+)'s activated abilities|(equip) abilities you activate( of other equipment)?) cost \{(\d+|X)\} (less|more) to activate( unless they're mana abilities|, where X is [^.]+)?\.?$/i;

function costChangesFrom(source) {
  if (isClass(source) && !source.classLevel) return []; // another player's, so its level isn't known
  const keepsOne = linesOf(source).some((line) => /can't reduce the mana in that cost to less than one mana/i.test(line));
  return sentencesOf(source).flatMap((sentence) => {
    const match = sentence.match(COST_CHANGE);
    if (!match || /\bthat target\b/i.test(match[1])) return [];
    const [, subject, notMana, enchanted, equip, otherOnly, amount, direction, rest = ''] = match;
    return [{
      source,
      subject: subject || enchanted,
      isEquip: Boolean(equip),
      otherOnly: Boolean(otherOnly),
      notMana: Boolean(notMana) || /\bunless\b/i.test(rest),
      amount,
      rest,
      isMore: direction.toLowerCase() === 'more',
      keepsOne,
    }];
  });
}

function changesCostOf(change, card, ability) {
  if (change.notMana && ability.isMana) return false;
  if (card.zone === 'hand' && change.subject) return false; // those are about cards in play
  if (change.isEquip) return ability.keyword === 'equip' && !(change.otherOnly && card === change.source);
  return !change.subject || isIncluded(card, change.subject, change.source);
}

// "This ability costs {1} less to activate for each Shrine you control." Returns
// null without one. If the app can't be sure of the amount, isGuess is true.
function ownCostChange(ability, card, board) {
  const match = ability.text.match(/\bthis ability costs ((?:\{[^}]+\})+) (less|more) to activate\b([^.]*)/i);
  if (!match) return null;
  const [sentence, symbols, direction, rest] = match;
  const each = Number(symbols.match(/\d+/)?.[0] ?? 1);
  const counters = countOwnCounters(rest, card);
  const counted = counters === null ? countAmount(rest, card, null, board) : { amount: counters, isGuess: false };
  return {
    source: card,
    sentence,
    amount: counted ? each * counted.amount : 0,
    isGuess: !counted || counted.isGuess,
    isMore: direction.toLowerCase() === 'more',
    keepsOne: false,
  };
}

function currentBoard() {
  return {
    inPlay: cards.filter(isOnBattlefield),
    graveyard: cards.filter((card) => card.pile === 'graveyard'),
    sources: effectSources(),
  };
}

// Every change to an ability's cost from other cards, with real amounts.
function findCostChanges(card, ability, board) {
  return board.sources.flatMap(costChangesFrom)
    .filter((change) => changesCostOf(change, card, ability))
    .map((change) => ({
      ...change,
      amount: change.amount === 'X' ? countAmount(change.rest, change.source, null, board)?.amount ?? 0
        : Number(change.amount),
    }));
}

// Only generic mana, like the 5 in {5}{G}{U}, gets cheaper. Returns the new cost,
// and notes to show above the cards that changed it.
function applyCostChanges(manaCost, changes) {
  const isGeneric = (symbol) => /^\d+$/.test(symbol);
  const others = manaCost.filter((symbol) => !isGeneric(symbol));
  let generic = manaCost.filter(isGeneric).reduce((sum, symbol) => sum + Number(symbol), 0);
  const notes = [];
  // Increases come first, then the reductions that always leave one mana.
  const rank = (change) => (change.isMore ? 0 : change.keepsOne ? 1 : 2);
  for (const change of [...changes].sort((a, b) => rank(a) - rank(b))) {
    const most = change.keepsOne ? Math.min(generic, generic + others.length - 1) : generic;
    const amount = change.isMore ? change.amount : clamp(change.amount, 0, Math.max(0, most));
    if (!amount) continue;
    generic += change.isMore ? amount : -amount;
    notes.push({ source: change.source, text: `Costs ${amount} ${change.isMore ? 'more' : 'less'}` });
  }
  return { cost: [...(generic ? [String(generic)] : []), ...others], notes };
}

// The cost as far as the app knows before asking anything, for buttons.
function abilityCostLabel(card, ability) {
  const board = currentBoard();
  const own = ownCostChange(ability, card, board);
  const { cost } = applyCostChanges(ability.manaCost,
    [...findCostChanges(card, ability, board), ...(own && !own.isGuess ? [own] : [])]);
  return [ability.loyalty, costText(cost) || (ability.manaCost.length ? '{0}' : ''), ability.otherCosts,
    ability.sacrifice ? 'sacrifice' : '', /exile|discard|reveal/.exec(ability.fromHand)?.[0]].filter(Boolean).join(', ');
}

// A short version for buttons, like "{2}, discard: Draw a card."
function describeAbility(card, ability) {
  const summary = ability.text.length > 45 ? `${ability.text.slice(0, 45)}...` : ability.text;
  return [abilityCostLabel(card, ability), summary].filter(Boolean).join(': ');
}

// ---------- Paying ----------

// "{G}{G}{U}", or "5{G}, 1{U}" with a lot of one colour. P is Phyrexian mana paid with life.
function manaLabel(mana) {
  const amounts = MANA_COLORS.filter((color) => mana[color]);
  const label = amounts
    .map((color) => (mana[color] > 1 ? `{${color}*${mana[color]}}` : `{${color}}`)).join('');
  return [label, mana.P ? `${mana.P * 2} life` : ''].filter(Boolean).join(' + ');
}

// Every different way to pay from the available mana, best first: without life, then
// with the most limited mana (see floating.js), then with colourless, then from
// whichever colours have the most.
function findPayments(colorsNeeded, available, limited) {
  const kinds = [...MANA_COLORS, 'P'];
  let payments = [{}];
  for (const usable of colorsNeeded) {
    const next = new Map(); // keyed by content, so repeats are dropped
    for (const paid of payments) {
      for (const color of usable) {
        if (color !== 'P' && (available[color] || 0) <= (paid[color] || 0)) continue;
        const payment = combineMana(paid, { [color]: 1 });
        next.set(kinds.map((kind) => payment[kind] || 0).join(), payment);
      }
    }
    payments = [...next.values()];
  }
  const unevenness = (paid) => MANA_COLORS.reduce((sum, color) =>
    sum + ((available[color] || 0) - (paid[color] || 0)) ** 2, 0);
  const limitedUsed = (paid) => MANA_COLORS.reduce((sum, color) =>
    sum + Math.min(paid[color] || 0, limited[color] || 0), 0);
  return payments.sort((a, b) => (a.P || 0) - (b.P || 0) || limitedUsed(b) - limitedUsed(a) || (b.C || 0) - (a.C || 0)
    || unevenness(a) - unevenness(b));
}

// Asks which way to pay, unless there's only one.
function choosePayment(card, question, payments, picked, onChosen) {
  if (payments.length === 1) {
    onChosen(payments[0]);
    return;
  }
  if (payments.length <= MAX_PAYMENTS_LISTED) {
    showPrompt(card, question, payments.map((paid) => ({ label: manaLabel(paid), isMana: true, run: () => onChosen(paid) })));
    return;
  }
  const choices = [...MANA_COLORS, 'P'].flatMap((color) => {
    const amount = (picked[color] || 0) + 1;
    const possible = payments.filter((paid) => (paid[color] || 0) >= amount);
    return possible.length ? [{
      label: color === 'P' ? '2 life' : `{${color}}`,
      isMana: color !== 'P',
      run: () => choosePayment(card, question, possible, { ...picked, [color]: amount }, onChosen),
    }] : [];
  });
  choices.push({ label: `Choose for me (${manaLabel(payments[0])})`, run: () => onChosen(payments[0]) });
  const soFar = manaLabel(picked);
  showPrompt(card, soFar ? `${question} So far: ${soFar}` : question, choices);
}

// Works out an ability's cost and how it's paid, asking when there's a choice.
// Nothing is taken until onReady calls the function it's given, which returns what
// was paid, so Cancel can still undo everything. It also gets the ability with X
// filled in. For casting a card (see cast.js), ability.spell says what's being cast,
// and onReady is also told if paying was skipped.
function payCost(card, ability, onReady) {
  const name = ability.spell?.name ?? card.name;
  if (ability.manaCost.includes('X')) {
    showPrompt(card, `${name}: how much is X?`, [{
      label: 'Continue',
      run: (x) => payCost(card, {
        ...ability,
        x,
        manaCost: ability.manaCost.map((symbol) => (symbol === 'X' ? String(x) : symbol)),
        text: ability.text.replace(/\b(top|scry|surveil|draw|untap|untap up to) X\b/gi, `$1 ${x}`),
      }, onReady),
    }], 1);
    return;
  }

  const board = currentBoard();
  const changes = ability.spell ? [] : findCostChanges(card, ability, board);
  const own = ownCostChange(ability, card, board);
  const pay = (ownChanges) => {
    const { cost, notes } = applyCostChanges(ability.manaCost, [...changes, ...ownChanges]);
    const finish = (paid, isShort = false) => onReady(() => {
      const { P: phyrexian, ...mana } = paid;
      changeMana(spendFloating(floatingFor(card, ability), mana), -1); // limited mana goes first
      showManaNotes(card, notes);
      return manaLabel(paid);
    }, ability, isShort);
    const findNow = () => {
      // Needs {C} itself unless a card says otherwise. The most limited mana is first.
      const anyColor = effectSources().some((source) => spendsAsAnyColor(source) || spendsAsAnyFor(source, card, ability));
      const colorsNeeded = colorsToPay(cost)
        .map((colorsFor) => (anyColor && colorsFor.join() !== 'C'
          ? [...MANA_COLORS, ...colorsFor.filter((color) => color === 'P')] : colorsFor))
        .sort((a, b) => a.length - b.length);
      const limited = totalMana(floatingFor(card, ability)); // limited mana that can pay for this
      return findPayments(colorsNeeded, combineMana(pool, limited), limited);
    };
    const choose = (payments) => choosePayment(card,
      `${name} costs ${costText(cost)}. How do you want to pay?`, payments, {}, finish);
    const payments = findNow();
    if (isPayable(payments)) choose(payments);
    else waitForMana(card, name, costText(cost), findNow, choose, () => finish({}, true), ability.notCast); // see owed.js
  };

  if (own?.isGuess) {
    showPrompt(card, `${own.sentence}. How much ${own.isMore ? 'more' : 'less'} is that now?`,
      [{ label: 'Continue', run: (amount) => pay([{ ...own, amount }]) }], own.amount);
  } else {
    pay(own ? [own] : []);
  }
}

// ---------- Activating ----------

// A second use in a turn is only by choice, as cards like The Chain Veil allow it. Minus X
// asks for the amount. Returns false if it can't be used, or while asking.
function canUseLoyalty(card, ability) {
  if (!ability.isAllowed && card.loyaltyUses >= loyaltyLimit(card)) {
    showPrompt(card, `${card.name} already used a loyalty ability this turn.`, [{
      label: 'Use it anyway',
      run: () => activateAbility(card, { ...ability, isAllowed: true }),
    }]);
    return false;
  }
  if (ability.loyalty.includes('X')) {
    showPrompt(card, `${card.name}: how much is X?`, [{
      label: 'Continue',
      run: (x) => activateAbility(card, {
        ...ability,
        loyalty: ability.loyalty.replace('X', x),
        text: ability.text.replace(/(?<!\{)\bX\b/g, x),
      }),
    }], 1);
    return false;
  }
  const loyalty = counterCount(card, 'loyalty');
  if (loyalty + loyaltyChange(ability) >= 0) return true;
  announce(`${card.name} only has ${loyalty} loyalty`);
  return false;
}

function loyaltyChange(ability) {
  return Number(ability.loyalty.replace('\u2212', '-'));
}

// Gains a Class level, and anything that happens when it does.
function becomeLevel(card, level) {
  card.classLevel = level;
  updateBonuses(); // shows it
  updateAnyColor();
  for (const line of linesOf(card)) {
    const match = line.match(/^when this class becomes level (\d+), (.+)$/i);
    if (match && Number(match[1]) === level) {
      queueTrigger(card, match[2], () => useTriggerText(card, match[2], [], shownName(card)));
    }
  }
}

// Puts on or removes the counters that are part of a cost, like Devoted Druid's or Wishclaw
// Talisman's, and mills cards. Returns the other costs.
const COUNTER_COST = /^put (an?|one|two|three|four|five) (\S+) counters? on (.+)$/i;
const REMOVE_COST = /^remove (an?|one|two|three|four|five) (\S+) counters? from (.+)$/i;

function payCounterCosts(card, otherCosts) {
  return otherCosts.split(', ').filter((cost) => {
    const mills = cost.match(/^mill (\w+) cards?$/i)?.[1];
    if (mills) {
      const { amount, isSure } = readAmount(mills, '', card);
      if (isSure) millCards(card, amount); // see mill.js
      return !isSure;
    }
    const removed = cost.match(REMOVE_COST);
    const match = removed ?? cost.match(COUNTER_COST);
    const name = match?.[2].toLowerCase();
    if (!match || !COUNTER_NAMES.includes(name) || !isAboutItself(match[3], shownName(card))) return true;
    const { amount } = readAmount(match[1], '', card);
    if (!removed) putCounters(card, name, amount, { isCost: true });
    else if (counterCount(card, name) < amount || !isOnBattlefield(card)) return true;
    else changeCounters(card, name, -amount);
    return false;
  }).join(', ');
}

// While H is held, abilities go on the stack instead of happening straight away.
let isHoldingAbilities = false;

function watchHoldKey(win) {
  const setHolding = (isHeld) => (e) => {
    if (e.key.toLowerCase() !== 'h') return;
    isHoldingAbilities = isHeld && !e.ctrlKey && !e.altKey && !e.metaKey && !e.target.matches?.('input, select, textarea');
  };
  win.addEventListener('keydown', setHolding(true));
  win.addEventListener('keyup', setHolding(false));
  win.addEventListener('blur', () => { isHoldingAbilities = false; });
}

watchHoldKey(window);

// isHeld puts it on the stack once its costs are paid. H can be let go after starting it.
function activateAbility(card, startedAbility) {
  const fullAbility = { ...startedAbility, isHeld: startedAbility.isHeld || isHoldingAbilities };
  if (fullAbility.loyalty && !canUseLoyalty(card, fullAbility)) return;
  const usesLibrary = readLookRule(fullAbility.text, card) || readDrawRule(fullAbility.text, card);
  if (usesLibrary && (!handWindow || look || search || shuffling)) {
    announce(handWindow ? 'Finish with the library first' : 'Open the hand window first');
    if (cancelUntaps) {
      tapUndone(card);
      card.tapped = false;
      render(card);
    }
    return;
  }
  payCost(card, fullAbility, (pay, ability) => {
    const finish = (mana, { restriction } = {}) => {
      noteLoopStep(card, 'Ability', ability.text); // see loop.js
      if (ability.fromHand) useFromHand(card, ability);
      const paid = pay();
      if (restriction) floatMana(card, mana, restriction);
      else changeMana(mana);
      if (ability.sacrifice) sacrificeCard(card);
      const before = counterCount(card, 'loyalty');
      if (ability.loyalty) {
        card.loyaltyUses += 1;
        changeCounters(card, 'loyalty', withExtraCounters(card, 'loyalty', loyaltyChange(ability), { isCost: true }));
      }
      const level = Number(ability.text.match(/^Level (\d+)$/)?.[1]);
      const otherCosts = payCounterCosts(card, ability.otherCosts);
      const change = ability.loyalty && `${ability.loyalty} (loyalty ${before} \u2192 ${counterCount(card, 'loyalty')})`;
      // Mana abilities never use the stack, and ninjutsu's card is already in play by now.
      const isHeld = ability.isHeld && !ability.isMana && ability.fromHand !== 'play';
      const message = `${card.name}: ${level ? `level ${level}` : `${change || ability.keyword || 'ability'} activated`}${paid ? `, paid ${paid}` : ''}`
        + (ability.sacrifice ? ', sacrificed' : '')
        + (ability.fromHand ? `, ${HAND_RESULTS[ability.fromHand]}` : '')
        + (BLINKS_ITSELF.test(ability.text) && !card.token && !isHeld ? ', exiled and returned' : '')
        + (isHeld ? ', on the stack' : '')
        + (otherCosts ? `. Also: ${otherCosts}` : '');
      announce(message);
      const resolve = () => resolveAbility(card, ability, level, isHeld ? `${card.name}: drew` : `${message}. Drew`);
      // see stack.js and triggers.js
      const wait = (text, run) => addWaiting([{ ...stackItem(card, shownName(card), 'Ability'), text, run }], false);
      // Chosen now, like Emiel's or Kiki-Jiki's, see soulbond.js and copies.js
      const chosen = isHeld && (readBlink(ability.text, card) ?? readCopy(ability.text, card, shownName(card)));
      if (chosen) whenFree(card, () => chosen.ask((other) => wait(`${ability.text} Chosen: ${other.name}.`, () => chosen.use(other))));
      else if (isHeld) wait(ability.text, resolve);
      else resolve();
    };
    if (ability.isMana) chooseMana(card, `${card.name}: which mana?`, ability.options, null, finish);
    else finish({});
  });
}

// Does what an ability says, once it's paid for. drawMessage starts the announcement.
function resolveAbility(card, ability, level, drawMessage) {
  if (level) {
    becomeLevel(card, level);
    return;
  }
  if (ability.keyword === 'level up') putCounters(card, 'level', 1); // see sagas.js
  startTurnEffect(card, ability.text); // see counters.js
  if (ability.loyalty) { // done like an enter ability, with a reminder of anything the app can't do
    if (!ability.isMana) useTriggerText(card, ability.text, ability.modes, shownName(card));
    else if (/\.\s+\S/.test(ability.text)) showReminder(card, ability.text);
    return;
  }
  const untapRule = readUntapRule(ability.text, card);
  if (untapRule) useUntapRule(card, untapRule);
  const text = ability.x === undefined || /\bwhere X is\b/i.test(ability.text) ? ability.text
    : ability.text.replace(/(?<!\{)\bX\b/g, ability.x);
  const exiles = isExileAbility(card, text) ? undefined : text.match(EXILES_CARD)?.[1]; // see exiled.js
  // The Scarab God copies the card it exiles, once that's chosen.
  const copiesExiled = exiles !== undefined && /^(?:it|that card)\b/i.test(text.match(COPIES)?.[3] ?? ''); // see copies.js
  const others = readOtherEffects(copiesExiled ? text.replace(COPIES, '') : text, card); // see enter.js
  // The One Ring gets its counter first, then draws a card for each.
  const drawEach = /^put [^.]*, then draw [^.]*\bfor each\b/i.test(text) ? readDraw(text, card) : null;
  if (drawEach) others.push(drawEach);
  const lookRule = readLookRule(ability.text, card);
  const drawRule = drawEach ? null : readDrawRule(ability.text, card);
  const millsFirst = /\bmills?\b.*\bdraw\b/i.test(ability.text);
  if (isExileAbility(card, ability.text)) askWhatToExile(card); // see exiled.js
  else if ((lookRule || drawRule) && !handWindow) announce('Open the hand window first');
  else if (lookRule) startLook(card, ability.text, lookRule);
  else if (BLINKS_ITSELF.test(ability.text)) blinkCard(card);
  else if (readSearchRule(ability.text)) searchWith(card, ability.text, ability.x);
  else if (drawRule && !millsFirst) offerDraw(card, drawRule, drawMessage);
  whenFree(card, () => askWhoseToExile(card, exiles, (exileCard, exiled) => { // like Scavenging Ooze's
    exileCard();
    if (copiesExiled && exiled) readCopy(text, card, shownName(card), exiled).run();
    else if (copiesExiled) findTheirCard(card);
  }));
  others.forEach(({ run }) => whenFree(card, run));
  if (drawRule && millsFirst) whenFree(card, () => offerDraw(card, drawRule, drawMessage));
  offerDamage(card, ability.text); // see triggers.js
}

// For the A key: uses the card's ability, tapping it if that's part of the cost.
// With more than one, asks which.
function activateSelected(card) {
  const { board, text, options, abilities } = readTappedCard(card);
  const isHeld = isHoldingAbilities; // in case H is let go before choosing
  const tapAnd = (run) => () => {
    if (card.tapped) {
      announce(`${card.name} is already tapped`);
      return;
    }
    card.tapped = true;
    settle(card);
    render(card);
    arrangeAttached(card);
    cancelUntaps = true;
    cardTapped(card); // see counters.js
    run();
  };

  const choices = [
    ...(options.length ? [{ label: 'Tap for mana', run: tapAnd(() => addCardMana(card, options, board.sources)) }] : []),
    ...abilities.map((ability) => ({
      label: `Tap, ${describeAbility(card, ability)}`,
      run: tapAnd(() => activateAbility(card, { ...ability, isHeld })),
    })),
    ...readUntappedAbilities(text, card).map((ability) => ({
      label: describeAbility(card, ability),
      run: () => {
        cancelUntaps = false;
        activateAbility(card, { ...ability, isHeld });
      },
    })),
  ];
  cancelUntaps = false; // nothing is tapped until a choice is made
  if (!choices.length) announce(`${card.name} has no abilities to activate`);
  else if (choices.length === 1) choices[0].run();
  else showPrompt(card, `${card.name}: which ability?`, choices);
}

// Works in both windows.
function activateWithKey(e) {
  if (e.key.toLowerCase() !== 'a' || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.target.matches?.('input, select, textarea') || !gameStarted || mulligan) return;
  e.preventDefault();
  if (selected?.zone === 'hand') {
    activateFromHand(selected); // see hand.js
    return;
  }
  if (!selected || !isOnBattlefield(selected) || !currentFace(selected)) {
    announce('Click a card in play or in your hand first, then press A');
    return;
  }
  closeTokenMenu();
  closeCounterMenu();
  activateSelected(selected);
}

window.addEventListener('keydown', activateWithKey);

// Fills in the T menu's list for a card in play.
function showAbilities(card) {
  const list = document.getElementById('ability-list');
  list.replaceChildren();
  if (!isOnBattlefield(card) || !currentFace(card)) return;
  const { text } = readTappedCard(card);
  const abilities = readUntappedAbilities(text, card);
  if (!abilities.length) return;
  const title = document.createElement('p');
  title.textContent = 'Activate an ability:';
  list.append(title, ...abilities.map((ability) => {
    const summary = ability.text.length > 60 ? `${ability.text.slice(0, 60)}...` : ability.text;
    return createButton(`${abilityCostLabel(card, ability)}: ${summary}`, () => {
      closeTokenMenu();
      cancelUntaps = false;
      activateAbility(card, ability);
    });
  }));
}
