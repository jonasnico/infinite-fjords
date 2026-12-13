import { drawTile, PAPER, TILE_WIDTH, SCENE_HEIGHT } from './landscape.js';
import { regionAt } from './terrain.js';

const canvas = document.querySelector('#landscape');
const ctx = canvas.getContext('2d');
const status = document.querySelector('#status');
const distanceEl = document.querySelector('#distance');
const placeNameEl = document.querySelector('#place-name');
const params = new URLSearchParams(location.search);
const initialSeed = Number(params.get('seed'));
let seed = params.has('seed') && Number.isSafeInteger(initialSeed) && initialSeed >= 0 && initialSeed <= 0x7fffffff
  ? initialSeed : randomSeed();
let position = Number(params.get('x')) || 0;
position = Math.max(-1e8, Math.min(1e8, position));
let width = 0;
let height = 0;
let scale = 1;
let tileScale = 2;
let frame = 0;
let urlTimer;
let statusTimer;
let prefetchHandle = 0;
let drag;
let velocity = 0;
let lastFrameTime = 0;
let lastDirection = 1;
let lastDistance = '';
let lastPlaceName = '';
const cache = new Map();
const MAX_TILES = 10;

function randomSeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
}

function notify(message) {
  clearTimeout(statusTimer);
  status.textContent = message;
  statusTimer = setTimeout(() => { status.textContent = ''; }, 5500);
}

function persist() {
  const url = new URL(location.href);
  url.searchParams.set('seed', seed);
  url.searchParams.set('x', Math.round(position));
  history.replaceState(null, '', url);
}

function schedulePersist() {
  clearTimeout(urlTimer);
  urlTimer = setTimeout(persist, 250);
}

function tileAt(index) {
  if (cache.has(index)) {
    const tile = cache.get(index);
    cache.delete(index);
    cache.set(index, tile);
    return tile;
  }
  const tile = document.createElement('canvas');
  tile.width = Math.round(TILE_WIDTH * tileScale);
  tile.height = Math.round(SCENE_HEIGHT * tileScale);
  const tileContext = tile.getContext('2d');
  tileContext.scale(tileScale, tileScale);
  drawTile(tileContext, index, seed);
  cache.set(index, tile);
  if (cache.size > MAX_TILES) cache.delete(cache.keys().next().value);
  return tile;
}

function cancelPrefetch() {
  if (!prefetchHandle) return;
  if (typeof cancelIdleCallback === 'function') cancelIdleCallback(prefetchHandle);
  else clearTimeout(prefetchHandle);
  prefetchHandle = 0;
}

function schedulePrefetch(first, last) {
  if (prefetchHandle) return;
  const candidates = lastDirection >= 0
    ? [last + 1, first - 1, last + 2]
    : [first - 1, last + 1, first - 2];
  const next = candidates.find(index => !cache.has(index));
  if (next === undefined) return;
  const run = () => {
    prefetchHandle = 0;
    if (!cache.has(next)) tileAt(next);
  };
  prefetchHandle = typeof requestIdleCallback === 'function'
    ? requestIdleCallback(run, { timeout: 120 })
    : setTimeout(run, 16);
}

function render(now = performance.now()) {
  frame = 0;
  if (velocity !== 0) {
    const dt = Math.min(Math.max(now - lastFrameTime, 0), 50);
    lastFrameTime = now;
    position = Math.max(-1e8, Math.min(1e8, position + velocity * dt));
    lastDirection = velocity >= 0 ? 1 : -1;
    velocity *= Math.exp(-dt / 325);
    if (Math.abs(velocity) < 0.02 || position === -1e8 || position === 1e8) {
      velocity = 0;
      schedulePersist();
    } else {
      scheduleRender();
    }
  }
  const dpr = canvas.width / width;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);
  scale = Math.max(height / SCENE_HEIGHT, .62);
  const offsetY = (height - SCENE_HEIGHT * scale) * .40;
  const first = Math.floor(position / TILE_WIDTH);
  const last = Math.floor((position + width / scale) / TILE_WIDTH);
  for (let i = first; i <= last; i++) {
    const left = (i * TILE_WIDTH - position) * scale;
    const right = ((i + 1) * TILE_WIDTH - position) * scale;
    ctx.drawImage(tileAt(i), left, offsetY, right - left + .3, SCENE_HEIGHT * scale);
  }
  const kilometers = Math.round(position / 160) / 10;
  const distanceText = `${kilometers.toFixed(1)} km`;
  if (distanceText !== lastDistance) {
    lastDistance = distanceText;
    distanceEl.textContent = distanceText;
  }
  const placeText = regionAt(position + width / scale / 2, seed).label;
  if (placeText !== lastPlaceName) {
    lastPlaceName = placeText;
    placeNameEl.textContent = placeText;
  }
  schedulePrefetch(first, last);
}

