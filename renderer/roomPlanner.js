'use strict';
/* global pup, roomPlanView, roomDrawing, roomElements, roomElevation, roomSurfaceArea, roomWallpaperCost, roomReferenceWorkspace, roomProject, roomProjectExport, roomAssistant */

const $ = id => document.getElementById(id);
if (pup.platform === 'darwin') {
  $('referenceHelp').textContent = 'Drop an image on the plan or paste it with Cmd+V.';
  $('undo').title = 'Undo (Cmd+Z)';
  $('redo').title = 'Redo (Cmd+Shift+Z)';
}
const lengthInput = $('wallLength');
const directionSelect = $('draftDirection');
const angleInput = $('angle');
const arrows = { ArrowRight: 0, ArrowUp: 90, ArrowLeft: 180, ArrowDown: 270 };
const directionNames = { 0: 'Right', 90: 'Up', 180: 'Left', 270: 'Down' };
const draftButtons = [...document.querySelectorAll('[data-direction]')];
const editor = $('wallEditor');
const editorFields = { name: 'editWallName', length: 'editLength', angle: 'editAngle', height: 'editHeight', startHeight: 'editStartHeight', endHeight: 'editEndHeight' };

let snapshot, selectedId, draft;
let previewSequence = 0;
let busy = false;
let pendingConfirmation = null;
let editorDefaults;
let invalidWalls = new Set();
let inElevation = false;
const canvas = $('floorPlan');
const view = roomPlanView.createView(canvas, (id, remove) => {
  if (remove) void removeDrawingWall(id);
  else selectWall(id);
}, roomElements);
const drawingWorkspace = roomDrawing.createWorkspace({
  view, svg: canvas, getSnapshot: () => snapshot, isBusy: () => busy, clearManual: clearDraft,
  async readSketch(payload) {
    try { return await pup.roomPlanner('sketch', payload); }
    catch { return { ok: false, errors: [{ message: 'Could not update the drawing.' }] }; }
  },
  commit: commitDrawing,
  viewportChanged: () => { $('viewportState').textContent = view.automatic ? 'Auto fit' : 'Manual view'; },
});
const elementWorkspace = roomElements.createWorkspace({
  svg: canvas, view, drawing: drawingWorkspace, getSnapshot: () => snapshot, isBusy: () => busy,
  readPreview: readElementPreview,
  commit, confirm: confirmAction,
  onSelection(id, restored) {
    pup.roomAssistantSelection({ wall: selectedId, element: id });
    if (inElevation) elevationWorkspace.selectElement(id);
    else if (!restored) {
      selectedId = null;
      renderWalls();
      populateEditor();
      updateView();
    }
  },
  onPreview: item => elevationWorkspace.showEditorPreview(item),
  onCleared: () => elevationWorkspace.selectElement(null),
  onRequestDrawing: () => showPlanMode('drawing'),
});
const elevationWorkspace = roomElevation.createWorkspace({
  getSnapshot: () => snapshot, getWall: () => selectedId, getElement: () => elementWorkspace.selectedId,
  selectWall, elements: elementWorkspace, readPreview: readElementPreview, isBusy: () => busy, commit, cameraOps: roomPlanView,
});
const surfaceReport = roomSurfaceArea.createReport({ onWall: showElevation });
const wallpaperCost = roomWallpaperCost.createPanel();
const referenceWorkspace = roomReferenceWorkspace.createWorkspace({
  view, svg: canvas, getSnapshot: () => snapshot, tracing: () => drawingWorkspace.active && !inElevation,
  isBusy: () => busy, commit, confirm: confirmAction,
  prepareTools() { drawingWorkspace.choose('select'); elementWorkspace.cancel({ keepTool: false }); },
  viewportChanged() { $('viewportState').textContent = view.automatic ? 'Auto fit' : 'Manual view'; },
});

