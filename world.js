// The table in the hand window: what matters on each other player's board, like Rhystic Study
// or Yavimaya. Their cards stay off the playmat, but are announced on it. What they do to you is
// in theirs.js, and mana.js for lands, mana and costs.
// Uses functions from app.js, deck.js, inspect.js, stack.js, theirs.js, tokens.js and turns.js.

const TABLE_CARDS = [ // one click to add
  'Rhystic Study', 'Mystic Remora', 'Esper Sentinel', 'Smothering Tithe', 'Orcish Bowmasters',
  'Deafening Silence', 'Rule of Law', 'Drannith Magistrate', 'Grand Abolisher', 'Thalia, Guardian of Thraben',
];

// Each is { data, name, image, foreign, player }. Cleared for each new game.
let worldEffects = [];
let outPlayers = []; // who has lost, so their turn is skipped
let tablePlayer = 1; // who the next card is added for
let showTable = () => {}; // set each time the hand window opens
let openTable = () => {};

function addWorldEffect(data, player = tablePlayer) {
  const source = { data, name: data.name, image: data.image, foreign: true, player };
  worldEffects = [...worldEffects, source];
  updateAnyColor();
  announce(`${players[player]} has ${data.name}`);
  showTable();
  return source;
}

function removeWorldEffect(source) {
  worldEffects = worldEffects.filter((other) => other !== source);
  updateAnyColor();
  announce(`${players[source.player]} no longer has ${source.name}`);
  showTable();
}

function toggleOut(player) {
  const isOut = outPlayers.includes(player);
  outPlayers = isOut ? outPlayers.filter((other) => other !== player) : [...outPlayers, player];
  opponentCount = Math.max(1, players.length - 1 - outPlayers.length); // see triggers.js
  announce(isOut ? `${players[player]} is back in` : `${players[player]} is out of the game`);
  updateTurn(); // also shows the table again
}

function triggerLines(source) {
  return linesOf(source).filter((line) => /\bwhen(?:ever)?\b|\bat the beginning of\b/i.test(line));
}

// For what the app can't see, like something another opponent did.
function addTheirTrigger(source) {
  setStack([...stack, {
    name: source.name, image: source.image, kind: 'Trigger', player: source.player, text: triggerLines(source).join(' '),
  }]);
}

function setUpTable(find) {
  const doc = find('table-panel').ownerDocument;
  const search = find('table-search');
  const choices = find('table-choices');
  const showStatus = (message) => { find('table-status').textContent = message; };
  let timer = 0;
  let latest = 0; // so a slow, older search can't replace a newer one

  function add(data) {
    const source = addWorldEffect(data);
    clearSearch();
    showStatus(isReadByApp(source) ? '' : `${data.name} is listed, but the app can't do what it says.`);
  }

  async function addByName(name) {
    showStatus(`Loading ${name}...`);
    try {
      const [found] = await fetchCollection([{ name }], () => {});
      add(toCard(found));
    } catch (error) {
      showStatus(errorMessage(error));
    }
  }

  function clearSearch() {
    clearTimeout(timer);
    latest += 1;
    search.value = '';
    choices.replaceChildren(...TABLE_CARDS.map((name) => createButton(name, () => addByName(name))));
  }

  search.addEventListener('input', () => {
    clearTimeout(timer);
    latest += 1;
    const thisSearch = latest;
    const query = search.value.trim();
    showStatus('');
    if (!query) clearSearch();
    if (query.length < 2) return;
    timer = setTimeout(async () => {
      showStatus('Searching...');
      try {
        const found = await searchScryfall(query);
        if (thisSearch !== latest) return;
        choices.replaceChildren(...found.map((data) => createButton(data.name, () => add(data))));
        showStatus(found.length ? '' : 'No cards found.');
      } catch (error) {
        if (thisSearch === latest) showStatus(errorMessage(error));
      }
    }, SEARCH_DELAY_MS);
  });

  function createStrip(source) {
    const strip = createPart(doc, 'div', 'table-card');
    const picture = createPart(doc, 'img', '');
    picture.src = source.image ?? source.data.image;
    picture.alt = source.name;
    picture.title = source.name;
    picture.draggable = false;
    picture.addEventListener('click', () => inspect({ data: source.data }));
    strip.append(picture);
    if (triggerLines(source).length) {
      const again = createButton('+', () => addTheirTrigger(source));
      again.title = 'It triggered: put it on the stack';
      strip.append(again);
    }
    const remove = createButton('\u2715', () => removeWorldEffect(source));
    remove.title = "It's gone";
    strip.append(remove);
    return strip;
  }

  function createColumn(player, seat) {
    const column = createPart(doc, 'div', 'table-player');
    const isOut = outPlayers.includes(player);
    column.style.setProperty('--player', PLAYER_COLORS[player]);
    column.classList.toggle('active', player === tablePlayer);
    column.classList.toggle('out', isOut);
    const head = createPart(doc, 'header', '');
    head.append(createPart(doc, 'strong', '', players[player]));
    column.append(head);
    if (!player) {
      column.append(createPart(doc, 'p', '', 'Your seat. Your own cards are on the playmat.'));
      return column;
    }
    const out = createButton(isOut ? 'Back in' : 'Out', () => toggleOut(player));
    out.title = isOut ? 'Give them turns again' : 'They lost, so skip their turns';
    head.append(createButton('Sit here', () => moveSeat(seat)), out);
    column.append(...worldEffects.filter((source) => source.player === player).map(createStrip));
    column.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      tablePlayer = player;
      showTable();
    });
    return column;
  }

  showTable = () => {
    if (find('table-panel').hidden) return;
    find('table-title').textContent = `Add for ${players[tablePlayer]}`;
    find('table-players').replaceChildren(...seatOrder().map(createColumn));
  };
  openTable = (player) => {
    if (player) tablePlayer = player;
    showStatus('');
    clearSearch();
    find('table-panel').hidden = false;
    showTable();
  };
  find('close-table').addEventListener('click', () => { find('table-panel').hidden = true; });
}
