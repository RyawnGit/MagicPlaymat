// The Graveyard and exile panel in the hand window: every card in each pile, newest first.
// Clicking one shows it in the inspect area, and dragging one out moves it, just like dragging
// it from the playmat. Uses functions from app.js, attach.js and inspect.js.

let updatePiles = () => {}; // set each time the hand window opens
let hidePiles = () => {};
let seePastPiles = () => {}; // shows the hand behind the panel while a card is dragged

// Hands the drag over to the card itself, see addElement in app.js. Letting go over the
// inspect area puts it back.
function dragFromPile(card, e) {
  const offsetX = CARD_WIDTH / 2;
  const offsetY = CARD_HEIGHT / 2;
  raise(card);
  card.drag = { pointerId: e.pointerId, offsetX, offsetY, moved: true, withCtrl: e.ctrlKey, fromPile: true };
  const el = card.elements.hand;
  place(el, e.pageX - offsetX, e.pageY - offsetY, true);
  el.style.zIndex = 1000001; // above the panel
  el.classList.add('dragging');
  el.setPointerCapture(e.pointerId);
  seePastPiles(true);
}

function setUpPiles(find) {
  const panel = find('piles-panel');
  let shown = ''; // which cards, so pictures aren't replaced while being clicked
  let pressed = null; // { card, x, y } until it's dragged or let go

  function createPicture(card) {
    const image = panel.ownerDocument.createElement('img');
    image.src = card.image;
    image.alt = card.name;
    image.title = card.name;
    image.draggable = false;
    image.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !isPlayingTurns() || search || look || shuffling) return;
      pressed = { card, x: e.clientX, y: e.clientY };
      image.setPointerCapture(e.pointerId);
    });
    image.addEventListener('pointermove', (e) => {
      if (!pressed || Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < CLICK_SLIP) return;
      pressed = null;
      if (card.pile && cards.includes(card) && !card.drag) dragFromPile(card, e);
    });
    image.addEventListener('pointerup', () => {
      if (pressed) selectCard(card);
      pressed = null;
    });
    image.addEventListener('pointercancel', () => { pressed = null; });
    return image;
  }

  updatePiles = () => {
    if (panel.hidden) return;
    const piles = ['graveyard', 'exile'].map((pile) => ({
      pile, list: cards.filter((card) => card.pile === pile).sort((a, b) => b.z - a.z),
    }));
    const now = JSON.stringify(piles.map(({ list }) => list.map(({ id, image }) => [id, image])));
    if (now === shown) return;
    shown = now;
    for (const { pile, list } of piles) {
      find(`${pile}-title`).textContent = `${pile === 'graveyard' ? 'Graveyard' : 'Exile'} (${list.length})`;
      find(`${pile}-cards`).replaceChildren(...list.map(createPicture));
    }
  };
  hidePiles = () => {
    panel.classList.remove('see-through');
    panel.hidden = true;
  };
  seePastPiles = (isSeen) => panel.classList.toggle('see-through', isSeen);

  find('open-piles').addEventListener('click', () => {
    if (search || look) return; // those use the same space
    panel.hidden = false;
    shown = '';
    updatePiles();
  });
  find('close-piles').addEventListener('click', hidePiles);
}