function scheduleRender() {
  if (!frame) frame = requestAnimationFrame(render);
}

function move(delta, shouldPersist = true) {
  if (delta !== 0) lastDirection = delta > 0 ? 1 : -1;
  position = Math.max(-1e8, Math.min(1e8, position + delta));
  scheduleRender();
  if (shouldPersist) schedulePersist();
}

function resize() {
  width = canvas.clientWidth || window.innerWidth;
  height = canvas.clientHeight || window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  scale = Math.max(height / SCENE_HEIGHT, .62);
  const nextTileScale = Math.min(2, Math.max(1, Math.ceil(scale * dpr * 2) / 2));
  if (nextTileScale !== tileScale) {
    tileScale = nextTileScale;
    cache.clear();
    cancelPrefetch();
  }
  scheduleRender();
}

canvas.addEventListener('pointerdown', event => {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  velocity = 0;
  drag = { id: event.pointerId, x: event.clientX, t: performance.now(), vx: 0 };
  canvas.setPointerCapture(event.pointerId);
  canvas.classList.add('dragging');
  if (event.pointerType !== 'touch') canvas.focus({ preventScroll: true });
});
canvas.addEventListener('pointermove', event => {
  if (!drag || drag.id !== event.pointerId) return;
  const now = performance.now();
  const dx = drag.x - event.clientX;
  const dt = now - drag.t;
  if (dx !== 0) {
    const worldDelta = dx / scale;
    move(worldDelta, false);
    if (dt > 0) {
      const instantVx = worldDelta / Math.max(dt, 4);
      drag.vx = drag.vx * .4 + instantVx * .6;
    }
    drag.x = event.clientX;
    drag.t = now;
  }
});
function endDrag(event) {
  if (!drag || drag.id !== event.pointerId) return;
  const idle = performance.now() - drag.t;
  const vx = drag.vx;
  drag = undefined;
  canvas.classList.remove('dragging');
  if (event.type === 'pointerup' && idle < 100 && Math.abs(vx) > 0.08) {
    velocity = Math.max(-6, Math.min(6, vx));
    lastFrameTime = performance.now();
    scheduleRender();
  } else {
    schedulePersist();
  }
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('lostpointercapture', endDrag);
canvas.addEventListener('wheel', event => {
  if (event.ctrlKey) return;
  event.preventDefault();
  velocity = 0;
  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? width : 1;
  move(delta * unit / scale);
}, { passive: false });

document.querySelector('#go-left').addEventListener('click', () => { velocity = 0; move(-width * .6 / scale); });
document.querySelector('#go-right').addEventListener('click', () => { velocity = 0; move(width * .6 / scale); });
document.querySelector('#new-landscape').addEventListener('click', () => {
  velocity = 0;
  seed = randomSeed();
  position = 0;
  cache.clear();
  cancelPrefetch();
  persist();
  scheduleRender();
});

const about = document.querySelector('#about');
document.querySelector('#about-open').addEventListener('click', () => about.showModal());
document.querySelector('#about-close').addEventListener('click', () => about.close());
about.addEventListener('click', event => {
  const box = about.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) about.close();
});
document.addEventListener('keydown', event => {
  if (about.open || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    velocity = 0;
    move((event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 360 : 90));
  } else if (event.key === 'Home') {
    event.preventDefault();
    velocity = 0;
    move(-position);
  }
});

document.querySelector('#save').addEventListener('click', async () => {
  try {
    if (frame) {
      cancelAnimationFrame(frame);
      render();
    }
    const blob = await new Promise((resolve, reject) => canvas.toBlob(
      result => result ? resolve(result) : reject(new Error('The browser could not encode the drawing.')),
      'image/png',
    ));
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `infinite-fjords-${seed}-${Math.round(position)}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    notify('Download started.');
  } catch (error) {
    console.error('Drawing export failed:', error);
    notify('Could not save the drawing. Try again or take a screenshot.');
  }
});
window.addEventListener('resize', resize);
persist();
resize();
