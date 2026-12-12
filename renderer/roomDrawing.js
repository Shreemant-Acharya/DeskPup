'use strict';

((root) => {
  const SNAP_PX = 10;
  const DRAG_PX = 4;

  function constrainPoint(start, pointer, vertices, view, { ortho, snap, grid, canSnapVertex = () => true }) {
    const dx = pointer.x - start.x, dy = pointer.y - start.y;
    const horizontal = ortho && Math.abs(dx) >= Math.abs(dy);
    const vertical = ortho && !horizontal;
    const end = { x: vertical ? start.x : pointer.x, y: horizontal ? start.y : pointer.y };
    const cursor = view.screen(pointer);
    const fixed = view.screen(start);
    const close = (a, b) => Math.abs(a - b) <= SNAP_PX;
    const guides = { horizontal, vertical, point: start };
    const candidates = vertices.map(vertex => {
      const location = view.screen(vertex);
      return { vertex, location, distance: Math.hypot(location.x - cursor.x, location.y - cursor.y) };
    }).sort((a, b) => a.distance - b.distance);

    if (snap) {
      const vertexSnap = candidates.find(({ vertex, distance }) => canSnapVertex(vertex) && distance <= SNAP_PX &&
        (!horizontal || Math.abs(vertex.y - start.y) <= 1e-6) && (!vertical || Math.abs(vertex.x - start.x) <= 1e-6));
      if (vertexSnap) return { end: vertexSnap.vertex, marker: vertexSnap.vertex, guides, snapped: 'vertex' };
    }

    let snapped;
    if (grid && view.gridStepMm) {
      if (!vertical) end.x = Math.round(end.x / view.gridStepMm) * view.gridStepMm;
      if (!horizontal) end.y = Math.round(end.y / view.gridStepMm) * view.gridStepMm;
      snapped = 'grid';
    }
    if (snap) {
      const xAlign = !vertical && candidates.find(({ location }) => close(cursor.x, location.x));
      const yAlign = !horizontal && candidates.find(({ location }) => close(cursor.y, location.y));
      if (xAlign) end.x = xAlign.vertex.x;
      if (yAlign) end.y = yAlign.vertex.y;
      const matchesStartX = !horizontal && !vertical && !xAlign && close(cursor.x, fixed.x);
      const matchesStartY = !horizontal && !vertical && !yAlign && close(cursor.y, fixed.y);
      if (matchesStartX) end.x = start.x;
      if (matchesStartY) end.y = start.y;
      if (xAlign || matchesStartX) guides.vertical = true;
      if (yAlign || matchesStartY) guides.horizontal = true;
      guides.point = end;
      if (xAlign || yAlign || matchesStartX || matchesStartY) snapped = 'alignment';
    }
    return { end, marker: snapped ? end : null, guides, snapped };
  }

  function createWorkspace({ view, svg, getSnapshot, readSketch, commit, clearManual, isBusy, viewportChanged }) {
    const $ = id => document.getElementById(id);
    const form = $('exactDrawing');
    const status = $('drawingStatus');
    const toolbar = $('drawingTools');
    const keys = { v: 'select', l: 'wall', r: 'rectangle', h: 'hand' };
    const handlers = new AbortController();
    const listen = (node, event, fn, options) => node.addEventListener(event, fn, { ...options, signal: handlers.signal });
    let active = false, tool = 'wall', origin, gesture, provisional, proposal;
    let frame = 0, queued, reading = false, version = 0;
    let lastRevision;

    function announce(message, error = false) {
      if (status.textContent !== message) status.textContent = message;
      status.classList.toggle('error', error);
    }

    function showError(message) {
      announce(message, true);
      if (form.hidden) return;
      const hint = $('snapConflict');
      hint.hidden = false;
      hint.textContent = message;
    }

    function instructions() {
      const state = getSnapshot();
      if (tool === 'wall' && state?.validation.closed) return 'Room closed. Select, edit or undo a wall to reopen it.';
      if (tool === 'rectangle' && state?.walls.length) return 'Rectangle starts an empty room. Reset the existing room first.';
      if (tool === 'select') return 'Select a wall or vertex to edit its wall.';
      if (tool === 'delete') return 'Select a wall to remove it. Connected walls move to close the removed span. Undo restores it.';
      if (tool === 'hand') return 'Drag to pan. Scroll to zoom around the pointer.';
      if (tool === 'rectangle') return 'Drag from one corner to the opposite corner, then enter the exact dimensions.';
      return state?.walls.length ? 'Draw from the current endpoint.' : 'Click to place the start, then click or drag to place the endpoint.';
    }

    function cancel() {
      const hadDraft = !!(origin || provisional || gesture?.kind === 'draw' || proposal);
      version++;
      queued = null;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      origin = gesture = provisional = proposal = null;
      form.hidden = true;
      view.sketch(null);
      svg.classList.remove('panning');
      if (active) announce(instructions());
      return hadDraft;
    }

    function syncTools() {
      for (const button of toolbar.querySelectorAll('[data-tool]')) {
        button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
      }
      for (const button of toolbar.querySelectorAll('[data-command]')) {
        button.disabled = $(button.dataset.command).disabled;
      }
    }

    function choose(next) {
      cancel();
      tool = next;
      svg.dataset.tool = tool;
      syncTools();
      announce(instructions());
    }

    function setMode(next) {
      cancel();
      active = next === 'drawing';
      $('manualControls').hidden = active;
      $('drawingOptions').hidden = !active;
      toolbar.hidden = !active;
      status.hidden = !active;
      $('emptyPlan').hidden = active || !!getSnapshot()?.walls.length;
      for (const button of document.querySelectorAll('[data-mode]')) {
        button.setAttribute('aria-pressed', String(button.dataset.mode === next));
      }
      if (active) {
        clearManual();
        svg.dataset.tool = tool;
        announce(instructions());
      } else delete svg.dataset.tool;
      view.setInteractive(active);
      syncTools();
    }

    function screenPoint(event) {
      return view.pointer(event);
    }

    function positionForm(world) {
      if (!world || form.hidden) return;
      const at = view.screen(world);
      if (!at) return;
      const maxX = Math.max(10, svg.clientWidth - form.offsetWidth - 9);
      const maxY = Math.max(8, svg.clientHeight - form.offsetHeight - 8);
      form.style.left = `${Math.min(maxX, Math.max(Math.min(47, maxX), at.x + 13))}px`;
      form.style.top = `${Math.min(maxY, Math.max(8, at.y + 12))}px`;
    }

    function paint(candidate, next) {
      proposal = next;
      view.sketch({ proposal, guide: candidate.guides, marker: candidate.marker, anchor: candidate.payload.start });
      if (provisional) {
        const warning = $('snapConflict');
        warning.hidden = !next.requiresExact && (next.uncalibratedReference || !candidate.snapped || !next.discrepancy);
        warning.textContent = next.requiresExact ? 'Calibrate the reference or enter exact dimensions.' : warning.hidden ? '' :
          `Snap is ${next.targetLength} at ${next.targetAngle}°. Use the exact values or choose Use snap.`;
        $('useSnapped').hidden = warning.hidden || next.uncalibratedReference;
        $('confirmDrawing').textContent = next.kind === 'rectangle' ? 'Add rectangle'
          : next.closing ? 'Confirm closure…' : warning.hidden ? 'Add wall' : 'Use exact';
        positionForm(next.end ?? next.points?.[2]);
      }
      const measurement = next.kind === 'rectangle' ? `${next.width} × ${next.depth}` : `${next.length} at ${next.angle}°`;
      const detail = next.closing ? ' · Closing wall' : candidate.snapped ? ` · ${candidate.snapped} snap` :
        candidate.guides?.horizontal && $('drawOrtho').checked ? ' · Horizontal' :
        candidate.guides?.vertical && $('drawOrtho').checked ? ' · Vertical' : '';
      announce(next.requiresExact ? 'Uncalibrated reference · Enter exact dimensions.' : measurement + detail);
    }

    function payload(candidate, corrections = true) {
      const data = { ...candidate.payload };
      if (!corrections) return data;
      const length = $('exactLength').value.trim();
      const width = $('exactWidth').value.trim();
      const angle = $('exactAngle').value;
      if (data.kind === 'rectangle') {
        if (width) data.width = width;
        if (length) data.depth = length;
      } else {
        if (length) data.length = length;
        if (!candidate.ortho && angle !== '') data.angle = angle;
      }
      return data;
    }

    function queuePreview(candidate, corrections = false) {
      queued = { candidate, data: payload(candidate, corrections), order: ++version, showError: corrections };
      if (!reading && !frame) frame = requestAnimationFrame(flushPreview);
    }

    async function flushPreview() {
      frame = 0;
      const item = queued;
      queued = null;
      if (!item) return;
      reading = true;
      try {
        const response = await readSketch(item.data);
        if (item.order !== version || !active || !response) return;
        if (response.ok) paint(item.candidate, response.data);
        else {
          view.sketch({ anchor: item.candidate.payload.start, marker: item.candidate.marker });
          if (item.showError) showError(response.errors[0].message);
        }
      } finally {
        reading = false;
        if (queued && !frame) frame = requestAnimationFrame(flushPreview);
      }
    }

    function candidateAt(pixel) {
      const state = getSnapshot();
      if (!state) return null;
      const start = state.walls.length ? state.room.vertices.at(-1) : origin;
      const world = view.world(pixel);
      if (!start || !world) return null;
      const startPixel = view.screen(start);
      if ($('drawSnap').checked && state.walls.length &&
          Math.hypot(startPixel.x - pixel.x, startPixel.y - pixel.y) <= SNAP_PX) {
        version++;
        queued = null;
        view.sketch({ marker: start });
        announce('Current endpoint · Move away to set the wall direction.');
        return null;
      }
      const ortho = tool === 'wall' && $('drawOrtho').checked;
      // For one connected boundary, only the start vertex can legally be used
      // as the end of a new wall. Other vertices remain alignment references.
      const vertices = state.room.vertices.filter((_, index) => index < state.walls.length);
      const constrained = constrainPoint(start, world, vertices, view, {
        ortho, snap: $('drawSnap').checked && tool === 'wall', grid: $('drawGrid').checked,
        canSnapVertex: vertex => state.walls.length >= 2 && vertex.id === state.room.vertices[0].id,
      });
      return { ...constrained, ortho, payload: {
        kind: tool === 'rectangle' ? 'rectangle' : 'wall', start, end: constrained.end, revision: state.revision,
      } };
    }

    async function hold(candidate) {
      provisional = candidate;
      $('exactWidth').value = $('exactLength').value = $('exactAngle').value = '';
      const order = ++version;
      queued = null;
      const response = await readSketch(candidate.payload);
      if (order !== version || !active || provisional !== candidate || !response) return;
      if (!response.ok) {
        provisional = null;
        announce(response.errors[0].message, true);
        return;
      }
      const next = response.data;
      const rectangle = next.kind === 'rectangle';
      $('exactTitle').textContent = rectangle ? 'Rectangle measurements' : 'Wall measurements';
      $('exactWidthLabel').hidden = !rectangle;
      $('exactAngleLabel').hidden = rectangle || candidate.ortho;
      $('exactAngle').disabled = rectangle || candidate.ortho;
      $('exactWidth').placeholder = next.requiresExact ? '' : next.width ?? '';
      $('exactLength').placeholder = next.requiresExact ? '' : rectangle ? next.depth : next.length;
      $('exactAngle').placeholder = next.angle ?? '';
      form.hidden = false;
      paint(candidate, next);
      (rectangle ? $('exactWidth') : $('exactLength')).focus({ preventScroll: true });
    }

    let applying = false;
    async function confirm(useSnap = false) {
      if (!provisional || applying || isBusy()) return;
      applying = true;
      const candidate = provisional;
      const data = payload(candidate, !useSnap);
      try {
        const response = await readSketch(data);
        if (provisional !== candidate || !response) return;
        if (!response.ok) { showError(response.errors[0].message); return; }
        const next = response.data;
        const accepted = await commit(data, next);
        if (accepted) { cancel(); svg.focus({ preventScroll: true }); }
      } finally { applying = false; }
    }

    listen(svg, 'pointerdown', event => {
      if (!active || !getSnapshot() || isBusy() || gesture) return;
      const pixel = screenPoint(event);
      if (event.button === 1 || (event.button === 0 && tool === 'hand')) {
        event.preventDefault();
        gesture = { kind: 'pan', pointerId: event.pointerId, previous: pixel };
        svg.classList.add('panning');
      } else {
        if (svg.dataset.referenceTool || svg.dataset.elementTool || event.target.closest('[data-element-id]')) return;
        const state = getSnapshot();
        if (event.button !== 0 || provisional || !['wall', 'rectangle'].includes(tool)) return;
        if (state.validation.closed || (tool === 'rectangle' && state.walls.length)) { announce(instructions(), true); return; }
        const first = !state.walls.length && !origin;
        if (first) {
          origin = view.world(pixel);
          if ($('drawGrid').checked && view.gridStepMm) {
            const step = view.gridStepMm;
            origin = { x: Math.round(origin.x / step) * step, y: Math.round(origin.y / step) * step };
          }
          view.sketch({ anchor: origin });
          announce('Start placed. Move to the endpoint.');
        }
        gesture = { kind: 'draw', pointerId: event.pointerId, first, pixel };
      }
      if (event.isTrusted) svg.setPointerCapture(event.pointerId);
    });
    listen(svg, 'pointermove', event => {
      if (!active || isBusy()) return;
      const pixel = screenPoint(event);
      if (gesture?.kind === 'pan') {
        if (event.pointerId !== gesture.pointerId) return;
        const last = gesture.previous;
        view.translate(pixel.x - last.x, pixel.y - last.y);
        gesture.previous = pixel;
        viewportChanged();
        positionForm(proposal?.end ?? proposal?.points?.[2]);
        return;
      }
      if (svg.dataset.referenceTool || svg.dataset.elementTool || provisional || !['wall', 'rectangle'].includes(tool)) return;
      const state = getSnapshot();
      if (!state || state.validation.closed || (tool === 'rectangle' && state.walls.length)) return;
      const item = candidateAt(pixel);
      if (item) queuePreview(item);
    });
    listen(svg, 'pointerup', event => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const finished = gesture;
      gesture = null;
      svg.classList.remove('panning');
      if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
      if (finished.kind !== 'draw') return;
      const pixel = screenPoint(event);
      if (finished.first && Math.hypot(pixel.x - finished.pixel.x, pixel.y - finished.pixel.y) < DRAG_PX) return;
      const item = candidateAt(pixel);
      if (item) void hold(item);
    });
    listen(svg, 'pointercancel', () => cancel());
    listen(svg, 'auxclick', event => { if (active && event.button === 1) event.preventDefault(); });
    listen(svg, 'wheel', event => {
      if (!active) return;
      event.preventDefault();
      view.zoom(Math.exp(-Math.max(-400, Math.min(400, event.deltaY)) / 500), screenPoint(event));
      viewportChanged();
      positionForm(proposal?.end ?? proposal?.points?.[2]);
    }, { passive: false });
    for (const button of document.querySelectorAll('[data-mode]')) listen(button, 'click', () => setMode(button.dataset.mode));
    for (const button of toolbar.querySelectorAll('[data-tool]')) listen(button, 'click', () => choose(button.dataset.tool));
    for (const button of toolbar.querySelectorAll('[data-command]')) listen(button, 'click', () => {
      $(button.dataset.command).click();
      positionForm(proposal?.end ?? proposal?.points?.[2]);
    });
    for (const id of ['exactLength', 'exactWidth', 'exactAngle']) listen($(id), 'input', () => {
      if (provisional) queuePreview(provisional, true);
    });
    listen(form, 'submit', event => { event.preventDefault(); void confirm(); });
    listen($('useSnapped'), 'click', () => void confirm(true));
    listen($('cancelDrawing'), 'click', () => { cancel(); svg.focus({ preventScroll: true }); });
    listen(window, 'resize', () => positionForm(proposal?.end ?? proposal?.points?.[2]));
    listen(window, 'pagehide', () => { cancel(); handlers.abort(); }, { once: true });

    return {
      get active() { return active; },
      cancel,
      choose,
      showError,
      setMode,
      sync(state) {
        if (lastRevision !== state.revision && active) cancel();
        lastRevision = state.revision;
        syncTools();
      },
      shortcut(key) {
      if (!active || isBusy()) return false;
        if (key === 'o') { $('drawOrtho').checked = !$('drawOrtho').checked; announce($('drawOrtho').checked ? 'Ortho on.' : 'Ortho off.'); }
        else if (keys[key]) choose(keys[key]);
        else return false;
        return true;
      },
    };
  }

  const api = { constrainPoint, createWorkspace };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.roomDrawing = api;
})(globalThis);
