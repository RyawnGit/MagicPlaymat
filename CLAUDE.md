# MTG Playmat for SpellTable

A Magic: The Gathering playmat, captured by OBS and sent to SpellTable as the camera feed.

## Tech
- Plain HTML, CSS and JS. No frameworks, no build step. New JS files go in the list at the end of index.html, which loads fresh copies on every refresh. Card images come from Scryfall.
  Must work by opening index.html as a local file, with no server. Buttons and boxes share one look: `ui-style` in index.html (dark grey, one blue highlight).

## Layout
- Two windows. Cards can be dragged between them. Each saved deck keeps its own look.
- Playmat window (index.html): the playmat is exactly 1280x720. This is what OBS shows.
- Hand window: opened by the playmat page. Private: its hand cards and import panel
  must never appear on the playmat. Also lists other players' effects, builds the stack (only when needed), and shows the last card clicked, or any card searched for, on its right. A searched card can be dragged out as another player's: marked Borrowed, and asking how it came.

## Interaction
- No game action happens in private: the playmat must show that it happened.
  Hidden information (hand cards, tutored card names) still stays hidden, but any
  card in the hand window counts as seen by the player.
- Cards move only by dragging. Near a pile (command zone for commanders,
  graveyard, exile) they snap into place. Double-click only taps or untaps.
  Ctrl + double-click only flips a double-faced card to its other face.
- A single click only selects a card, for the next library search, A, T or Q. A uses its ability, tapping it if needed, or from the hand (cycling, channel, Elvish Spirit Guide), asking only in the hand window. Holding H while using an ability (by A, T or tapping) pays its costs, then puts it on the stack until it's resolved. Mana abilities never wait.
  Emiel, Ephemerate etc. ask what to exile, and it comes back in the same place as if it was new, so its enter abilities happen again.
- T opens the selected card's menu: use its abilities, make its tokens, copy it, or find any card to
  become or take. Off the playmat, tokens and taken cards vanish and copies revert.
  Q adds counters: ones your cards mention first, then a search. On cards they show as the symbol Magic Online uses (counter-symbols.js), with the name on hover. +1/+1 and ones without a symbol stay as words. Mana counts them. Soulbond asks for a creature to pair when either enters, and gives both its ability. Agatha's Soul Cauldron asks what to exile, and creatures with +1/+1 counters get those cards' abilities. Chrome Mox asks for a hand card to be dragged to exile, and only adds that card's colours. Marvin has the activated abilities of your other creatures. Planeswalkers enter with their loyalty, and A or T uses their abilities, which change it. At 0 a reminder says to drag it to the graveyard. A second use since Next turn asks first, and Doubling Season, Hardened Scales etc. add to counters the app places, but not ones added by hand with Q. Classes only have the abilities up to their level, which A or T gains. Modular asks where its counters go.
