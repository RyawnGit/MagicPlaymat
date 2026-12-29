// The inspect area on the right of the hand window: a large picture of the last
// card clicked, chosen in the Tutor list, or found with its search bar. It's only for reading,
// so nothing here appears on the playmat. Uses functions from app.js and tokens.js.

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
    find('inspect-tip').hidden = Boolean(inspected);
    if (!inspected) return;
    const { data, flipped } = inspected;
    picture.src = (flipped && data.backImage) || data.image;
    picture.alt = data.name;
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
    inspected = { data };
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

  clearInspectSearch();
  showInspected();
}
