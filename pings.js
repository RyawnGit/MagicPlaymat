// Crystal, Inhuman Princess counts how much damage she has dealt to each opponent, not all of
// them together. It's kept if she leaves and comes back, as they've still lost that life. The
// number is in the corner of her art, with streaks of the four elements sweeping around it
// unless Bling is off in Settings.
// Uses functions from app.js.

const PINGS_BY_COLORS = /\bdeals X damage to each opponent, where X is the number of colors that spell is\b/i;

const PINGS_SIZE = 54; // in pixels, like in style.css
const PINGS_DETAIL = 3; // drawn this many times bigger, so it's sharp when OBS zooms in
const DOT_SIZE = 12; // the radius of the dot behind the number

// Each goes around its own tilted circle. lap is in seconds, and backwards if it's negative.
// length is how much of the circle the tail covers. Each layer is a line along it, drawn over
// the one before, as { width, colors, side, wave }. colors go from the head to the tail, side is
// how far it's off the middle, and wave is how much it wobbles.
const STREAKS = [
  { // fire
    radius: 23, tilt: 1.05, turn: 0.5, lap: 3.4, start: 0, length: 0.4,
    layers: [
      { width: 5, colors: ['#ff7a14', '#f03c0c', '#a81406'], side: 0, wave: 0.9 },
      { width: 3, colors: ['#ffc52e', '#ff9414', '#f0500c'], side: 0.3, wave: 1.3 },
      { width: 1.4, colors: ['#fff3b0', '#ffe05a', '#ff9a1f'], side: 0, wave: 0.8 },
    ],
    specks: { color: '#ffb52e', size: 0.55 },
  },
  { // water
    radius: 19, tilt: 0.95, turn: 2.2, lap: -3, start: 0.3, length: 0.44,
    layers: [
      { width: 4.6, colors: ['#2c9cf0', '#1470d6', '#0a3f9c'], side: 0, wave: 0.2 },
      { width: 2, colors: ['#8fe0ff', '#4cc0ff', '#1f86e0'], side: 0.7, wave: 0.5 },
      { width: 0.8, colors: ['#ffffff', '#d4f5ff', '#7fd4ff'], side: 1.2, wave: 0.5 },
    ],
    specks: { color: '#c4f0ff', size: 0.5 },
  },
  { // earth, mostly the rocks
    radius: 21, tilt: 1.2, turn: 1.4, lap: 4.2, start: 0.55, length: 0.36,
    layers: [{ width: 2.6, colors: ['#a5814f', '#80603a', '#54402a'], side: 0, wave: 0.6 }],
    rocks: [2.9, 2.3, 1.9, 1.5, 1.1, 0.8],
  },
  { // wind
    radius: 17, tilt: 0.8, turn: 3, lap: 2.6, start: 0.8, length: 0.46,
    layers: [
      { width: 1.3, colors: ['#ffffff', '#eefaff', '#b9dcea'], side: 0, wave: 0.2 },
      { width: 0.9, colors: ['#ffffff', '#e2f4fb', '#a9cfe0'], side: 1.9, wave: 0.5 },
      { width: 0.8, colors: ['#ffffff', '#e2f4fb', '#a9cfe0'], side: -1.8, wave: 0.5 },
    ],
  },
];

function addPings(card, amount) {
  if (!PINGS_BY_COLORS.test(currentFace(card)?.text)) return;
  card.pings = (card.pings || 0) + amount; // games saved before this have none
  showPings(card);
}

// Keeps the same elements when only the number changes.
function showPings(card) {
  const el = card.elements.playmat;
  if (!el) return;
  let counter = el.querySelector('.pings');
  if (!card.pings || !isOnBattlefield(card)) {
    counter?.remove();
    return;
  }
  if (!counter) {
    counter = document.createElement('div');
    counter.className = 'pings';
    const canvas = document.createElement('canvas');
    canvas.width = PINGS_SIZE * PINGS_DETAIL;
    canvas.height = PINGS_SIZE * PINGS_DETAIL;
    counter.append(canvas, document.createElement('b'));
    el.querySelector('.badge').before(counter); // turns with the card, so it stays on the art
  }
  const number = counter.querySelector('b');
  number.textContent = card.pings;
  number.classList.toggle('long', card.pings > 99);
  startStreaks();
}

// ---------- Drawing ----------

let isDrawingStreaks = false;

