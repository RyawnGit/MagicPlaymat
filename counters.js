// Counters on cards, and the counter menu: press Q with a card selected.
// Uses functions from app.js, tokens.js and mana.js.
//
// Each card has counters, like { '+1/+1': 2 }, and earthbent, which is true for a
// land that earthbend has made a creature.

// Every counter that goes on cards. Any other name can still be typed.
const COUNTER_NAMES = `+1/+1, -1/-1, +1/+0, +0/+1, +1/+2, +2/+2, -0/-1, -0/-2, -1/-0, -2/-1, -2/-2,
  acorn, aegis, age, aim, arrow, arrowhead, awakening, bait, blaze, blessing, blight, blood, bloodline,
  bloodstain, book, bore, bounty, brain, bribery, brick, burden, cage, carrion, cell, charge, chorus, coin,
  collection, component, conqueror, contested, corpse, corruption, credit, croak, crystal, cube, currency,
  death, deathtouch, decayed, defense, delay, depletion, descent, despair, devotion, discovery, divinity,
  doom, double strike, dread, dream, duty, echo, egg, elixir, enlightened, eon, everything, exalted, eyeball,
  fade, fate, feather, feeding, fellowship, fetch, filibuster, film, finality, fire, first strike, flame,
  flood, flying, foreshadow, fungus, fury, fuse, gem, ghostform, glyph, gold, growth, harmony, haste,
  hatching, hatchling, healing, hexproof, hit, hone, hoofprint, hope, hour, hourglass, hunger, ice,
  impostor, incarnation, incubation, indestructible, infection, influence, ingenuity, ingredient, intel,
  intervention, invasion, invitation, isolation, javelin, judgment, ki, kick, knowledge, landmark, level,
  lifelink, loot, lore, loyalty, luck, magnet, manifestation, mannequin, matrix, memory, menace, mine,
  mining, mire, music, muster, necrodermis, nest, net, night, oil, omen, ore, page, pain, palliation,
  paralyzation, peace, petal, petrification, phylactery, phyresis, pin, plague, plan, plot, point, polyp,
  possession, pressure, prey, promotion, pupa, quest, rally, reach, refine, rejection, reprieve, rev,
  revival, ribbon, ritual, rope, rust, saurian, scream, shadow, shell, shield, shred, silver, skewer,
  sleep, sleight, slime, slumber, soot, soul, spite, spore, stash, storage, story, strife, study, stun,
  supply, suspect, takeover, task, theft, tide, time, tower, training, trample, trap, treasure, unity,
  unlock, valor, velocity, verse, vigilance, vitality, void, vortex, vow, voyage, wage, winch, wind, wish`
  .split(',').map((name) => name.trim());

const MAX_COUNTERS = 999;
const MAX_FOUND_COUNTERS = 12; // names listed at once

const counterMenu = document.getElementById('counter-menu');
const counterAmount = document.getElementById('counter-amount');
const counterSearch = document.getElementById('counter-search');
const counterResults = document.getElementById('counter-results');
let counterCard = null; // the card the menu is open for

// ---------- Changing counters ----------

// Shows a card's counters on the playmat.
function showCounters(card) {
  updateBonuses(); // the size showing includes counters
  const box = card.elements.playmat?.querySelector('.counters');
  if (!box) return;
  box.replaceChildren(...Object.entries(card.counters).map(([name, count]) => {
    const counter = document.createElement('div');
    const oval = document.createElement('span');
    oval.className = 'counter-name';
    oval.textContent = name;
    counter.append(oval);
    if (count > 1) counter.append(`\u00d7${count}`);
    return counter;
  }));
  if (card.earthbent) {
    const symbol = document.createElement('img');
    symbol.src = EARTHBEND_IMAGE;
    symbol.alt = 'Earthbent';
    symbol.draggable = false; // so dragging it drags the card
    box.prepend(symbol);
  }
}

function changeCounters(card, name, change) {
  const before = counterCount(card, name);
  const count = clamp(before + change, 0, MAX_COUNTERS);
  if (count) card.counters[name] = count;
  else delete card.counters[name];
  showCounters(card);
  if (count !== before) announce(`${card.name}: ${name} counters ${before} \u2192 ${count}`);
}

function earthbend(card, amount) {
  card.earthbent = true;
  changeCounters(card, '+1/+1', amount);
  announce(`Earthbend ${amount}: ${card.name} is a creature`);
}

// Cards lose their counters when they change zones.
function clearCounters(card) {
  card.counters = {};
  card.earthbent = false;
  showCounters(card);
}

// ---------- Relevant counters ----------

const COUNTER_MENTION = /((?:first|double) strike|[+-]\d+\/[+-]\d+|[a-z]+) counters?\b( (?:on|from) this\b)?/gi;
// Rare cards often have these without the reminder text that names the counter.
const PLUS_KEYWORDS = /\b(?:adapt|bolster|support|fabricate|monstrosity|modular|graft|reinforce|bloodthirst|earthbend|backup) (?:\d|X)|^(?:mentor|training|evolve|renown|riot|outlast|undying|unleash|dethrone)\b/im;
const MINUS_KEYWORDS = /^(?:persist|wither|infect)\b/im;

