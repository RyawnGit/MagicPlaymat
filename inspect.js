// The inspect area on the right of the hand window: a large picture of the last
// card clicked, chosen in the Tutor list, or found with its search bar. Nothing here appears
// on the playmat, but a card found with the search bar can be dragged out, as another
// player's. Uses functions from app.js and tokens.js.

let inspected = null; // the card showing: one in the game, or { data } for one searched for
let beforeSearch = null; // what to go back to when the search bar is cleared
let showInspected = () => {}; // draws the picture. Set each time the hand window opens.
let clearInspectSearch = () => {};
let isInspectSearching = () => false; // whether anything is in the search bar

// Shows a card from the game, or nothing with null.
function inspect(card) {
  beforeSearch = card;
  clearInspectSearch();
  inspected = card;
  showInspected();
}

// Shows the card chosen in the Tutor list, unless the search bar is being used. Then it
// shows once that's cleared.
function inspectTutored(data) {
  beforeSearch = { data };
  if (isInspectSearching()) return;
  inspected = beforeSearch;
  showInspected();
}

// The hand window's space for cards, to the left of the inspect area.
function handWidth() {
  return handWindow.innerWidth - handWindow.document.getElementById('inspect').offsetWidth;
}

// ---------- Dragging a card out ----------

// Only cards found with the search bar, as the others are already in the game or the library.
function canDragOut() {
  return Boolean(inspected?.isFound) && gameStarted && !mulligan;
}

// Makes the card under the pointer and hands the drag over to it (see addElement in app.js).
// It isn't cast by dropping it, as that asks how it came instead.
function dragOutFound(e) {
  const offsetX = CARD_WIDTH / 2;
  const offsetY = CARD_HEIGHT / 2;
  const card = createCard(inspected.data, 'hand', e.pageX - offsetX, e.pageY - offsetY, { borrowed: true });
  raise(card);
  card.drag = { pointerId: e.pointerId, offsetX, offsetY, moved: true, withCtrl: true, isNew: true };
  const el = card.elements.hand;
  el.style.zIndex = 1000001; // above the inspect area
  el.classList.add('dragging');
  el.setPointerCapture(e.pointerId);
}

// Letting go over the inspect area puts the card back.
function isOverInspect(e) {
  const point = pointerInside('hand', e, 'hand');
  return Boolean(point) && point.x >= handWidth();
}

// Being given a card isn't the same as it entering, and only casting it costs mana.
function askHowItCame(card) {
  const isSpell = isInstantOrSorcery(currentFace(card));
  const choices = isSpell ? [] : [
    { label: 'It entered the battlefield', run: () => cardsEntered([card]) },
    { label: 'I gained control of it', run: () => startLoyalty(card) },
  ];
  if (spellsOf(card, false).length) {
    choices.push({ label: 'I cast it', run: () => { if (castCard(card, false, 'exile')) cardsEntered([card], true); } });
  }
  cancelUntaps = false;
  announce(`${card.name} is from another player's deck`);
  if (choices.length) showPrompt(card, `${card.name}: how did you get it?`, choices);
}

function setUpInspect(find) {
  const picture = find('inspect-picture');
  const text = find('inspect-text');
  const clearButton = find('inspect-clear');
  const matches = find('inspect-matches');
  let found = [];
  let timer = 0;
  let latest = 0; // so a slow, older search can't replace a newer one

  showInspected = () => {
    updateStackPanel(); // it can add the card showing
    picture.hidden = !inspected;
    drawTextBox(picture, inspected?.data, false, 'xMidYMid meet'); // see textbox.js
    find('inspect-tip').hidden = Boolean(inspected);
    if (!inspected) return;
    const { data, flipped } = inspected;
    picture.src = (flipped && data.backImage) || data.image;
    picture.alt = data.name;
    picture.classList.toggle('can-drag', Boolean(inspected.isFound));
    picture.title = inspected.isFound ? "Drag it out as another player's card" : '';
  };

  // Lists the cards found, or a message in place of them.
  function showMatches(names, isMessage = false) {
    matches.replaceChildren(...names.map((name, i) => {
      const option = matches.ownerDocument.createElement('option');
      option.value = i;
      option.textContent = name;
      return option;
    }));
    matches.disabled = isMessage;
    matches.hidden = !names.length;
  }

  function stopSearch() {
    clearTimeout(timer);
    latest += 1;
    found = [];
    showMatches([]);
  }

  function showMatch() {
    const data = found[matches.selectedIndex];
    if (!data) return;
    inspected = { data, isFound: true };
    showInspected();
  }

  clearInspectSearch = () => {
    stopSearch();
    text.value = '';
    clearButton.disabled = true;
  };
  isInspectSearching = () => text.value.trim() !== '';

  function goBack() {
    inspected = beforeSearch;
    showInspected();
  }
  clearButton.addEventListener('click', () => {
    clearInspectSearch();
    goBack();
    text.focus();
  });

  text.addEventListener('input', () => {
    stopSearch();
    const thisSearch = latest;
    const query = text.value.trim();
    clearButton.disabled = !text.value;
    if (!query) goBack();
    if (query.length < 2) return;
    timer = setTimeout(async () => {
      showMatches(['Searching...'], true);
      try {
        const results = await searchScryfall(query);
        if (thisSearch !== latest) return;
        found = results;
        if (!found.length) {
          showMatches(['No cards found.'], true);
          return;
        }
        showMatches(found.map(({ name }) => name));
        showMatch(); // the best match shows straight away
      } catch (error) {
        if (thisSearch === latest) showMatches([errorMessage(error)], true);
      }
    }, SEARCH_DELAY_MS);
  });
  matches.addEventListener('change', showMatch);

  let pressed = null; // where the picture was pressed, until it's dragged or let go
  picture.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !canDragOut()) return;
    pressed = { x: e.clientX, y: e.clientY };
    picture.setPointerCapture(e.pointerId);
  });
  picture.addEventListener('pointermove', (e) => {
    if (!pressed || Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < CLICK_SLIP) return;
    pressed = null;
    if (canDragOut()) dragOutFound(e);
  });
  for (const type of ['pointerup', 'pointercancel']) {
    picture.addEventListener(type, () => { pressed = null; });
  }

  clearInspectSearch();
  showInspected();
}
