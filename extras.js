// Costs paid on top when casting: kicker, buyback, spree, "As an additional cost to cast
// this spell" and so on. Uses functions from abilities.js, app.js, effects.js and tokens.js.
//
// What was paid is kept in card.extraCosts, like { kicker: 1 }, for "if it was kicked".

// repeats means it can be paid any number of times. also is what the player does by hand.
const EXTRA_KEYWORDS = {
  kicker: {},
  multikicker: { repeats: true },
  buyback: { also: 'it returns to your hand as it resolves' },
  entwine: { also: 'every mode happens' },
  escalate: { repeats: true, also: 'one more mode for each time' },
  replicate: { repeats: true, also: 'copy it for each time' },
  squad: { repeats: true },
  offspring: {},
};

// Ones without a cost of their own.
const EXTRA_ACTIONS = [
  { pattern: /^bargain\s*$/im, keyword: 'bargain', also: () => 'sacrifice an artifact, enchantment or token' },
  { pattern: /^casualty (\d+|X)/im, keyword: 'casualty', also: (n) => `sacrifice a creature with power ${n} or greater, and copy the spell` },
  { pattern: /^conspire\s*$/im, keyword: 'conspire', also: () => 'tap two creatures that share a color with it, and copy the spell' },
  { pattern: /^gift (.+)$/im, keyword: 'gift', also: (gift) => `an opponent gets ${gift}` },
];

const COST_VERBS = 'pay|sacrifice|discard|reveal|behold|blight|exile|tap|return|choose|waterbend|collect|remove|put|mill';

// Splits "{2}, Pay 2 life" into its mana and the rest.
function splitCost(cost) {
  const mana = cost.match(/^(?:(?:pay|waterbend) )?((?:\{[^}]+\})+)/i);
  return {
    mana: mana?.[1] ?? '',
    others: mana ? cost.slice(mana[0].length).replace(/^(?:,? and |, )/, '') : cost,
  };
}

// Returns { fixed, options }. fixed always has to be paid. Each option is { label, mana,
// also, keyword, repeats, group }: only one with the same group can be chosen, and one of
// each group in needed has to be.
function readExtraCosts(spell) {
  const text = spell.data.faces[0].text.replace(/\([^)]*\)/g, '');
  const fixed = [];
  const options = [];
  const needed = [];
  const createExtra = (cost, details = {}) => {
    const { mana, others } = splitCost(cost);
    const { also, ...rest } = details;
    return {
      label: capitalize(rest.keyword ? `${rest.keyword}: ${cost}` : cost),
      mana,
      also: [others, also].filter(Boolean).map(capitalize).join('. '),
      ...rest,
    };
  };

  for (const [, isOptional, words] of text.matchAll(/^as an additional cost to cast this spell, (you may )?([^.\n]+)/gim)) {
    const costs = words.split(new RegExp(`,? or (?=(?:${COST_VERBS})\\b)|, (?=(?:${COST_VERBS})\\b)`, 'i'));
    const repeats = / any number of times/i.test(words);
    if (costs.length === 1 && !isOptional) fixed.push(createExtra(words));
    else {
      const group = isOptional ? null : 'additional';
      options.push(...costs.map((cost) => createExtra(cost.replace(/ any number of times/i, ''), { group, repeats })));
      if (group) needed.push(group);
    }
  }

  for (const [keyword, { also, repeats }] of Object.entries(EXTRA_KEYWORDS)) {
    const line = text.match(new RegExp(`^${keyword}(?: (?=\\{)|\\u2014)(.+)$`, 'im'))?.[1].replace(/\.?\s*$/, '');
    if (!line) continue;
    options.push(...line.split(' and/or ').map((cost) => createExtra(cost, { keyword, also, repeats })));
  }
  for (const { pattern, keyword, also } of EXTRA_ACTIONS) {
    const match = text.match(pattern);
    if (match) options.push({ label: capitalize(match[0].trim()), mana: '', keyword, also: capitalize(also(match[1]?.trim())) });
  }
  const strive = text.match(/^strive \u2014 this spell costs ((?:\{[^}]+\})+) more/im);
  if (strive) options.push({ label: `One more target: ${strive[1]}`, mana: strive[1], keyword: 'strive', also: '', repeats: true });

  const createMode = (cost, words, group) => ({
    label: `${cost}: ${shorten(words, ANSWER_LENGTH)}`, mana: cost, also: '', mode: shorten(words.replace(/\.$/, ''), ANSWER_LENGTH), group,
  });
  if (/^spree\b/im.test(text)) {
    needed.push('spree');
    for (const [, cost, words] of text.matchAll(/^\+ ((?:\{[^}]+\})+) \u2014 (.+)$/gm)) {
      options.push({ ...createMode(cost, words, 'spree'), isAny: true }); // more than one can be chosen
    }
  }
  if (/^tiered\b/im.test(text)) {
    needed.push('tiered');
    for (const [, name, cost, words] of text.matchAll(/^\u2022 (.+?) \u2014 ((?:\{[^}]+\})+) \u2014 (.+)$/gm)) {
      options.push({ ...createMode(cost, words, 'tiered'), label: `${name}, ${cost}: ${shorten(words, ANSWER_LENGTH)}`, mode: name });
    }
  }
  return { fixed, options, needed };
}