const projectControls = roomProject.createProjectControls({
  getSnapshot: () => snapshot, getSelectedWall: () => selectedId, isBusy: () => busy,
  setBusy(value) { busy = value; actionControls(); },
  onLoad(next) {
    referenceWorkspace.cancel();
    drawingWorkspace.cancel();
    elementWorkspace.cancel({ keepTool: false });
    clearDraft();
    selectedId = null;
    view.fit();
    render(next);
  },
  notice,
  makeExport(next, project, options) {
    return roomProjectExport.exportProject(next, project, options, {
      plan: canvas, elevation: elevationWorkspace, selectedWall: selectedId,
    });
  },
});

roomAssistant.createRoomAssistantPanel({ isBusy: () => busy, apply: applyAssistantResult });

async function applyAssistantResult(result) {
  if (result.snapshot) {
    const previous = snapshot;
    const refreshPrice = previous?.project.price !== result.snapshot.project.price;
    render(result.snapshot, previous);
    if (refreshPrice) {
      projectControls.sync(snapshot.project, true);
      wallpaperCost.render(snapshot);
    }
  }
  if (result.select?.wall) selectWall(result.select.wall);
  if (result.select?.element) elementWorkspace.select(result.select.element, false);
  const effect = result.effect;
  if (!effect) return;
  switch (effect.type) {
    case 'drawing': case 'manual': showPlanMode(effect.type); break;
    case 'elevation': showElevation(effect.id); break;
    case 'wall': selectWall(effect.id); break;
    case 'element':
      if (!inElevation) showPlanMode('drawing');
      elementWorkspace.select(effect.id);
      break;
    case 'zoom-in': $(inElevation ? 'elevationZoomIn' : 'zoomIn').click(); break;
    case 'zoom-out': $(inElevation ? 'elevationZoomOut' : 'zoomOut').click(); break;
    case 'fit': $(inElevation ? 'elevationFit' : 'fitView').click(); break;
    case 'dimensions':
      if (inElevation && !$('elevationDimensions').checked) $('elevationDimensions').click();
      break;
    case 'breakdown': {
      const pane = $('netSurfacePanel');
      for (const details of pane.querySelectorAll('details[id]')) details.open = true;
      pane.scrollIntoView({ block: 'nearest' });
      break;
    }
    case 'project': case 'export': await projectControls.command(effect); break;
    default: break;
  }
}

async function readElementPreview(payload) {
  try {
    const response = await pup.roomPlanner('preview-element', payload);
    return response.ok ? response.data : null;
  } catch { return null; }
}

const compactWorkspace = matchMedia('(max-width: 650px)');
function orderWorkspace() {
  const construction = $('constructionPanel'), plan = $('floorPlanPanel');
  const canvasFirst = compactWorkspace.matches && drawingWorkspace.active && !inElevation;
  const first = canvasFirst ? plan : construction;
  const other = canvasFirst ? construction : plan;
  if (first.nextElementSibling === other) return;
  const focused = first.contains(document.activeElement) ? document.activeElement : null;
  first.parentNode.insertBefore(first, other);
  focused?.focus({ preventScroll: true });
}
compactWorkspace.addEventListener('change', orderWorkspace);

function activeWorkflow(id) {
  for (const key of ['openLayout', 'openElements', 'openElevation']) {
    if (key === id) $(key).setAttribute('aria-current', 'step');
    else $(key).removeAttribute('aria-current');
  }
}
function setElevationVisible(visible) {
  inElevation = visible;
  $('workspace').classList.toggle('is-elevation', visible);
  $('floorPlanPanel').hidden = visible;
  document.querySelector('.construction').hidden = visible;
  $('elevationPanel').hidden = !visible;
  $('elevationModeSwitch').hidden = !visible;
  $('surfaceInspector').hidden = !visible;
  $('openElevation').setAttribute('aria-pressed', String(visible));
  $('viewElevation').disabled = visible || !selectedId;
  elevationWorkspace.setActive(visible);
  referenceWorkspace.syncMode();
  activeWorkflow(visible ? 'openElevation' : 'openLayout');
  orderWorkspace();
}

