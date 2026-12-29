// "What happened": the last things the app did and why, in the hand window's More menu. It's
// private, so it can name what opponents aren't told. Uses functions from app.js and enter.js.

const MAX_LOG = 20;
const LOG_LENGTH = 220; // of each one's text
const CAUSES = {
  enters: 'entered',
  cast: 'was cast',
  attacks: 'attacked',
  dies: 'died',
  leaves: 'left play',
  exiled: 'was exiled',
  tapped: 'was tapped',
  sacrificed: 'was sacrificed',
  discarded: 'was discarded',
  created: 'was created',
  milled: 'was milled',
  intoGraveyard: 'went to the graveyard',
  leavesGraveyard: 'left the graveyard',
};

let happened = []; // newest first, as { text, times }
let showLog = () => {}; // set each time the hand window opens

function logEvent(text) {
  if (happened[0]?.text === text) happened[0].times += 1;
  else happened = [{ text, times: 1 }, ...happened].slice(0, MAX_LOG);
  showLog();
}

// cause is what made it trigger, see events.js.
function logTrigger(card, text, cause) {
  const why = CAUSES[cause?.kind] ? `, as ${cause.card.name} ${CAUSES[cause.kind]}` : '';
  logEvent(`${shownName(card)} triggered${why}: ${shorten(text, LOG_LENGTH)}`);
}

function describePlace(card) {
  if (card.inLibrary) return 'library';
  if (card.pile === 'command') return 'command zone';
  return card.pile ?? (card.zone === 'hand' ? 'hand' : 'playmat');
}

function clearLog() {
  happened = [];
  showLog();
}

function setUpLog(find) {
  const panel = find('log-panel');
  showLog = () => {
    if (panel.hidden) return;
    find('log-list').replaceChildren(...happened.map(({ text, times }) => {
      const row = panel.ownerDocument.createElement('li');
      showWithSymbols(row, text + (times > 1 ? ` \u00d7${times}` : ''));
      return row;
    }));
    if (!happened.length) find('log-list').textContent = 'Nothing yet.';
  };
  find('open-log').addEventListener('click', () => {
    panel.hidden = false;
    showLog();
  });
  find('close-log').addEventListener('click', () => { panel.hidden = true; });
  find('open-shortcuts').addEventListener('click', () => { find('shortcuts-panel').hidden = false; });
  find('close-shortcuts').addEventListener('click', () => { find('shortcuts-panel').hidden = true; });
}