- Turn steps, dying, leaving, attacking, tapping, sacrificing, discarding and drawing trigger your cards too (events.js). Tapping a creature in Combat is an attack (before turn 1 it asks). Next turn stops at the End step first if something happens there. Dragging a card to the graveyard asks if it was sacrificed only when a card in play cares. What the app can't see, like opponents' actions (Rhystic Study), has an "It triggered" button in the T menu. Yarok, Harmonic Prodigy etc. make triggers happen again.
- Token copies (Kiki-Jiki) ask what to copy, and go at the end step if they say so. Chatterfang, Doubling Season etc. add to tokens an effect makes, but not ones made by hand with T (copies.js).
- Dragging a card from the graveyard, exile or a revealed library top onto the playmat asks how it's played, if there's a way (flashback, Underworld Breach, Bolas's Citadel), unless Ctrl is held. Cards exiled to be played (Prosper) wait on the playmat, marked Exiled, until their time ends (zones.js).
- Sagas get lore counters as they enter and at Main 1, do each chapter, then are sacrificed. Level up adds a level, and cards only have the abilities and size of their level (sagas.js).
- Tapping any card adds its mana: own, granted, counted (Gaea's Cradle) or extra (Kinnan), and pays its costs. Without enough mana, any cost waits while you tap cards for it.
  It's sacrificed only if the ability says so. Mana empties each phase, unless kept. Mana with limits (Food Chain) floats under its card.
  Abilities ask how to pay, less any reductions (Training Grounds). Clicking a playmat mana symbol spends 1.
- Zones can be dragged until "Start game" is clicked, then they're locked. "Restart game" (More menu) asks first, then deals a new hand from the same deck.
- "Undo" (hand window, or Ctrl + Z in either window) takes back the last action, up to 30, and the playmat says so. The game is saved in the browser after every action, so "Continue last game" (Start game box) carries on after a refresh. Triggers still waiting on the stack are read again from their words; anything else waiting becomes a reminder. New game state must be added to `captureGame` and `restoreGame` (undo.js), or neither will bring it back.
- The T menu can turn off a card's triggers, for every card with that name until the game ends, in case the app reads one wrongly. It then shows "Triggers off".
- Milling happens by itself, for effects and costs (mill.js). "Target player" asks who mills, as opponents mill their own.
- The hand window lists the graveyard and exile (Library menu), what just happened and why, and the shortcuts (More menu). Keep the Shortcuts panel in index.html up to date.
- Dragging a hand card or commander (plus tax) onto the playmat casts it, paying its printed cost (or asking about other costs, like Force of Will's or overload, and extra ones, like kicker), unless Ctrl is held. Then rituals add their mana, tutors open the search (listing only cards they can find, with X and other limits counted, and graveyard ones marked if it can search there too, like Finale of Devastation, while "Other effect" lists every card), and spells that untap, draw, look, make tokens, add counters or return cards do it. So do abilities. Lands enter tapped when they say so, checking your lands or asking. Untap abilities ask what to untap. Enter abilities (draw, look, counters, tokens, copies etc.) start by themselves, cast or not (but "if you cast it" is checked), and any the app can't do show as a reminder. Cards already in play trigger too, when others enter (Impact Tremors) or are cast (Crystal), and damage to opponents triggers Auras like Curiosity, including abilities given in quotes (Snake Umbra). special-cards.md lists the cards each rule reads. "Your second spell each turn" counts since Next turn. A card's own bonus "for each..." of your cards (Sisay) shows on it, always up to date, with the size it makes, and counts as its power. For combat damage, use the T menu. Casting a spell that triggers anything fills a small stack on the playmat, with the spell under its triggers. Several different triggers at once wait there too. Damage asks how many triggers (one for each opponent hit) go onto it. It shows only the top of each card, with the text on hover, to cover little of the board. Pop-up boxes never cover each other (boxes.js). It has buttons to order and resolve them, and only triggers that happened at the same time can swap places. By the rules, each paragraph of a card (Jeskai Ascendancy) is its own trigger. Buttons also deal 7 cards, mulligan (first free) and bottom the extra cards. New
  control buttons go in the hand window, in one of its menus unless used all the time. "Next turn" untaps all but Mana Vault etc. Arrow keys, or clicking the turn display, change phase; going back restores mana.
- No clicks or keyboard shortcuts that move cards. The only exceptions are these
  hand window controls: "Keep hand straight" (a tick box: always tidies the hand only, or never) with "Separate lands" (stacks its lands by name), "Straighten board" (fixed rows by type, with extra creatures in a second row and the rest on its right; tapped cards stay tapped), "Tutor" (puts
  the chosen library card face down on the playmat) and "Put hand down" /
  "Pick hand up" (the whole hand), "Finish" when looking at top cards (the playmat shows the look, and the hand goes face down first), plus "Attach" on Auras and Equipment (goes to the selected card, though dropping one on a creature attaches it too), and swapping Gilded Drake etc. (it peeks in upside down at the top), and exiling the card chosen for the Cauldron, "Undo", and dragging a card out of the graveyard and exile list.
- The playmat has depth: a shadow under each card (`--lift` in style.css), light in the middle, a stitched edge, pressed-in zones with the same stitching (no other outlines), and a library as thick as the cards left. A pile only has one shadow, from its zone. These go over each deck's own colour or picture.
- Library cards stay face down over the playmat. Scrolling the mouse wheel over the library sets how many cards dragging its top card to the hand draws. Holding Ctrl while dragging the top card onto it reveals the card there, and moving it again makes it enter. Tutored cards do until "Reveal", unless the card says they enter the battlefield.
## Working rules
- Every push to GitHub adds 1 to the last digits of `#version` (index.html), in the same commit: v0.00011, then v0.00012. It shows in the playmat's top right corner, so the user can tell which push is running.
- Do only the stage the user asks for, with no later features. Keep usable code.
- No subagents. No browser testing; the user tests manually. Keep replies short.