function showPlanMode(mode) {
  if (inElevation) {
    elevationWorkspace.cancel();
    setElevationVisible(false);
  }
  drawingWorkspace.setMode(mode);
  orderWorkspace();
  activeWorkflow('openLayout');
  elementWorkspace.syncMode();
  referenceWorkspace.syncMode();
  updateView();
}

function showElevation(wallId = selectedId) {
  if (!snapshot || busy) return;
  const item = snapshot.elements.find(item => item.id === elementWorkspace.selectedId);
  selectedId = wallId ?? item?.wallId ?? item?.cornerWalls?.[0] ?? snapshot.walls[0]?.id ?? null;
  drawingWorkspace.cancel();
  elementWorkspace.revert();
  renderWalls();
  populateEditor();
  setElevationVisible(true);
  elevationWorkspace.focus();
}

$('openLayout').addEventListener('click', () => {
  showPlanMode('manual');
  lengthInput.focus({ preventScroll: true });
});
$('openElements').addEventListener('click', () => {
  referenceWorkspace.cancel();
  showPlanMode('drawing');
  activeWorkflow('openElements');
  $('elementTools').open = true;
  $('elementTools').querySelector('summary').focus();
});
$('openElevation').addEventListener('click', () => showElevation());
$('elevationMode').addEventListener('click', () => showElevation());
$('viewElevation').addEventListener('click', () => showElevation());
$('manualFromElevation').addEventListener('click', () => { showPlanMode('manual'); lengthInput.focus(); });
$('drawingFromElevation').addEventListener('click', () => { showPlanMode('drawing'); canvas.focus(); });
canvas.addEventListener('dblclick', event => {
  const wall = event.target.closest('[data-wall]');
  if (wall && (!canvas.dataset.tool || canvas.dataset.tool === 'select') && !canvas.dataset.elementTool) showElevation(wall.dataset.wall);
});
document.querySelectorAll('[data-mode]').forEach(button => button.addEventListener('click', () => {
  orderWorkspace(); activeWorkflow('openLayout'); elementWorkspace.syncMode(); referenceWorkspace.syncMode();
}));
document.querySelectorAll('[data-tool], [data-element-tool]').forEach(button => button.addEventListener('click', () => referenceWorkspace.cancel()));
document.querySelectorAll('[data-tool]').forEach(button => button.addEventListener('click', () => elementWorkspace.cancel({ keepTool: false })));

function displayAngle(angle) {
  const name = directionNames[angle];
  return name ? `${angle}° · ${name}` : `${angle}°`;
}

function updateView() {
  if (!snapshot) return;
  $('emptyPlan').hidden = drawingWorkspace.active || snapshot.walls.length > 0 || !!draft?.wall;
  view.update(snapshot, draft, selectedId, invalidWalls);
  $('viewportState').textContent = view.automatic ? 'Auto fit' : 'Manual view';
}

function notice(message = '', error = false) {
  const node = $('actionNotice');
  node.hidden = !message;
  node.textContent = message;
  node.classList.toggle('error', error);
}

function draftStatus(message = '', error = false) {
  const node = $('draftStatus');
  node.textContent = message;
  node.classList.toggle('error', error);
  lengthInput.setAttribute('aria-invalid', String(error));
}

function directionAngle() {
  const direction = directionSelect.value;
  if (direction === 'custom') return angleInput.value === '' ? null : angleInput.valueAsNumber;
  return direction === '' ? null : Number(direction);
}

function refreshDirection() {
  const custom = directionSelect.value === 'custom';
  $('customAngle').hidden = !custom;
  angleInput.disabled = !custom;
  draftButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.direction === directionSelect.value)));
}

