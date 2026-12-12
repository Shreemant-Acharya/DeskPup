'use strict';
/* global pup, furnitureUI, voiceInput */
const $ = id => document.getElementById(id);
const search = $('search'), mic = $('mic'), voiceStatus = $('voiceStatus');
const results = $('results'), detail = $('detail'), scroller = $('libraryContent');
const { element, card, drawing, measurements, copyButton } = furnitureUI;
let filter = '', selectedId = '', returnId = '', resultScroll = 0, revision = 0, debounce;

furnitureUI.unitOptions($('units'));
pup.onFurnitureUnit(() => void refresh());
pup.onFurnitureQuery(query => {
  search.value = query;
  filter = ''; selectedId = ''; returnId = ''; resultScroll = 0;
  void refresh();
  search.focus();
});

function status(text) {
  voiceStatus.textContent = text;
  voiceStatus.hidden = !text;
}
function resetMic() { mic.setAttribute('aria-pressed','false'); search.readOnly = false; }

mic.addEventListener('click', async () => {
  if (voiceInput.recording) return voiceInput.stop();
  if (voiceInput.busy) return;
  const original = search.value;
  search.readOnly = true;
  await voiceInput.start({
    status(state) {
      mic.setAttribute('aria-pressed', String(state === 'listening'));
      status({ loading: 'Loading voice model…', starting: 'Starting microphone…', listening: 'Listening…', processing: 'Reading speech…' }[state]);
    },
    partial(text) { if (text) search.value = text; },
    async complete(text, cancelled) {
      resetMic();
      search.value = text || original;
      status(cancelled || text ? '' : 'No furniture query heard. Try saying “dining table”.');
      if (text) { filter = ''; await newSearch(); }
    },
    error(message) { resetMic(); search.value = original; status(message); },
  });
});

function newSearch() {
  clearTimeout(debounce);
  selectedId = ''; returnId = ''; resultScroll = 0;
  return refresh();
}
search.addEventListener('input', () => {
  clearTimeout(debounce);
  revision++;
  debounce = setTimeout(newSearch, 100);
});
search.addEventListener('keydown', event => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  if (voiceInput.recording) void voiceInput.stop();
  else void newSearch();
});
$('close').addEventListener('click', () => pup.closeFurniture());
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  if (voiceInput.busy) void voiceInput.stop(true);
  else if (selectedId) void back();
  else pup.closeFurniture();
});

async function refresh() {
  const request = ++revision;
  const response = await pup.searchFurniture(search.value, filter);
  if (request !== revision) return;
  $('categories').replaceChildren(...['',...response.categories].map(category => {
    const button = element('button',category || 'All');
    button.setAttribute('aria-pressed',String(filter === category));
    button.addEventListener('click',() => { filter = category; void newSearch(); });
    return button;
  }));
  if (selectedId) {
    const all = !search.value.trim() && !filter ? response : await pup.searchFurniture('');
    if (request !== revision) return;
    const selected = all.items.find(item => item.id === selectedId);
    if (selected) { showDetail(selected, all.items); return; }
  }
  selectedId = '';
  detail.hidden = true; results.hidden = false;
  $('summary').hidden = false;
  $('summary').textContent = response.items.length
    ? `${response.items.length} ${response.items.length === 1 ? 'item' : 'items'}`
    : 'No furniture found. Try a different search or category.';
  const cards = response.items.map(item => {
    const node = card(item, openDetail);
    node.dataset.item = item.id;
    return node;
  });
  results.replaceChildren(...cards);
  scroller.scrollTop = resultScroll;
  if (returnId) {
    results.querySelector(`[data-item="${returnId}"] .card-open`)?.focus({ preventScroll:true });
    returnId = '';
  }
}

function openDetail(id) {
  if (!selectedId) {
    resultScroll = scroller.scrollTop;
    returnId = id;
  }
  selectedId = id;
  void refresh();
}
function back() { selectedId = ''; return refresh(); }

function showDetail(item, all) {
  results.hidden = true; detail.hidden = false; $('summary').hidden = true;
  const backButton = element('button','← Back to results');
  backButton.addEventListener('click',back);
  const views = element('div','','detail-drawings');
  views.append(drawing(item));
  if (item.dimensions.some(dim => dim.axis === 'height')) {
    views.append(drawing(item,'Front elevation'),drawing(item,'Side elevation'));
  }
  const reference = element('p',item.reference.join(' · '),'reference');
  const related = element('div','','related');
  for (const id of item.relatedIds) {
    const other = all.find(entry => entry.id === id);
    if (!other) continue;
    const button = element('button',other.name);
    button.addEventListener('click',() => openDetail(id));
    related.append(button);
  }
  detail.replaceChildren(backButton,element('h2',item.name),element('p',item.measurementType,'measurement-type'),
    views,measurements(item),copyButton(item),element('p',item.note,'detail-note'),reference);
  if (related.childElementCount) detail.append(element('h3','Related furniture'),related);
  scroller.scrollTop = 0;
}

void refresh();
