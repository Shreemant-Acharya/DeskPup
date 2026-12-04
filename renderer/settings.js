'use strict';
/* global pup */
const $ = (id) => document.getElementById(id);
let savedTimer = null;

function render(s) {
  $('decimals').value = String(s.decimals);
  $('bubbleTimeout').value = s.bubbleTimeout;
  $('petScale').value = String(s.petScale);
  $('hotkeyType').value = pretty(s.hotkeyType);
  $('hotkeyVoice').value = pretty(s.hotkeyVoice);
  $('hotkeyType').dataset.acc = s.hotkeyType;
  $('hotkeyVoice').dataset.acc = s.hotkeyVoice;
  $('startWithWindows').checked = !!s.startWithWindows;
  $('hkErr').textContent = (s.hotkeyErrors || []).join('. ');
}
const pretty = (acc) => (acc || '').replace(/Control/g, 'Ctrl').replace(/\+/g, ' + ');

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
$('startWithWindows').addEventListener('change', (e) => save({ startWithWindows: e.target.checked }));

// Hotkey capture: click a box, press a combination.
const KEYMAP = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc', '+': 'Plus' };
for (const id of ['hotkeyType', 'hotkeyVoice']) {
  const el = $(id);
  el.addEventListener('focus', () => { el.classList.add('recording'); el.value = 'Press keys…'; });
  el.addEventListener('blur', () => { el.classList.remove('recording'); el.value = pretty(el.dataset.acc); });
  el.addEventListener('keydown', (e) => {
    e.preventDefault();
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) { el.blur(); return; }
    const mods = [];
    if (e.ctrlKey) mods.push('Control');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (!mods.length || (mods.length === 1 && mods[0] === 'Shift')) { el.value = 'Add Ctrl or Alt'; return; }
    let key = KEYMAP[e.key] || (e.code.startsWith('Key') ? e.code.slice(3) : e.code.startsWith('Digit') ? e.code.slice(5) : e.key.length === 1 ? e.key.toUpperCase() : e.key);
    const acc = [...mods, key].join('+');
    el.dataset.acc = acc;
    el.blur();
    save({ [id]: acc });
  });
}

pup.onSettings(render);
pup.getSettings().then(render);