async function requestPreview() {
  const sequence = ++previewSequence;
  draft = null;
  updateView();
  if (!snapshot || busy || !lengthInput.value.trim()) { draftStatus(); return; }

  const length = lengthInput.value;
  const angle = directionAngle();
  try {
    const response = await pup.roomPlanner('preview', { length, angle });
    if (sequence !== previewSequence || busy) return;
    if (!response.ok) { draftStatus(response.errors[0].message, true); return; }
    if (response.data.revision !== snapshot.revision) return;
    draft = response.data;
    draftStatus(draft.wall
      ? `Draft: ${draft.length} at ${displayAngle(draft.wall.directionDeg)}`
      : `${draft.length} entered. Choose a direction.`);
    updateView();
  } catch {
    if (sequence === previewSequence) draftStatus('The draft could not be updated.', true);
  }
}

function clearDraft() {
  previewSequence++;
  lengthInput.value = '';
  draft = null;
  draftStatus();
  updateView();
}

function actionControls() {
  if (!snapshot) return;
  $('undo').disabled = busy || !snapshot.canUndo;
  $('redo').disabled = busy || !snapshot.canRedo;
  $('reset').disabled = busy || !snapshot.walls.length;
  $('closeRoom').disabled = busy || !snapshot.suggestion;
  $('addDraft').disabled = busy;
  drawingWorkspace.sync(snapshot);
  referenceWorkspace.syncMode();
  if (inElevation) elevationWorkspace.sync();
}

function renderWalls() {
  const list = $('wallList');
  const lastScroll = list.scrollTop;
  const focused = document.activeElement?.dataset.wallId;
  const entries = snapshot.walls.map(wall => {
    const entry = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.wallId = wall.id;
    button.setAttribute('aria-pressed', String(wall.id === selectedId));
    button.classList.toggle('invalid', invalidWalls.has(wall.id));
    button.title = wall.name;
    const letter = document.createElement('strong');
    letter.className = 'wall-letter';
    letter.textContent = wall.label;
    const summary = document.createElement('span');
    summary.textContent = `${wall.length} · ${displayAngle(wall.angle)}`;
    const height = document.createElement('small');
    height.textContent = `Height ${wall.height}${wall.included ? '' : ' · Excluded'}`;
    button.append(letter, summary, height);
    button.addEventListener('click', () => selectWall(wall.id));
    button.addEventListener('dblclick', () => showElevation(wall.id));
    entry.append(button);
    return entry;
  });
  $('emptyWalls').hidden = !!entries.length;
  list.replaceChildren(...entries);
  list.scrollTop = lastScroll;
  if (focused) [...list.querySelectorAll('button')].find(button => button.dataset.wallId === focused)?.focus({ preventScroll: true });
}

function populateEditor() {
  const wall = snapshot.walls.find(entry => entry.id === selectedId);
  editor.hidden = !wall;
  $('viewElevation').disabled = inElevation || !wall;
  if (!wall) { editorDefaults = null; return; }
  editorDefaults = {
    name: wall.name, length: wall.length, angle: String(wall.angle), height: wall.heightOverride,
    startHeight: wall.startHeight, endHeight: wall.endHeight, included: wall.included,
  };
  $('editorTitle').textContent = `Edit wall ${wall.label}`;
  for (const [field, id] of Object.entries(editorFields)) $(id).value = editorDefaults[field];
  $('editCoverage').checked = wall.included;
}

function selectWall(id) {
  pup.roomAssistantSelection({ wall: id, element: elementWorkspace.selectedId });
  if (!snapshot || busy || selectedId === id) return;
  if (inElevation) elevationWorkspace.cancel();
  else elementWorkspace.cancel({ keepTool: false });
  selectedId = id;
  renderWalls();
  populateEditor();
  if (inElevation) elevationWorkspace.sync();
  else updateView();
}

