'use strict';
/* global pup */
const $ = (id) => document.getElementById(id);
const petEl = $('pet'), menu = $('menu'), inputWrap = $('inputWrap'), q = $('q');
const bubble = $('bubble'), bMain = $('bMain'), bOthers = $('bOthers'), bNote = $('bNote');

let settings = { decimals: 2, bubbleTimeout: 8 };
let layout = null;
let pet = null;

// ---------------- animation ----------------
let mood = 'idle', frame = 0, animTimer = null;
function setMood(m) {
  if (!pet) return;
  if (!pet.frames[m]) m = 'idle';
  mood = m; frame = 0;
  clearInterval(animTimer);
  const frames = pet.frames[mood];
  petEl.src = frames[0];
  const fps = Math.max(1, Math.min(30, pet.fps[mood] || 4));
  animTimer = setInterval(() => { frame = (frame + 1) % frames.length; petEl.src = frames[frame]; }, 1000 / fps);
}
pup.onPet((p) => {
  if (!p) return;
  pet = p;
  for (const list of Object.values(p.frames)) for (const src of list) { const i = new Image(); i.src = src; } // preload
  setMood(mood);
});

// ---------------- layout ----------------
function applyLayout() {
  if (!layout) return;
  const { petX, petY, petSize: s } = layout;
  Object.assign(petEl.style, { left: petX + 'px', top: petY + 'px', width: s + 'px', height: s + 'px' });
  Object.assign(menu.style, { left: petX + s / 2 - 110 + 'px', width: '220px', top: (layout.menuBelow ? petY + s + 8 : petY - 42) + 'px' });
  Object.assign(inputWrap.style, { left: petX + s / 2 - 125 + 'px', width: '250px', top: (layout.inputAbove ? petY - 48 : petY + s + 10) + 'px' });
  bubble.classList.toggle('right', layout.bubbleSide === 'right');
  bubble.classList.toggle('left', layout.bubbleSide === 'left');
  if (layout.bubbleSide === 'right') Object.assign(bubble.style, { left: petX + s + 14 + 'px', right: 'auto', top: petY + 6 + 'px' });
  else Object.assign(bubble.style, { left: 'auto', right: window.innerWidth - (petX - 14) + 'px', top: petY + 6 + 'px' });
}
pup.onLayout((l) => { layout = l; applyLayout(); });
window.addEventListener('resize', applyLayout);
pup.onSettings((s) => { settings = { ...settings, ...s }; });

// ---------------- click-through ----------------
let ignoring = true;
function updateHit(x, y) {
  const el = document.elementFromPoint(x, y);
  const hit = !!(el && el.closest('.hit'));
  if (hit === ignoring) { ignoring = !hit; pup.setIgnore(ignoring); }
}
document.addEventListener('mousemove', (e) => { if (!dragging) updateHit(e.clientX, e.clientY); });
document.addEventListener('mouseleave', () => { if (!dragging && !ignoring) { ignoring = true; pup.setIgnore(true); } });

// ---------------- drag vs click on the pet ----------------
let down = null, dragging = false;
petEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  petEl.setPointerCapture(e.pointerId);
  down = { x: e.screenX, y: e.screenY };
});
petEl.addEventListener('pointermove', (e) => {
  if (!down || dragging) return;
  if (Math.hypot(e.screenX - down.x, e.screenY - down.y) > 4) {
    dragging = true; petEl.classList.add('dragging');
    pup.dragStart();
  }
});
function endPointer(e, cancelled) {
  if (!down) return;
  try { petEl.releasePointerCapture(e.pointerId); } catch {}
  const wasDrag = dragging;
  down = null; dragging = false; petEl.classList.remove('dragging');
  if (wasDrag) pup.dragEnd();
  else if (!cancelled) onPetClick();
}
petEl.addEventListener('pointerup', (e) => endPointer(e, false));
petEl.addEventListener('pointercancel', (e) => endPointer(e, true));
petEl.addEventListener('lostpointercapture', (e) => { if (dragging) endPointer(e, true); });

// ---------------- menu / modes ----------------
const shown = (el) => !el.classList.contains('hidden');
const show = (el, on) => el.classList.toggle('hidden', !on);

