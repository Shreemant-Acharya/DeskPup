'use strict';
/* global pup */
const $ = (id) => document.getElementById(id);
const petEl = $('pet'), menu = $('menu'), inputWrap = $('inputWrap'), q = $('q'), snipsEl = $('snips');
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
  // Above the pet the box is anchored by its bottom edge so the snip thumbnails grow upward, away from the pet.
  Object.assign(inputWrap.style, { left: petX + s / 2 - 125 + 'px', width: '250px' },
    layout.inputAbove ? { top: 'auto', bottom: window.innerHeight - (petY - 10) + 'px' } : { top: petY + s + 10 + 'px', bottom: 'auto' });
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
  if (shown(inputWrap) && boxIsEmpty()) show(inputWrap, false);
  show(menu, true);
}
function openType() {
  show(menu, false);
  show(inputWrap, true);
  pup.focusMe();
  setTimeout(() => { q.focus(); q.select(); }, 30);
}
// ---------------- voice (offline: vosk-browser + the bundled small Indian-English model) ----------------
// A toggle: the 🎤 button or Ctrl+Shift+M starts listening, pressing either again (or Enter) stops early. It also
// stops by itself after ~1.5 s of quiet. What was heard goes into the box (where the cursor / selection was, like a
// snip) and is solved straight away; the text stays selected-and-editable so a mishearing can be fixed + Enter.
/* global Vosk */
const MODEL_URL = 'deskpup://app/models/vosk-model-small-en-in-0.4.tar.gz';
const QUIET_MS = 1500, NOTHING_MS = 7000, MAX_MS = 15000, LOUD = 0.015;
let modelP = null, voice = null, voiceStarting = false;

function getModel() {
  if (!modelP) {
    modelP = Promise.race([
      Vosk.createModel(MODEL_URL),
      new Promise((_, rej) => setTimeout(() => rej(new Error('voice model took too long to load')), 60000)),
    ]).catch((e) => { modelP = null; throw e; });
  }
  return modelP;
}

async function openVoice() {
  show(menu, false);
  if (voice) { stopVoice('done'); return; }
  if (voiceStarting) return;
  voiceStarting = true;
  try { await startVoice(); } finally { voiceStarting = false; }
}

async function startVoice() {
  show(inputWrap, true);
  pup.focusMe();
  q.focus();
  const firstLoad = !modelP;
  if (firstLoad) { showInfo('Loading voice model…'); setMood('thinking'); }
  let stream, model, words;
  try {
    [stream, model, words] = await Promise.all([
      navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false }),
      getModel(),
      pup.voiceWords(),
    ]);
  } catch (err) {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    const name = err && err.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') showError('Microphone is blocked — allow it in Windows Settings › Privacy › Microphone');
    else if (name === 'NotFoundError' || name === 'OverconstrainedError') showError('No microphone found — plug one in, or type instead');
    else showError("Voice couldn't start: " + ((err && err.message) || err));
    return;
  }
  if (firstLoad) hideBubble(true);

  const ctx = new AudioContext({ sampleRate: 16000 });
  const rec = new model.KaldiRecognizer(16000, JSON.stringify(words));
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const st = q.selectionStart ?? q.value.length, en = q.selectionEnd ?? st;
  const v = voice = {
    stream, ctx, rec, src, proc, final: [], partial: '', stopping: false, onFinal: null,
    before: q.value.slice(0, st), after: q.value.slice(en), original: q.value,
    start: Date.now(), lastChange: 0, lastLoud: 0, heard: false, placeholder: q.placeholder,
  };
  const heardText = () => [...v.final, v.partial].filter(Boolean).join(' ');
  const showLive = () => {
    const t = heardText().replace(/\[unk\]/g, '').replace(/\s+/g, ' ').trim();
    q.value = v.before + (t && v.before && !/\s$/.test(v.before) ? ' ' : '') + t + (t && v.after && !/^\s/.test(v.after) ? ' ' : '') + v.after;
  };
  const changed = (txt) => { if (txt.replace(/\[unk\]/g, '').trim()) { v.heard = true; v.lastChange = Date.now(); } };
  rec.on('result', (m) => {
    const txt = (m.result && m.result.text) || '';
    if (txt) { v.final.push(txt); changed(txt); }
    v.partial = '';
    if (!v.stopping) showLive();
    if (v.onFinal) v.onFinal();
  });
  rec.on('partialresult', (m) => {
    const p = (m.result && m.result.partial) || '';
    if (p !== v.partial) { v.partial = p; changed(p); if (!v.stopping) showLive(); }
  });
  proc.onaudioprocess = (e) => {
    if (v.stopping) return;
    const ch = e.inputBuffer.getChannelData(0);
    let sum = 0;
    for (let i = 0; i < ch.length; i++) sum += ch[i] * ch[i];
    if (Math.sqrt(sum / ch.length) > LOUD) v.lastLoud = Date.now();
    try { rec.acceptWaveformFloat(new Float32Array(ch), 16000); } catch { /* recognizer gone */ }
  };
  src.connect(proc);
  proc.connect(ctx.destination); // outputs silence; needed for onaudioprocess to fire

  q.readOnly = true;
  q.placeholder = 'Listening… say "30 feet in millimetres"';
  inputWrap.classList.add('listening');
  setMood('listening');
  v.timer = setInterval(() => {
    const now = Date.now();
    if (now - v.start > MAX_MS) return stopVoice('done');
    if (v.heard && now - Math.max(v.lastChange, v.lastLoud) > QUIET_MS) return stopVoice('done');
    if (!v.heard && now - v.start > NOTHING_MS) return stopVoice('done');
  }, 150);
}