function geometryStatus() {
  const { validation, room } = snapshot;
  const { errors, warnings } = validation;
  invalidWalls = new Set(errors.flatMap(issue => issue.wallIds ?? (issue.wallId ? [issue.wallId] : [])));
  for (const issue of errors) {
    if (!issue.vertexIds) continue;
    const ids = new Set(issue.vertexIds);
    room.walls.filter(wall => ids.has(wall.startVertexId) || ids.has(wall.endVertexId))
      .forEach(wall => invalidWalls.add(wall.id));
  }

  const chip = $('closureState');
  chip.dataset.state = errors.length ? 'invalid' : validation.validClosed ? 'valid' : 'open';
  chip.textContent = validation.validClosed ? 'Closed room' : validation.closed ? 'Closed · invalid' : errors.length ? 'Open · invalid' : 'Open outline';
  const labels = new Map(snapshot.walls.map(wall => [wall.id, wall.label]));
  const issues = [...errors.map(issue => ({ ...issue, kind: 'error' })), ...warnings.map(issue => ({ ...issue, kind: 'warning' }))];
  $('geometryIssues').replaceChildren(...(issues.length ? issues : [{ message: 'The room has a valid closed outline.' }]).map(issue => {
    const li = document.createElement('li');
    const walls = (issue.wallIds ?? (issue.wallId ? [issue.wallId] : [])).map(id => labels.get(id)).filter(Boolean);
    if (issue.kind) li.className = issue.kind;
    li.textContent = issue.message + (walls.length ? ` Walls ${walls.join(', ')}.` : '');
    return li;
  }));
}

function render(next, previous) {
  snapshot = next;
  projectControls.sync(next.project, !previous);
  surfaceReport.render(next);
  wallpaperCost.render(next);
  if (!next.walls.some(wall => wall.id === selectedId)) selectedId = inElevation ? next.walls[0]?.id ?? null : null;
  if (!previous || previous.room.name !== next.room.name) $('roomName').value = next.room.name;
  if (!previous || previous.defaultHeight !== next.defaultHeight) $('roomHeight').value = next.defaultHeight;
  $('roomUnit').value = next.room.measurementUnit;
  const numericUnit = next.room.measurementUnit === 'ft-in' ? 'ft' : next.room.measurementUnit;
  lengthInput.placeholder = `Length in ${numericUnit} or with a unit`;
  $('lengthHint').textContent = `Plain numbers use ${numericUnit}. You can also enter 150 cm or 5′6″.`;

  $('wallCount').textContent = next.walls.length;
  $('perimeter').textContent = next.totals.perimeter;
  $('grossArea').textContent = next.totals.gross;
  $('selectedArea').textContent = next.totals.selected;
  $('floorArea').textContent = next.totals.floor ?? 'Awaiting valid closure';
  $('gapRow').hidden = next.validation.closed;
  $('closingGap').textContent = next.closingGap;
  $('areaHint').hidden = next.validation.validClosed;
  $('closingSuggestion').textContent = next.suggestion
    ? `${next.suggestion.length} at ${displayAngle(next.suggestion.angle)}`
    : next.validation.closed ? 'The endpoints meet.' : 'Add at least two walls to get a closing suggestion.';
  geometryStatus();
  renderWalls();
  populateEditor();
  updateView();
  referenceWorkspace.sync(next, !previous);
  elementWorkspace.sync(next);
  actionControls();
}

async function commit(action, payload, { focusLength = false, clear = false, resetView = false, onError } = {}) {
  if (!snapshot || busy) return false;
  busy = true;
  previewSequence++;
  actionControls();
  notice();
  try {
    const response = await pup.roomPlanner(action, payload);
    if (!response.ok) {
      const message = response.errors.map(issue => issue.message).join(' ');
      const attachment = response.errors.find(issue => issue.code === 'ELEMENT_RESOLUTION');
      if (onError) onError(message);
      else if (action === 'add') draftStatus(message, true);
      else if (action === 'draw') drawingWorkspace.showError(message);
      else if (action === 'save-element') elementWorkspace.showError(message);
      else if (attachment) confirmAction(accepted => {
        if (accepted) void commit('remove', { ...payload, elements: 'detach' });
      }, 'Detach elements and delete the wall?',
      `${attachment.elements.map(element => element.name).join(', ')} will need new attachments. Select each element to reattach or delete it. Undo restores the wall and its attachments.`, 'Detach and delete wall');
      else notice(message, true);
      // A click can transiently blur the length field. Keep it available for corrections.
      if (action === 'add') lengthInput.focus({ preventScroll: true });
      if (action === 'unit') $('roomUnit').value = snapshot.room.measurementUnit;
      return false;
    }
    if (clear) clearDraft();
    if (resetView) view.fit();
    const priceChangedByHistory = ['undo', 'redo'].includes(action) && snapshot.project.price !== response.data.project.price;
    if (priceChangedByHistory) projectControls.sync(response.data.project, true);
    render(response.data, snapshot);
    if (focusLength) lengthInput.focus({ preventScroll: true });
    return true;
  } catch {
    (onError ?? notice)('The Room Planner could not complete that action.', true);
    return false;
  } finally {
    busy = false;
    actionControls();
    // Leave an input failure visible, and recompute any draft after other changes.
    if (!inElevation && !drawingWorkspace.active && action !== 'add' && lengthInput.value.trim()) void requestPreview();
  }
}