// The counters a card's text can put on cards. Unless it's about that card
// itself, leaves out the ones it only puts on itself.
function countersFrom(source, isItself) {
  const face = currentFace(source);
  if (!face) return [];
  const text = isItself ? face.text
    : face.text.replace(/[^.\n]*\bthis \w+ enters (?:tapped )?with[^.\n]*/gi, '');
  const names = [...text.matchAll(COUNTER_MENTION)]
    .filter(([, , onThis]) => isItself || !onThis)
    .map(([, name]) => name.toLowerCase());
  if (PLUS_KEYWORDS.test(text)) names.push('+1/+1');
  if (MINUS_KEYWORDS.test(text)) names.push('-1/-1');
  if (isItself && /\bPlaneswalker\b/.test(face.typeLine)) names.push('loyalty');
  return names.filter((name) => COUNTER_NAMES.includes(name)
    && (isItself || !['lore', 'loyalty'].includes(name)));
}

// Maps each relevant counter to the cards it comes from: this card's own first.
function relevantCounters(card) {
  const relevant = new Map();
  for (const source of [card, ...cards.filter((other) => other !== card && isOnBattlefield(other))]) {
    for (const name of countersFrom(source, source === card)) {
      if (!relevant.has(name)) relevant.set(name, new Set());
      relevant.get(name).add(source.name);
    }
  }
  return relevant;
}

// ---------- The menu ----------

function typedCounterAmount() {
  return clamp(Math.floor(Number(counterAmount.value)) || 1, 1, MAX_COUNTERS);
}

function addCounterButton(card, name, sources) {
  const label = sources ? `${name} (${[...sources].join(', ')})` : name;
  return createButton(label, () => {
    changeCounters(card, name, typedCounterAmount());
    closeCounterMenu();
  });
}

// The counters already on the card, with buttons to change them.
function showCurrentCounters(card) {
  const rows = Object.entries(card.counters).map(([name, count]) => {
    const row = document.createElement('p');
    const change = (amount) => {
      changeCounters(card, name, amount);
      showCurrentCounters(card);
    };
    row.append(createButton('\u2212', () => change(-1)), ` ${name}: ${count} `, createButton('+', () => change(1)));
    return row;
  });
  if (card.earthbent) {
    rows.push(createButton('No longer a creature', () => {
      card.earthbent = false;
      showCounters(card);
      announce(`${card.name} is no longer a creature`);
      closeCounterMenu();
    }));
  }
  document.getElementById('counter-current').replaceChildren(...rows);
}

function showRelevantCounters(card) {
  const relevant = relevantCounters(card);
  const buttons = [...relevant].map(([name, sources]) => addCounterButton(card, name, sources));
  const earthbenders = cards.filter((other) => isOnBattlefield(other)
    && /\bearthbend\b/i.test(currentFace(other)?.text));
  if (earthbenders.length && /\bLand\b/.test(currentFace(card)?.typeLine)) {
    const names = [...new Set(earthbenders.map((other) => other.name))].join(', ');
    buttons.unshift(createButton(`Earthbend: +1/+1 and becomes a creature (${names})`, () => {
      earthbend(card, typedCounterAmount());
      closeCounterMenu();
    }));
  }
  document.getElementById('counter-status').textContent = buttons.length
    ? 'From your cards:' : 'None of your cards mention counters. Search for one:';
  document.getElementById('counter-relevant').replaceChildren(...buttons);
  return buttons.length > 0;
}

// Names starting with what was typed come first. A new name can be used too.
function showFoundCounters() {
  const typed = counterSearch.value.trim().toLowerCase().replace(/\s+counters?$/, '');
  if (!typed) {
    counterResults.replaceChildren();
    return;
  }
  const found = COUNTER_NAMES.filter((name) => name.includes(typed))
    .sort((a, b) => b.startsWith(typed) - a.startsWith(typed))
    .slice(0, MAX_FOUND_COUNTERS);
  if (!found.includes(typed)) found.push(typed);
  counterResults.replaceChildren(...found.map((name) => addCounterButton(counterCard, name)));
}

function openCounterMenu(card) {
  closeTokenMenu();
  counterCard = card;
  document.getElementById('counter-title').textContent = `Counters on ${card.name}`;
  counterAmount.value = 1;
  counterSearch.value = '';
  showFoundCounters();
  showCurrentCounters(card);
  const hasRelevant = showRelevantCounters(card);
  placeMenu(counterMenu, card);
  if (!hasRelevant) counterSearch.focus();
}

// Without a card, closes any menu. With one, only that card's menu.
function closeCounterMenu(card = counterCard) {
  if (!counterCard || card !== counterCard) return;
  counterCard = null;
  counterMenu.hidden = true;
}

counterSearch.addEventListener('input', showFoundCounters);
counterSearch.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') counterResults.querySelector('button')?.click();
});
document.getElementById('close-counters').addEventListener('click', () => closeCounterMenu());

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeCounterMenu();
    return;
  }
  if (e.key.toLowerCase() !== 'q' || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.target.matches?.('input, select, textarea') || !gameStarted || mulligan) return;
  e.preventDefault(); // so Q isn't typed into the search box
  if (counterCard) closeCounterMenu();
  else if (!selected) announce('Click a card first, then press Q');
  // Exiled cards can have counters too, such as time counters.
  else if (isOnBattlefield(selected) || selected.pile === 'exile') openCounterMenu(selected);
  else announce('Counters only go on cards in play or in exile');
});