// The whole cost with the generic mana added up, like "{5}{U}".
function combinedCost(manaCost) {
  return costText(applyCostChanges(manaCost, []).cost) || '{0}';
}

// Asks which extra costs to pay, one click each, then passes on the chosen ones.
// baseCost is the rest of the cost, as symbols.
function chooseExtras(card, spell, baseCost, onChosen) {
  const { fixed, options, needed } = readExtraCosts(spell);
  const ask = (chosen) => {
    const left = options.filter((option) => option.repeats || !chosen.some((other) => other === option
      || (option.group && !option.isAny && other.group === option.group)));
    const isReady = needed.every((group) => chosen.some((option) => option.group === group));
    if (!left.length && isReady) {
      onChosen(chosen);
      return;
    }
    const total = combinedCost([...baseCost, ...chosen.flatMap(({ mana }) => manaSymbols(mana))]);
    const added = describeExtras(chosen.filter((extra) => !fixed.includes(extra)));
    const question = isReady ? `${spell.name}: pay anything extra?` : `${spell.name}: choose a cost`;
    showPrompt(card, added ? `${question} Added: ${added}` : question, [
      ...(isReady ? [{ label: `Cast for ${total}`, run: () => onChosen(chosen) }] : []),
      ...left.map((option) => ({ label: `+ ${option.label}`, run: () => ask([...chosen, option]) })),
    ]);
  };
  ask(fixed);
}

// "kicker, replicate \u00d72", for the announcement.
function describeExtras(extras) {
  const counts = new Map();
  for (const { keyword, mode, label } of extras) {
    const name = keyword ?? mode ?? label;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts].map(([name, count]) => (count > 1 ? `${name} \u00d7${count}` : name)).join(', ');
}

function countExtras(extras) {
  const counts = {};
  for (const { keyword } of extras) if (keyword) counts[keyword] = (counts[keyword] || 0) + 1;
  return counts;
}

function timesKicked(card) {
  return (card.extraCosts.kicker || 0) + (card.extraCosts.multikicker || 0);
}

// The token copies from squad and offspring, once the creature enters.
function makeExtraCopies(card) {
  const { squad = 0, offspring = 0 } = card.extraCosts;
  if (squad) {
    whenFree(card, () => {
      addCards(card, card.data, Math.min(squad, MAX_TOKENS), { token: true });
      announce(`Squad: created ${squad} \u00d7 ${card.name}`);
    });
  }
  if (offspring) {
    const size = { power: '1', toughness: '1' };
    const data = { ...card.data, ...size, faces: card.data.faces.map((face) => ({ ...face, ...size })) };
    whenFree(card, () => {
      addCards(card, data, 1, { token: true });
      announce(`Offspring: created a 1/1 copy of ${card.name}`);
    });
  }
}
