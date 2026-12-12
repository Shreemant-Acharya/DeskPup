'use strict';
/* global pup */
const $ = (id) => document.getElementById(id);
let savedTimer = null, current = null;

function render(s) {
  $('decimals').value = String(s.decimals);
  $('bubbleTimeout').value = s.bubbleTimeout;
  $('petScale').value = String(s.petScale);
  current = s;
  if ($('pet').options.length) $('pet').value = s.pet;
  $('hotkeyType').value = pretty(s.hotkeyType);
  $('hotkeyVoice').value = pretty(s.hotkeyVoice);
  $('hotkeyType').dataset.acc = s.hotkeyType;
  $('hotkeyVoice').dataset.acc = s.hotkeyVoice;
  $('startWithWindows').checked = !!s.loginEnabled;
  $('startWithWindows').disabled = !s.loginAvailable;
  $('loginLabel').textContent = s.loginLabel;
  $('loginStatus').textContent = s.loginError || (s.loginAvailable ? '' : 'Available in the installed DeskPup app.');
  $('loginStatus').hidden = !$('loginStatus').textContent;
  $('hkErr').textContent = (s.hotkeyErrors || []).join('. ');
}
const mac = pup.platform === 'darwin';
const pretty = (acc) => (acc || '').replace(/CommandOrControl/g, mac ? 'Cmd' : 'Ctrl')
  .replace(/Command/g, 'Cmd').replace(/Control/g, 'Ctrl').replace(/\+/g, ' + ');
$('hotkeyHelp').textContent = 'Click a box, then press a shortcut with ' + (mac ? 'Command, Control, or Option.' : 'Ctrl or Alt.');

async function save(patch) {
  const s = await pup.saveSettings(patch);
  render(s);
  $('saved').textContent = 'Saved ✓';
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => ($('saved').textContent = ''), 1500);
}

$('decimals').addEventListener('change', (e) => save({ decimals: +e.target.value }));
$('bubbleTimeout').addEventListener('change', (e) => save({ bubbleTimeout: +e.target.value }));
$('petScale').addEventListener('change', (e) => save({ petScale: +e.target.value }));
$('pet').addEventListener('change', (e) => save({ pet: e.target.value }));

// ---- pets ----
async function loadPets() {
  const pets = await pup.listPets();
  $('pet').replaceChildren(...pets.map((p) => { const o = document.createElement('option'); o.value = p.id; o.textContent = p.name; return o; }));
  $('pet').value = current && pets.some((p) => p.id === current.pet) ? current.pet : 'default';
}
$('openPets').addEventListener('click', () => pup.openPetsFolder());
$('reloadPets').addEventListener('click', loadPets);
window.addEventListener('focus', loadPets); // pick up folders added while the window was open

// ---- microphone test ----
let mic = null;
async function micStart() {
  $('micMsg').textContent = 'Listening… say something.';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext();
    const an = ctx.createAnalyser(); an.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    let peak = 0;
    const tick = () => {
      an.getFloatTimeDomainData(buf);
      let sum = 0; for (const v of buf) sum += v * v;
      const level = Math.min(1, Math.sqrt(sum / buf.length) * 6);
      peak = Math.max(peak, level);
      $('micLevel').style.width = Math.round(level * 100) + '%';
      mic.raf = requestAnimationFrame(tick);
    };
    mic = { stream, ctx, raf: 0, timer: setTimeout(() => micStop(peak), 8000) };
    $('micTest').textContent = 'Stop';
    tick();
    mic.peak = () => peak;
  } catch (e) {
    mic = null;
    $('micMsg').textContent = e && e.name === 'NotFoundError' ? 'No microphone found. Plug one in and try again.'
      : current?.microphoneHelp || 'Check your system microphone permissions.';
  }
}
function micStop(peakArg) {
  if (!mic) return;
  const peak = peakArg != null ? peakArg : mic.peak();
  cancelAnimationFrame(mic.raf); clearTimeout(mic.timer);
  mic.stream.getTracks().forEach((t) => t.stop()); mic.ctx.close();
  mic = null;
  $('micLevel').style.width = '0';
  $('micTest').textContent = 'Test microphone';
  $('micMsg').textContent = peak > 0.08 ? 'Your microphone works ✓' : 'Very quiet. Check the system input device or speak closer.';
}
$('micTest').addEventListener('click', () => (mic ? micStop() : micStart()));

// ---- history ----
function renderHistory(h) {
  $('history').replaceChildren(...(h || []).slice().reverse().map((x) => {
    const li = document.createElement('li');
    li.append(x.q + '  =  ');
    const r = document.createElement('span'); r.className = 'r'; r.textContent = x.r; li.append(r);
    li.title = 'Click to copy ' + x.r;
    li.addEventListener('click', () => { navigator.clipboard.writeText(x.r).catch(() => {}); $('saved').textContent = 'Copied ' + x.r; clearTimeout(savedTimer); savedTimer = setTimeout(() => ($('saved').textContent = ''), 1500); });
    return li;
  }));
}
pup.getHistory().then(renderHistory);
pup.onHistory(renderHistory);

$('startWithWindows').addEventListener('change', (e) => save({ loginEnabled: e.target.checked }));

// Hotkey capture: click a box, press a combination.
const KEYMAP = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc', '+': 'Plus' };
for (const id of ['hotkeyType', 'hotkeyVoice']) {
  const el = $(id);
  el.addEventListener('focus', () => { el.classList.add('recording'); el.value = 'Press keys…'; });
  el.addEventListener('blur', () => { el.classList.remove('recording'); el.value = pretty(el.dataset.acc); });
  el.addEventListener('keydown', (e) => {
    e.preventDefault();
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) { el.blur(); return; }
    const mods = [];
    if (e.ctrlKey) mods.push('Control');
    if (mac && e.metaKey) mods.push('Command');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (!mods.length || (mods.length === 1 && mods[0] === 'Shift')) { el.value = mac ? 'Add Command, Control, or Option' : 'Add Ctrl or Alt'; return; }
    let key = KEYMAP[e.key] || (e.code.startsWith('Key') ? e.code.slice(3) : e.code.startsWith('Digit') ? e.code.slice(5) : e.key.length === 1 ? e.key.toUpperCase() : e.key);
    const acc = [...mods, key].join('+');
    el.dataset.acc = acc;
    el.blur();
    save({ [id]: acc });
  });
}

pup.onSettings(render);
pup.getSettings().then((s) => { render(s); loadPets(); });
