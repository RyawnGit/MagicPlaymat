// The World effects panel in the hand window: other players' cards that affect
// this board, like Yavimaya. They stay off the playmat, but are announced on it.
// Uses functions from app.js, tokens.js and mana.js.

let worldEffects = []; // sources for mana.js, cleared for each new game

function addWorldEffect(data) {
  const source = { data, name: data.name, foreign: true };
  worldEffects.push(source);
  updateAnyColor();
  announce(`World effect: ${data.name}`);
  return source;
}

function removeWorldEffect(source) {
  worldEffects = worldEffects.filter((other) => other !== source);
  updateAnyColor();
  announce(`World effect ended: ${source.name}`);
}

function setUpWorldEffects(find) {
  const text = find('world-text');
  const results = find('world-results');
  const current = find('world-current');
  const addButton = find('add-world');
  const removeButton = find('remove-world');
  const showStatus = (message) => { find('world-status').textContent = message; };
  let found = [];
  let timer = 0;
  let latest = 0; // so a slow, older search can't replace a newer one

  function fill(list, items) {
    list.replaceChildren(...items.map((item, i) => {
      const option = list.ownerDocument.createElement('option');
      option.value = i;
      option.textContent = item.name;
      return option;
    }));
  }

  function updateButtons() {
    addButton.disabled = results.selectedIndex === -1;
    removeButton.disabled = current.selectedIndex === -1;
  }

  function showFound(cardsFound) {
    found = cardsFound;
    fill(results, found);
    results.selectedIndex = found.length ? 0 : -1;
    updateButtons();
  }

  function showCurrent() {
    fill(current, worldEffects);
    current.selectedIndex = -1;
    updateButtons();
  }

  text.addEventListener('input', () => {
    clearTimeout(timer);
    latest += 1;
    const thisSearch = latest;
    const query = text.value.trim();
    showFound([]);
    showStatus('');
    if (query.length < 2) return;
    timer = setTimeout(async () => {
      showStatus('Searching...');
      try {
        const matches = await searchScryfall(query);
        if (thisSearch !== latest) return;
        showFound(matches);
        showStatus(matches.length ? '' : 'No cards found.');
      } catch (error) {
        if (thisSearch === latest) showStatus(errorMessage(error));
      }
    }, SEARCH_DELAY_MS);
  });
  results.addEventListener('change', updateButtons);
  current.addEventListener('change', updateButtons);

  addButton.addEventListener('click', () => {
    const data = found[results.selectedIndex];
    if (!data) return;
    const source = addWorldEffect(data);
    text.value = '';
    showFound([]);
    showCurrent();
    showStatus(hasKnownEffect(source)
      ? `${data.name} now affects your cards.`
      : `${data.name} is listed, but the app can't apply its effect.`);
  });
  removeButton.addEventListener('click', () => {
    const source = worldEffects[current.selectedIndex];
    if (!source) return;
    removeWorldEffect(source);
    showCurrent();
    showStatus('');
  });

  find('open-world').addEventListener('click', () => {
    showStatus('');
    showCurrent();
    find('world-panel').hidden = false;
    text.focus();
  });
  find('close-world').addEventListener('click', () => { find('world-panel').hidden = true; });
}
