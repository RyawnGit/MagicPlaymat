// Looking at the top cards of the library, for abilities like Kinnan's, scry and
// surveil, and drawing cards for abilities. The cards only show in the hand window, and the playmat says how many
// are being looked at. The hand has to be face down first. Uses functions from
// app.js, deck.js and count.js.

const LOOK_PLACES = {
  battlefield: 'Battlefield',
  hand: 'Hand',
  top: 'Top of library',
  bottom: 'Bottom of library',
  graveyard: 'Graveyard',
  exile: 'Exile',
};
const LOOK_Y = 400; // where cards go onto the battlefield

// While looking: { source, name, text, rule, putHandDown, cards, original }. Each card is
// { data, place }, in library order. cards is empty until the hand is down, and
// original keeps the order they were in.
let look = null;
let showLook = null; // draws the panel. Set each time the hand window opens.

// Reads an ability's text. Returns null if it doesn't look at your library.
function readLookRule(fullText, card) {
  const text = fullText.replace(/\([^)]*\)/g, '');
  const top = text.match(/\blook at the top (?:(\w+) )?cards? of your library\b/i);
  const keyword = text.match(/\b(scry|surveil) (\d+|X)\b/i);
  if (!top && !keyword) return null;

  const word = (top ? top[1] ?? 'one' : keyword[2]).toLowerCase();
  const known = NUMBER_WORDS[word] ?? (/^\d+$/.test(word) ? Number(word) : null);
  const formula = text.match(/\bwhere X is [^.]+/i)?.[0];
  const counted = known === null && formula ? countAmount(formula, card, null, currentBoard()) : null;
  const rule = {
    amount: known ?? counted?.amount ?? 1,
    isGuess: known === null && (!counted || counted.isGuess),
  };
  if (!top) {
    const pick = keyword[1].toLowerCase() === 'scry' ? 'bottom' : 'graveyard';
    return { ...rule, pick, rest: 'top' };
  }

  // What happens to the chosen cards, then to the others.
  const rest = text.match(/\b(?:the rest|the other)\b[^.]*?\b(bottom|graveyard|top|hand)\b/i)?.[1].toLowerCase() ?? 'top';
  const chosen = text.replace(/\b(?:put )?(?:the rest|the other)\b[^.]*/gi, '');
  let pick = rest;
  if (/\bonto the battlefield\b|\bcast\b/i.test(chosen)) pick = 'battlefield';
  else if (/\binto your hand\b/i.test(chosen)) pick = 'hand';
  else if (/\bexile\b/i.test(chosen)) pick = 'exile';

  const phrase = chosen.match(/\b(?:put|reveal|cast|exile) ((?:an?|up to \w+|any number of|one|two) [^.]*?\bcards?\b[^.]*?) from among them/i);
  const found = phrase && readRequirements([phrase[1].replace(/\b(non-?\w+), (?=non)/gi, '$1 ')]);
  return {
    ...rule,
    pick,
    rest,
    canFind: found?.isLimited ? found.canFind : null,
    unclear: found?.unclear || [],
    isRandom: /\brandom order\b/i.test(text),
    isRevealed: /\breveal\b/i.test(text),
    entersTapped: /\bonto the battlefield tapped\b/i.test(text),
  };
}

// ---------- Looking ----------

function startLook(card, text, rule) {
  if (!library.length) {
    announce('The library is empty');
    return;
  }
  look = { source: card, name: card.name, text, rule, putHandDown: false, cards: [], original: [] };
  handWindow.document.querySelectorAll('.panel').forEach((panel) => { panel.hidden = true; });
  if (rule.isGuess) { // ask how many first
    showNotice('About to look at the library', card.name, 0);
    showLook();
  } else {
    takeLookCards(rule.amount);
  }
  handWindow.focus();
}

// Picks up all the cards at once. Any hand goes face down on the playmat first.
function takeLookCards(amount) {
  if (handCards().length) {
    putHandDown();
    look.putHandDown = true;
  }
  const count = clamp(amount, 1, library.length);
  look.original = library.splice(0, count);
  look.cards = look.original.map((data) => ({ data, place: look.rule.rest }));
  updateLibrary();
  showNotice(count === 1 ? 'Looking at the top card' : `Looking at the top ${count}`, look.name, count, true);
  showLook();
}

function closeLook() {
  look = null;
  bottomArea.hidden = true;
  searchNotice.hidden = true;
  if (handWindow) handWindow.document.getElementById('look-panel').hidden = true;
}

// Stops without doing anything, such as when the hand window is closed.
function cancelLook() {
  if (!look) return;
  library.unshift(...look.original);
  closeLook();
  updateLibrary();
  announce('Stopped looking at the library');
}