function onPetClick() {
  if (shown(menu)) { show(menu, false); return; }
  if (shown(inputWrap) && !q.value.trim()) show(inputWrap, false);
  show(menu, true);
}
function openType() {
  show(menu, false);
  show(inputWrap, true);
  pup.focusMe();
  setTimeout(() => { q.focus(); q.select(); }, 30);
}
function openVoice() {
  show(menu, false);
  showInfo('🎤 Voice arrives in Phase 3 — use ✏️ Type for now.');
}
$('btnType').addEventListener('click', openType);
$('btnVoice').addEventListener('click', openVoice);
pup.onMode((m) => (m === 'voice' ? openVoice() : openType()));
pup.onBlur(() => {
  show(menu, false);
  if (!q.value.trim()) show(inputWrap, false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    show(menu, false);
    show(inputWrap, false);
    hideBubble(true);
  }
});

// ---------------- solving ----------------
const history = []; let histIdx = -1; // session history (persisted in Phase 4)
q.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const text = q.value.trim();
    if (!text) return;
    if (history[history.length - 1] !== text) history.push(text);
    if (history.length > 20) history.shift();
    histIdx = -1;
    await runSolve(text);
    q.select();
  } else if (e.key === 'ArrowUp' && history.length) {
    e.preventDefault();
    histIdx = histIdx < 0 ? history.length - 1 : Math.max(0, histIdx - 1);
    q.value = history[histIdx];
  } else if (e.key === 'ArrowDown' && histIdx >= 0) {
    e.preventDefault();
    histIdx = histIdx + 1 >= history.length ? -1 : histIdx + 1;
    q.value = histIdx < 0 ? '' : history[histIdx];
  }
});

async function runSolve(text) {
  setMood('thinking');
  const [res] = await Promise.all([pup.solve(text), new Promise((r) => setTimeout(r, 350))]);
  if (res && res.ok) showResult(res);
  else showError((res && res.error) || "Didn't catch that — try '1500 mm to ft'");
}

// ---------------- bubble ----------------
let bubbleTimer = null, fadeTimer = null, hovering = false;
function valSpan(item, cls) {
  const s = document.createElement('span');
  s.className = 'val' + (cls ? ' ' + cls : '');
  s.textContent = item.text;
  s.title = 'Click to copy ' + item.value;
  s.addEventListener('click', () => copyVal(item.value));
  return s;
}
function showResult(res) {
  bubble.classList.remove('error');
  bMain.replaceChildren(valSpan(res.main));
  bOthers.replaceChildren();
  res.others.forEach((o, i) => {
    if (i) { const sep = document.createElement('span'); sep.className = 'sep'; sep.textContent = '·'; bOthers.append(sep); }
    bOthers.append(valSpan(o));
  });
  setNote('');
  openBubble('answering');
}
function showError(msg) {
  bubble.classList.add('error');
  bMain.textContent = msg;
  bOthers.replaceChildren();
  setNote('');
  openBubble('confused');
}
function showInfo(msg) {
  bubble.classList.add('error');
  bMain.textContent = msg;
  bOthers.replaceChildren();
  setNote('');
  openBubble('idle');
}
function setNote(t, copied) { bNote.textContent = t; bNote.classList.toggle('copied', !!copied); }
function copyVal(v) {
  pup.copy(String(v));
  setNote('Copied ' + v, true);
  armTimer();
}
function openBubble(m) {
  clearTimeout(fadeTimer);
  bubble.classList.remove('fade');
  show(bubble, false); void bubble.offsetWidth; show(bubble, true); // restart pop animation
  setMood(m);
  armTimer();
}
function armTimer() {
  clearTimeout(bubbleTimer);
  if (hovering) return;
  bubbleTimer = setTimeout(() => hideBubble(false), Math.max(2, settings.bubbleTimeout || 8) * 1000);
}
function hideBubble(now) {
  clearTimeout(bubbleTimer); clearTimeout(fadeTimer);
  if (!shown(bubble)) return;
  const done = () => { show(bubble, false); bubble.classList.remove('fade'); setMood('idle'); };
  if (now) return done();
  bubble.classList.add('fade');
  fadeTimer = setTimeout(done, 380);
}
bubble.addEventListener('mouseenter', () => {
  hovering = true; clearTimeout(bubbleTimer); clearTimeout(fadeTimer); bubble.classList.remove('fade');
});
bubble.addEventListener('mouseleave', () => { hovering = false; armTimer(); });