// Draws every frame, for as long as a counter is showing. With Bling off, only the dot.
function startStreaks() {
  if (!handOptions.bling) {
    document.querySelectorAll('.pings canvas').forEach((canvas) => drawStreaks(canvas.getContext('2d'), 0, []));
    return;
  }
  if (isDrawingStreaks) return;
  isDrawingStreaks = true;
  const draw = (time) => {
    const canvases = document.querySelectorAll('.pings canvas');
    isDrawingStreaks = handOptions.bling && canvases.length > 0;
    if (!isDrawingStreaks) return;
    canvases.forEach((canvas) => drawStreaks(canvas.getContext('2d'), time / 1000));
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}

// Where part of a streak is, from the middle. z is above 0 in front of the number, up to 1.
function streakPoint({ radius, tilt, turn, lap, start }, seconds, behind) {
  const angle = 2 * Math.PI * (start + seconds / lap - Math.sign(lap) * behind);
  const across = radius * Math.cos(angle);
  const down = radius * Math.sin(angle) * Math.cos(tilt);
  const now = turn + seconds * 0.22; // the circles slowly turn too, so it doesn't repeat
  return {
    x: across * Math.cos(now) - down * Math.sin(now),
    y: across * Math.sin(now) + down * Math.cos(now),
    z: Math.sin(angle) * Math.sin(tilt),
  };
}

// One layer of a streak in short parts, from the tail to the head, as { from, to, width, color }.
function layerParts(streak, { width, colors: [head, middle, tail], side, wave }, seconds) {
  const PARTS = 32;
  const points = Array.from({ length: PARTS + 1 }, (_, i) => {
    const behind = 1 - i / PARTS; // 0 at the head
    const point = streakPoint(streak, seconds, streak.length * behind);
    const distance = Math.hypot(point.x, point.y) || 1;
    // The wobble runs down the tail, and is still at the head.
    const off = (side + wave * Math.sin(behind * 16 - seconds * 11 + side * 3)) * Math.min(1, behind * 5);
    return { x: point.x * (1 + off / distance), y: point.y * (1 + off / distance), z: point.z };
  });
  return points.slice(1).map((to, i) => {
    const nearness = (i + 1) / PARTS; // 1 at the head
    const [color, other, amount] = nearness > 0.6 ? [head, middle, (nearness - 0.6) / 0.4] : [middle, tail, nearness / 0.6];
    return {
      from: points[i],
      to,
      width: width * nearness ** 1.2 * (1 + 0.3 * to.z), // nearer looks bigger
      color: `color-mix(in srgb, ${color} ${Math.round(amount * 100)}%, ${other})`,
    };
  });
}

function drawStreaks(pen, seconds, shown = STREAKS) {
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.clearRect(0, 0, pen.canvas.width, pen.canvas.height);
  pen.setTransform(PINGS_DETAIL, 0, 0, PINGS_DETAIL, pen.canvas.width / 2, pen.canvas.height / 2);
  pen.lineCap = 'round';
  const streaks = shown.map((streak) => ({ streak, layers: streak.layers.map((layer) => layerParts(streak, layer, seconds)) }));
  for (const isFront of [false, true]) {
    if (isFront) drawDot(pen);
    for (const { streak, layers } of streaks) {
      const isShown = ({ z }) => (z > 0) === isFront;
      // A soft shadow under it all, so it shows up on any art.
      pen.shadowColor = 'rgb(0 0 0 / 85%)';
      pen.shadowBlur = 2.2 * PINGS_DETAIL;
      drawParts(pen, layers[0].filter(({ to }) => isShown(to)));
      pen.shadowBlur = 0;
      layers.forEach((parts) => drawParts(pen, parts.filter(({ to }) => isShown(to))));
      if (streak.specks) drawSpecks(pen, streak, seconds, isShown);
      if (streak.rocks) drawRocks(pen, streak, seconds, isShown);
    }
  }
}

function drawParts(pen, parts) {
  for (const { from, to, width, color } of parts) {
    pen.beginPath();
    pen.moveTo(from.x, from.y);
    pen.lineTo(to.x, to.y);
    pen.lineWidth = width;
    pen.strokeStyle = color;
    pen.stroke();
  }
}

// Sparks or drops, drifting away from the tail.
function drawSpecks(pen, streak, seconds, isShown) {
  pen.fillStyle = streak.specks.color;
  for (let i = 0; i < 5; i += 1) {
    const age = (seconds * 0.9 + i / 5) % 1;
    const point = streakPoint(streak, seconds, streak.length * (0.15 + 0.75 * age));
    if (!isShown(point)) continue;
    const away = 1 + ((i % 2 ? 1 : -1) * (1.5 + 2 * age)) / Math.max(8, Math.hypot(point.x, point.y));
    pen.beginPath();
    pen.arc(point.x * away, point.y * away, streak.specks.size * (1.3 - age), 0, 2 * Math.PI);
    pen.fill();
  }
}

// Tumbling stones, the biggest at the head.
function drawRocks(pen, streak, seconds, isShown) {
  const CORNERS = [1, 0.78, 1.05, 0.85, 1, 0.75]; // how far out each one is
  streak.rocks.map((size, i) => ({ size, i, point: streakPoint(streak, seconds, i * 0.055) })).reverse()
    .filter(({ point }) => isShown(point))
    .forEach(({ size, i, point }) => {
      const big = size * (1 + 0.3 * point.z);
      const spin = seconds * (i % 2 ? 1.6 : -1.3) + i * 2;
      pen.beginPath();
      CORNERS.forEach((out, corner) => {
        const angle = spin + (corner / CORNERS.length) * 2 * Math.PI;
        pen.lineTo(point.x + big * out * Math.cos(angle), point.y + big * out * Math.sin(angle));
      });
      pen.closePath();
      const stone = pen.createLinearGradient(point.x - big, point.y - big, point.x + big, point.y + big);
      stone.addColorStop(0, '#d9c3a0');
      stone.addColorStop(0.5, '#94785a');
      stone.addColorStop(1, '#4b3a2b');
      pen.fillStyle = stone;
      pen.fill();
      pen.lineWidth = 0.4;
      pen.strokeStyle = '#33261b';
      pen.stroke();
    });
}

// Yellow with a black diamond between two points, like the belt of her costume. The light comes
// from the top left.
function drawDot(pen) {
  const yellow = pen.createRadialGradient(-4.5, -5, 0.5, 0, 0, DOT_SIZE);
  yellow.addColorStop(0, '#fff6b8');
  yellow.addColorStop(0.4, '#ffe04a');
  yellow.addColorStop(0.8, '#fbc52a');
  yellow.addColorStop(1, '#dc9412');
  pen.save();
  pen.shadowColor = 'rgb(0 0 0 / 80%)';
  pen.shadowBlur = 3 * PINGS_DETAIL;
  pen.shadowOffsetY = PINGS_DETAIL;
  pen.beginPath();
  pen.arc(0, 0, DOT_SIZE, 0, 2 * Math.PI);
  pen.fillStyle = yellow;
  pen.fill();
  pen.restore();

  pen.save();
  pen.clip(); // the circle
  const ACROSS = 7;
  const UP = 10.2;
  // Behind the black shapes, so they look raised.
  pen.shadowColor = 'rgb(90 45 0 / 50%)';
  pen.shadowBlur = 1.5 * PINGS_DETAIL;
  pen.shadowOffsetX = 0.5 * PINGS_DETAIL;
  pen.shadowOffsetY = 0.7 * PINGS_DETAIL;
  for (const side of [-1, 1]) {
    const black = pen.createLinearGradient(0, -7, 0, 7);
    black.addColorStop(0, '#5a5766');
    black.addColorStop(0.45, '#24222a');
    black.addColorStop(1, '#070609');
    fillShape(pen, [[side * (ACROSS + 0.5), 0], [side * 13, -6], [side * 13, 6]], black);
  }
  fillShape(pen, [[0, -UP], [ACROSS, 0], [0, UP], [-ACROSS, 0]], '#1a181f');
  pen.shadowColor = 'transparent';
  // Four sides like a cut stone, lightest towards the light.
  fillShape(pen, [[0, -UP], [0, 0], [-ACROSS, 0]], '#5d5a69');
  fillShape(pen, [[0, -UP], [ACROSS, 0], [0, 0]], '#36333e');
  fillShape(pen, [[-ACROSS, 0], [0, 0], [0, UP]], '#222027');
  fillShape(pen, [[0, 0], [ACROSS, 0], [0, UP]], '#09080b');
  // A shine across the top, and a darker edge around the bottom.
  const shine = pen.createLinearGradient(0, -DOT_SIZE, 0, -1);
  shine.addColorStop(0, 'rgb(255 255 255 / 38%)');
  shine.addColorStop(1, 'rgb(255 255 255 / 0%)');
  pen.beginPath();
  pen.ellipse(-1, -7, 8.5, 4.4, -0.12, 0, 2 * Math.PI);
  pen.fillStyle = shine;
  pen.fill();
  const edge = pen.createRadialGradient(-1.5, -2, DOT_SIZE - 4, 0, 0, DOT_SIZE + 0.5);
  edge.addColorStop(0, 'rgb(60 25 0 / 0%)');
  edge.addColorStop(1, 'rgb(80 35 0 / 38%)');
  pen.fillStyle = edge;
  pen.fillRect(-DOT_SIZE, -DOT_SIZE, 2 * DOT_SIZE, 2 * DOT_SIZE);
  pen.restore();

  pen.beginPath();
  pen.arc(0, 0, DOT_SIZE, 0, 2 * Math.PI);
  pen.lineWidth = 1;
  pen.strokeStyle = '#14110c';
  pen.stroke();
}

function fillShape(pen, corners, color) {
  pen.beginPath();
  corners.forEach(([x, y]) => pen.lineTo(x, y));
  pen.closePath();
  pen.fillStyle = color;
  pen.fill();
}