// Puts every card where it was chosen to go, and tells opponents.
function finishLook() {
  const { source, name, text, rule, cards: seen, putHandDown: wasPutDown } = look;
  const goingTo = (place) => seen.filter((entry) => entry.place === place).map(({ data }) => data);
  closeLook();
  if (goingTo('bottom').length) slideUnderLibrary(goingTo('bottom').length);

  const entered = goingTo('battlefield').map((data) =>
    createCard(data, 'playmat', freeSpot(LOOK_Y), LOOK_Y, { tapped: Boolean(rule.entersTapped) }));
  for (const pile of ['graveyard', 'exile']) {
    const moved = goingTo(pile).map((data) => createCard(data, 'playmat', spots[pile].x, spots[pile].y, { pile }));
    if (pile === 'graveyard') moved.forEach((card) => cardIntoGraveyard(card, true)); // see events.js
  }
  addToHand(goingTo('hand'));
  const bottom = goingTo('bottom');
  library = [...goingTo('top'), ...library, ...(rule.isRandom ? shuffle(bottom) : bottom)];
  updateLibrary();
  if (wasPutDown) pickHandUp();
  updateLabels();

  // Cards that go somewhere everyone can see are named. Others are only counted.
  const results = Object.keys(LOOK_PLACES).flatMap((place) => {
    const going = goingTo(place);
    if (!going.length) return [];
    const isPublic = ['battlefield', 'graveyard', 'exile'].includes(place) || (place === 'hand' && rule.isRevealed);
    return [`${isPublic ? going.map((data) => data.name).join(', ') : going.length} to ${LOOK_PLACES[place].toLowerCase()}`];
  });
  announce(`${name}: ${results.join('. ')}`, 5000);
  // Either "put it onto the battlefield" or "you may cast it"
  cardsEntered(entered, false, /\bonto the battlefield\b/i.test(text) ? null : 'library');
  const drawRule = readDrawRule(text, source); // like "Scry 1, then draw a card"
  if (drawRule) offerDraw(source, drawRule);
}

// ---------- The bottom of the library ----------

// A pile beside the library, for cards that will go under it.
const bottomArea = document.createElement('div');
bottomArea.id = 'bottom-area';
bottomArea.className = 'zone';
bottomArea.hidden = true;
document.getElementById('playmat').append(bottomArea);

// A stack of face-down cards with how many there are on top.
function createStack(count) {
  const stack = document.createElement('div');
  stack.className = 'card-stack';
  for (let i = 0; i < Math.min(count, 7); i++) {
    const back = document.createElement('div');
    back.className = 'back';
    back.style.translate = `${i * 3}px ${-i * 3}px`;
    stack.append(back);
  }
  const number = document.createElement('span');
  number.className = 'stack-number';
  number.textContent = count;
  stack.append(number);
  return stack;
}

// Opponents see how many cards are going to the bottom as they're chosen.
function showBottomArea(count) {
  const isLeft = spots.library.x < PLAYMAT_WIDTH / 2;
  bottomArea.style.left = `${spots.library.x + (isLeft ? 1 : -1) * (CARD_WIDTH + 34)}px`;
  bottomArea.style.top = `${spots.library.y}px`;
  const label = document.createElement('span');
  label.className = 'zone-label';
  label.textContent = 'To the bottom';
  bottomArea.replaceChildren(...(count ? [createStack(count)] : []), label);
  bottomArea.hidden = false;
}

// Shows the pile going from its area to under the library.
function slideUnderLibrary(count) {
  const stack = createStack(count);
  playmat.append(stack);
  const { x, y } = spots.library;
  const from = `translate(${parseFloat(bottomArea.style.left)}px, ${y}px)`;
  stack.animate([
    { transform: from },
    { transform: from, offset: 0.4 },
    { transform: `translate(${x}px, ${y}px)`, opacity: 1, offset: 0.9 },
    { transform: `translate(${x}px, ${y}px)`, opacity: 0 },
  ], { duration: 1000, easing: 'ease-in-out' }).finished.finally(() => stack.remove());
}

// ---------- Drawing ----------

// Reads "Draw three cards." Returns null if the ability doesn't draw for you.
// amount is null if the app can't tell. isSure means it always happens first.
function readDrawRule(fullText, card) {
  const text = fullText
    .replace(/\([^)]*\)|"[^"]*"/g, '')
    .replace(/(?:^|(?<=\.\s))(?:when|whenever|at the beginning)\b[^.]*\.?/gi, ''); // later effects
  const match = text.match(/\b(?:draw|each player draws) (?:(\w+|that many) )?cards?\b(?! (?:step|this))/i);
  if (!match) return null;
  if (/^ at the beginning\b/i.test(text.slice(match.index + match[0].length))) return null; // later, like Mishra's Bauble
  const word = match[1]?.toLowerCase();
  const formula = text.match(/\bwhere X is [^.]+/i)?.[0];
  let amount = NUMBER_WORDS[word] ?? (/^\d+$/.test(word) ? Number(word) : null);
  if (amount === null && word === 'x' && formula) {
    const counted = countAmount(formula, card, null, currentBoard());
    if (counted && !counted.isGuess) amount = counted.amount;
  }
  return { amount, isSure: amount !== null && match.index === 0 };
}