// reason: 'done' -> use what was heard and solve; 'cancel' -> put the box back as it was.
async function stopVoice(reason) {
  const v = voice;
  if (!v || v.stopping) return;
  v.stopping = true;
  clearInterval(v.timer);
  try { v.src.disconnect(); v.proc.disconnect(); } catch { /* already */ }
  v.stream.getTracks().forEach((t) => t.stop());
  if (reason !== 'cancel') {
    setMood('thinking');
    await new Promise((res) => {
      const to = setTimeout(res, 2000);
      v.onFinal = () => { clearTimeout(to); res(); };
      try { v.rec.retrieveFinalResult(); } catch { res(); }
    });
  }
  v.ctx.close().catch(() => {});
  try { v.rec.remove(); } catch { /* ignore */ }
  voice = null;
  q.readOnly = false;
  q.placeholder = v.placeholder;
  inputWrap.classList.remove('listening');

  const raw = [...v.final, v.partial].join(' ');
  const text = reason === 'cancel' ? '' : String(await pup.voiceClean(raw) || '').trim();
  if (!text) {
    q.value = v.original;
    if (reason === 'cancel') { setMood('idle'); return; }
    pup.focusMe(); q.focus();
    showError("Didn't catch that — try '30 feet in millimetres'");
    return;
  }
  const pre = v.before && !/\s$/.test(v.before) ? ' ' : '';
  const post = v.after && !/^\s/.test(v.after) ? ' ' : '';
  q.value = v.before + pre + text + post + v.after;
  const caret = (v.before + pre + text).length;
  pup.focusMe(); q.focus();
  q.setSelectionRange(caret, caret);
  const full = q.value.trim();
  histIdx = -1;
  if (pending.size) return; // a snip is still being read: let her press Enter when it's ready
  clearSnips();
  await runSolve(full);
  q.select();
}
$('btnType').addEventListener('click', openType);
$('btnVoice').addEventListener('click', openVoice);
pup.onMode((m) => (m === 'voice' ? openVoice() : openType()));
pup.onBlur(() => {
  show(menu, false);
  if (boxIsEmpty()) show(inputWrap, false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (voice) stopVoice('cancel');
    show(menu, false);
    show(inputWrap, false);
    clearSnips();
    hideBubble(true);
  }
});

// ---------------- solving ----------------
// Last 20 answered questions, kept by the main process in history.json so they survive restarts.
let history = []; let histIdx = -1;
const setHistory = (h) => { history = (Array.isArray(h) ? h : []).map((x) => x.q); histIdx = -1; };
pup.getHistory().then(setHistory);
pup.onHistory(setHistory);
q.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    if (voice) { stopVoice('done'); return; } // Enter while listening = "that's all"
    if (voiceStarting || solving) return;
    solving = true;
    try {
      if (pending.size) { setMood('thinking'); await Promise.all([...pending]); } // Enter while a snip is still being read
    } finally { solving = false; }
    const text = q.value.trim();
    if (!text) return;
    histIdx = -1;
    clearSnips();
    await runSolve(text);
    q.select();
  } else if (e.key === 'ArrowUp' && history.length && !pending.size) {
    e.preventDefault();
    histIdx = histIdx < 0 ? history.length - 1 : Math.max(0, histIdx - 1);
    q.value = history[histIdx];
  } else if (e.key === 'ArrowDown' && histIdx >= 0 && !pending.size) {
    e.preventDefault();
    histIdx = histIdx + 1 >= history.length ? -1 : histIdx + 1;
    q.value = histIdx < 0 ? '' : history[histIdx];
  }
});

let solving = false;