async function removeDrawingWall(id) {
  if (await commit('remove', { id })) notice('Wall removed. Connected walls moved to close the removed span. Undo restores it.');
}

function commitDrawing(payload, proposal) {
  if (!proposal.closing) return commit('draw', payload);
  return new Promise(resolve => {
    confirmAction(accepted => {
      if (!accepted) { resolve(false); return; }
      void commit('draw', { ...payload, confirmClosure: true }).then(resolve);
    }, 'Confirm closing wall', `Close the room with a wall ${proposal.length} long at ${proposal.angle}°.`, 'Close room');
  });
}

function submitWall(angle) {
  if (angle == null) { draftStatus('Choose a direction or enter a custom angle.'); return; }
  if (!lengthInput.value.trim()) { lengthInput.focus({ preventScroll: true }); return; }
  void commit('add', { length: lengthInput.value, angle }, { clear: true, focusLength: true });
}

function chooseDirection(angle) {
  directionSelect.value = String(angle);
  refreshDirection();
  submitWall(angle);
}

$('roomSettings').addEventListener('submit', async event => {
  event.preventDefault();
  if (!snapshot) return;
  const payload = {};
  if ($('roomName').value !== snapshot.room.name) payload.name = $('roomName').value;
  if ($('roomHeight').value !== snapshot.defaultHeight) payload.height = $('roomHeight').value;
  const success = await commit('properties', payload);
  if (success) {
    $('roomName').value = snapshot.room.name;
    $('roomHeight').value = snapshot.defaultHeight;
  }
});
$('roomUnit').addEventListener('change', event => void commit('unit', { unit: event.target.value }));
$('addWall').addEventListener('submit', event => { event.preventDefault(); submitWall(directionAngle()); });
directionSelect.addEventListener('change', () => { refreshDirection(); void requestPreview(); });
[angleInput, lengthInput].forEach(input => input.addEventListener('input', requestPreview));
draftButtons.forEach(button => button.addEventListener('click', () => chooseDirection(Number(button.dataset.direction))));
document.querySelectorAll('[data-angle]').forEach(button => button.addEventListener('click', () => {
  angleInput.value = button.dataset.angle;
  void requestPreview();
}));
lengthInput.addEventListener('keydown', event => {
  if (!Object.hasOwn(arrows, event.key) || !$('directionKeys').checked ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  if (!event.repeat) chooseDirection(arrows[event.key]);
});

editor.addEventListener('submit', event => {
  event.preventDefault();
  if (!selectedId || !editorDefaults) return;
  const patch = { id: selectedId };
  for (const [field, id] of Object.entries(editorFields)) {
    if ($(id).value !== editorDefaults[field]) patch[field] = $(id).value;
  }
  if ($('editCoverage').checked !== editorDefaults.included) patch.included = $('editCoverage').checked;
  void commit('edit', patch);
});
$('deleteWall').addEventListener('click', () => { if (selectedId) void commit('remove', { id: selectedId }); });
$('undo').addEventListener('click', () => void commit('undo'));
$('redo').addEventListener('click', () => void commit('redo'));

const dialog = $('confirmDialog');
function confirmAction(action, title, description, label) {
  pendingConfirmation = action;
  $('confirmTitle').textContent = title;
  $('confirmDescription').textContent = description;
  $('confirmAction').textContent = label;
  dialog.showModal();
}
$('reset').addEventListener('click', () => {
  if (snapshot?.walls.length) confirmAction('reset', 'Reset this room?',
    'This clears the confirmed walls and keeps the room settings. You can undo the reset.', 'Reset room');
});
$('closeRoom').addEventListener('click', () => {
  if (!snapshot?.suggestion) return;
  const { length, angle } = snapshot.suggestion;
  confirmAction('close', 'Add the closing wall?',
    `Add a wall ${length} long at ${displayAngle(angle)} from the endpoint to the start.`, 'Add closing wall');
});
function finishConfirmation(accepted) {
  const action = pendingConfirmation;
  pendingConfirmation = null;
  if (typeof action === 'function') {
    action(accepted);
    return;
  }
  if (accepted && action) {
    void commit(action, {}, { clear: true, focusLength: true, resetView: action === 'reset' });
  }
}
dialog.addEventListener('submit', event => {
  event.preventDefault();
  dialog.close();
  finishConfirmation(event.submitter?.value === 'confirm');
});
dialog.addEventListener('cancel', () => finishConfirmation(false));

document.addEventListener('keydown', event => {
  if (dialog.open || event.defaultPrevented || event.isComposing) return;
  if (event.key === 'Escape') {
    if (referenceWorkspace.cancel()) { event.preventDefault(); return; }
    if (inElevation) {
      if (elevationWorkspace.cancel()) { event.preventDefault(); elevationWorkspace.focus(); }
    } else if (elementWorkspace.cancel({ keepTool: false }) || drawingWorkspace.active && drawingWorkspace.cancel()) {
      event.preventDefault();
      canvas.focus({ preventScroll: true });
    } else if (lengthInput.value || draft) { event.preventDefault(); clearDraft(); }
    return;
  }
  if (event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    const key = event.key.toLowerCase();
    if (key === 'z' || (key === 'y' && event.ctrlKey)) {
      event.preventDefault();
      const action = key === 'y' || event.shiftKey ? 'redo' : 'undo';
      if (!$(action).disabled) void commit(action);
    }
  }
  if (!inElevation && !event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat && drawingWorkspace.shortcut(event.key.toLowerCase())) {
    event.preventDefault();
    if (canvas.dataset.referenceTool) referenceWorkspace.cancel();
    if ('vlrh'.includes(event.key.toLowerCase()) && event.key.length === 1) elementWorkspace.cancel({ keepTool: false });
  }
  if (event.key === 'Delete' && !event.repeat && elementWorkspace.deleteSelected()) {
    event.preventDefault();
    return;
  }
  if (!inElevation && event.key === 'Delete' && selectedId && !event.repeat) {
    event.preventDefault();
    void commit('remove', { id: selectedId });
  }
});

$('zoomOut').addEventListener('click', () => { view.zoom(1 / 1.22); $('viewportState').textContent = 'Manual view'; });
$('zoomIn').addEventListener('click', () => { view.zoom(1.22); $('viewportState').textContent = 'Manual view'; });
$('fitView').addEventListener('click', () => { view.fit(); $('viewportState').textContent = 'Auto fit'; });
document.querySelectorAll('[data-pan]').forEach(button => button.addEventListener('click', () => {
  view.pan(button.dataset.pan);
  $('viewportState').textContent = 'Manual view';
}));

refreshDirection();
pup.roomPlanner('snapshot').then(response => {
  if (!response.ok) throw new Error();
  render(response.data);
  pup.roomAssistantReady(true);
  lengthInput.focus({ preventScroll: true });
}).catch(error => {
  console.error('Room Planner initialization failed:', error);
  pup.roomAssistantReady(false);
  notice('The Room Planner could not load the room. Close and reopen it, then try again.', true);
})
  .finally(() => $('workspace').setAttribute('aria-busy', 'false'));