// Draws straight away when that's all the ability can mean, or asks first. message
// is how the announcement starts.
function offerDraw(card, rule, message = `${card.name}: drew`) {
  if (rule.isSure) {
    drawCards(message, rule.amount);
    return;
  }
  cancelUntaps = false;
  const isKnown = rule.amount !== null;
  showPrompt(card, `${card.name}: draw now?`, [{
    label: isKnown ? `Draw ${rule.amount}` : 'Draw',
    run: (typed) => drawCards(message, isKnown ? rule.amount : typed),
  }], isKnown ? null : 1);
}

// Whether cards can't be drawn right now, telling the player why.
function isLibraryBusy() {
  if (handWindow && !look && !search && !shuffling) return false;
  announce(handWindow ? 'Finish with the library first' : 'Open the hand window first');
  return true;
}

// Draws every card at once. The playmat shows them going to the hand, with how many.
function drawCards(message, amount) {
  if (isLibraryBusy()) return;
  const drawn = library.splice(0, amount);
  if (drawn.length) {
    addToHand(drawn);
    updateLibrary();
    updateLabels();

    const stack = createStack(drawn.length);
    playmat.append(stack);
    const from = `translate(${spots.library.x}px, ${spots.library.y}px)`;
    const to = `translate(${(PLAYMAT_WIDTH - CARD_WIDTH) / 2}px, 460px)`;
    stack.animate([
      { transform: from },
      { transform: to, offset: 0.35 },
      { transform: to, opacity: 1, offset: 0.85 },
      { transform: `translate(${(PLAYMAT_WIDTH - CARD_WIDTH) / 2}px, 640px)`, opacity: 0 },
    ], { duration: 2000, easing: 'ease-in-out' }).finished.finally(() => stack.remove());
  }
  announce(`${message} ${drawn.length} card${drawn.length === 1 ? '' : 's'}`
    + (drawn.length < amount ? ', and the library is empty' : ''));
  cardsDrawn(drawn.length); // see events.js
}

// ---------- The panel in the hand window ----------

function setUpLook(find) {
  const doc = find('look-panel').ownerDocument;
  const amount = find('look-amount');

  function createLookCard(entry, index) {
    const { rule } = look;
    const box = doc.createElement('div');
    box.className = 'look-card';
    box.classList.toggle('eligible', Boolean(rule.canFind?.(entry.data)));
    box.classList.toggle('chosen', entry.place !== rule.rest);

    const image = doc.createElement('img');
    image.src = entry.data.image;
    image.alt = entry.data.name;
    image.title = entry.data.name;
    image.addEventListener('click', () => {
      entry.place = entry.place === rule.rest ? rule.pick : rule.rest;
      showLook();
    });

    const select = doc.createElement('select');
    select.setAttribute('aria-label', `Where ${entry.data.name} goes`);
    for (const [place, label] of Object.entries(LOOK_PLACES)) {
      const option = doc.createElement('option');
      option.value = place;
      option.textContent = label;
      option.selected = place === entry.place;
      select.append(option);
    }
    select.addEventListener('change', () => {
      entry.place = select.value;
      showLook();
    });

    const moveButton = createButton('\u2190 Move left', () => {
      const list = look.cards;
      [list[index - 1], list[index]] = [list[index], list[index - 1]];
      showLook();
    });
    moveButton.disabled = index === 0;
    box.append(image, select, moveButton);
    return box;
  }

  showLook = () => {
    const { name, text, rule } = look;
    const isLooking = look.cards.length > 0;
    find('look-title').textContent = name;
    find('look-text').textContent = text;
    find('look-start').hidden = isLooking;
    find('look-finish').hidden = !isLooking;
    if (!isLooking) amount.value = rule.amount;

    const tips = [];
    if (isLooking && rule.pick !== rule.rest) {
      tips.push(`Click a card to choose it: ${LOOK_PLACES[rule.pick].toLowerCase()}.`);
    }
    if (isLooking) tips.push('Further left is higher in the library.');
    if (rule.canFind) tips.push('Cards with a green border can be chosen.');
    if (rule.unclear?.length) tips.push(`Check this part yourself: ${rule.unclear.join('; ')}.`);
    find('look-tip').textContent = tips.join(' ');
    find('look-cards').replaceChildren(...look.cards.map(createLookCard));
    find('look-panel').hidden = false;
    const toBottom = look.cards.filter(({ place }) => place === 'bottom').length;
    if (isLooking && [rule.rest, rule.pick].includes('bottom') || toBottom) showBottomArea(toBottom);
    else bottomArea.hidden = true;
  };

  find('start-look').addEventListener('click', () => {
    if (look && !look.cards.length) takeLookCards(Math.floor(Number(amount.value)) || 1);
  });
  find('cancel-look').addEventListener('click', cancelLook);
  find('finish-look').addEventListener('click', finishLook);
}