// ---------------- pasted snips (OCR) ----------------
// Pasting an image never solves: the text read from it is put into the box where the cursor was, a thumbnail
// appears above the box so she can check it, and only Enter solves. Text and snips can be mixed in any order.
const pending = new Set(); // OCR jobs still running
let snipSeq = 0;
const boxIsEmpty = () => !q.value.trim() && !snipsEl.children.length && !pending.size && !voice && !voiceStarting;

q.addEventListener('paste', (e) => {
  const cd = e.clipboardData;
  if (!cd) return;
  if (cd.getData('text/plain').trim()) return; // ordinary text paste (Excel etc. also offer a picture: prefer the text)
  const item = [...cd.items].find((it) => it.kind === 'file' && it.type.startsWith('image/'));
  const file = item && item.getAsFile();
  if (!file) return;
  e.preventDefault();
  pasteSnip(file);
});

function readAsDataURL(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}

// Put a visible placeholder at the cursor now, swap it for the OCR text when that is ready. She can keep
// typing (before or after it) or paste another snip meanwhile.
function insertAtCursor(text) {
  const st = q.selectionStart ?? q.value.length, en = q.selectionEnd ?? st;
  const before = q.value.slice(0, st), after = q.value.slice(en);
  const pre = before && !/\s$/.test(before) ? ' ' : '';
  const post = after && /^\s/.test(after) ? '' : ' ';
  q.setRangeText(pre + text + post, st, en, 'end');
}
function replaceMarker(marker, text) {
  const v = q.value, at = v.indexOf(marker);
  if (at < 0) { // placeholder was deleted or overwritten: don't lose what was read, put it at the end
    if (text) { q.value = v.replace(/\s*$/, v.trim() ? ' ' : '') + text + ' '; q.setSelectionRange(q.value.length, q.value.length); }
    return;
  }
  const caretS = q.selectionStart, caretE = q.selectionEnd, end = at + marker.length, delta = text.length - marker.length;
  const fix = (c) => (c >= end ? c + delta : c > at ? at + text.length : c);
  let nv = v.slice(0, at) + text + v.slice(end);
  if (!text) nv = nv.replace(/ {2,}/g, ' ');
  q.value = nv;
  q.setSelectionRange(Math.min(fix(caretS), nv.length), Math.min(fix(caretE), nv.length));
}

async function pasteSnip(file) {
  const id = ++snipSeq, marker = `[reading snip ${id}…]`;
  insertAtCursor(marker);
  const job = (async () => {
    let url;
    try { url = await readAsDataURL(file); } catch { replaceMarker(marker, ''); showError("Couldn't open that picture"); return; }
    const thumb = addThumb(url, id);
    setMood('thinking');
    let res;
    try { res = await pup.ocr(await prepSnip(url)); } catch (err) { res = { ok: false, error: 'OCR failed: ' + (err && err.message || err) }; }
    if (!thumb.isConnected) return; // removed with its × (or Esc) while reading
    if (res && res.ok) {
      replaceMarker(marker, res.text);
      thumb.title = 'Read as: ' + res.text;
      thumb.classList.remove('reading');
      if (!pending.size || pending.size === 1) setMood('idle');
    } else {
      replaceMarker(marker, '');
      thumb.classList.remove('reading'); thumb.classList.add('failed');
      thumb.title = (res && res.error) || "Couldn't read that snip";
      showError(thumb.title + ' — type it in instead');
    }
  })();
  pending.add(job);
  try { await job; } finally {
    pending.delete(job);
    if (shown(inputWrap)) { pup.focusMe(); q.focus(); }
  }
}

function addThumb(url, id) {
  const t = document.createElement('div');
  t.className = 'snip reading';
  t.dataset.id = id;
  t.title = 'Reading…';
  const img = document.createElement('img');
  img.src = url; img.alt = 'snip ' + id;
  const x = document.createElement('button');
  x.className = 'x hit'; x.textContent = '×'; x.title = 'Remove this snip';
  x.addEventListener('mousedown', (e) => e.preventDefault()); // keep the cursor in the box
  x.addEventListener('click', () => {
    if (t.classList.contains('reading')) replaceMarker(`[reading snip ${id}…]`, ''); // cancel: its text won't be inserted
    t.remove();
    q.focus();
  });
  t.append(img, x);
  snipsEl.append(t);
  return t;
}
function clearSnips() {
  for (const t of [...snipsEl.children]) {
    if (t.classList.contains('reading')) replaceMarker(`[reading snip ${t.dataset.id}…]`, '');
    t.remove();
  }
}

async function runSolve(text) {
  setMood('thinking');
  const [res] = await Promise.all([pup.solve(text), new Promise((r) => setTimeout(r, 350))]);
  if (res && res.ok) { showResult(res); pup.addHistory(text, res.main.text); }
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
