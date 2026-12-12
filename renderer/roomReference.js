'use strict';
/* global roomReference, pup */

((root) => {
  function createWorkspace({ view, svg, getSnapshot, tracing, isBusy, commit, confirm, prepareTools, viewportChanged }) {
    const $ = id => document.getElementById(id);
    const controls = $('referenceControls'), options = $('referenceOptions'), form = $('referenceMeasureForm');
    const status = $('referenceStatus'), distance = $('referenceDistance');
    const events = new AbortController();
    const listen = (node, name, handler, settings) => node.addEventListener(name, handler, { ...settings, signal: events.signal });
    const number = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 10 });
    let reference, url, requestedId, generation = 0, revision, mode, points, drag, frame, previewPosition;
    let importing = false, measuring = false;

    function announce(message, error = false) {
      status.textContent = message;
      status.classList.toggle('error', error);
    }

    async function request(action, payload) {
      const response = await pup.roomPlanner(action, payload);
      if (!response.ok) throw new Error(response.errors[0].message);
      return response.data;
    }

    function cancel() {
      const active = Boolean(mode || drag || !form.hidden);
      if (drag && svg.hasPointerCapture(drag.id)) svg.releasePointerCapture(drag.id);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      drag = previewPosition = mode = points = null;
      delete svg.dataset.referenceTool;
      form.hidden = true;
      $('moveReference').setAttribute('aria-pressed', 'false');
      view.referencePreview(null);
      return active;
    }

    function syncControls() {
      const active = tracing(), ready = Boolean(reference && url && reference.visible);
      controls.hidden = !active;
      options.hidden = !reference;
      $('referenceHelp').hidden = Boolean(reference);
      $('importReference').textContent = reference ? '▧ Replace Reference…' : '▧ Import Reference Image…';
      $('importReference').disabled = importing || isBusy();
      if (!reference) return;
      $('referenceName').textContent = reference.name + ' · ' + reference.width + ' × ' + reference.height + ' px';
      $('referenceScale').textContent = reference.calibration ?
        'Calibrated · ' + number.format(reference.scale) + ' mm/px · ' + number.format(reference.calibration.millimetres) + ' mm measured' :
        'Uncalibrated · Enter exact wall dimensions until calibrated.';
      $('referenceVisible').checked = reference.visible;
      $('referenceLocked').checked = reference.locked;
      $('referenceOpacity').value = Math.round(reference.opacity * 100);
      $('referenceRotation').value = Number(reference.rotation.toFixed(6));
      for (const id of ['calibrateReference', 'verifyReference', 'fitReference', 'moveReference',
        'alignReferenceHorizontal', 'alignReferenceVertical']) $(id).disabled = !ready || isBusy();
      $('verifyReference').disabled ||= !reference.calibration;
      for (const id of ['moveReference', 'alignReferenceHorizontal', 'alignReferenceVertical', 'resetReferenceRotation',
        'referenceRotation', 'rotateReference']) $(id).disabled ||= reference.locked;
      for (const id of ['resetReferenceRotation', 'referenceRotation', 'rotateReference']) $(id).disabled = reference.locked || isBusy();
    }

    function releaseUrl() {
      if (url) URL.revokeObjectURL(url);
      url = null;
    }

    async function loadAsset(id, token) {
      try {
        const asset = await request('reference-asset', { id });
        if (token !== generation || reference?.id !== id || events.signal.aborted) return;
        releaseUrl();
        url = URL.createObjectURL(new Blob([asset.bytes], { type: asset.mime }));
        view.setReference(reference, url);
        if (!getSnapshot().walls.length && tracing()) {
          view.fitReference();
          viewportChanged();
        }
      } catch (error) {
        if (token === generation) { requestedId = null; announce(error.message, true); }
      } finally {
        if (token === generation) syncControls();
      }
    }

    function sync(snapshot, restart = false) {
      const next = snapshot.reference;
      const changedImage = restart || next?.id !== reference?.id;
      const changedAppearance = next?.visible !== reference?.visible;
      if (changedImage || revision !== snapshot.revision || changedAppearance) cancel();
      if (changedImage) {
        generation++;
        requestedId = null;
        releaseUrl();
      }
      reference = next;
      revision = snapshot.revision;
      view.setReference(reference, url);
      syncControls();
      if (reference && !url && requestedId !== reference.id) {
        requestedId = reference.id;
        void loadAsset(reference.id, generation);
      }
    }

    function syncMode() {
      if (!tracing()) cancel();
      syncControls();
    }

    async function importFrom(load) {
      if (!tracing() || importing || isBusy()) return;
      importing = true;
      syncControls();
      try {
        const file = await load();
        if (!file || events.signal.aborted || !tracing()) return;
        const { bytes, name } = file;
        const info = roomReference.inspectImage(bytes, name);
        let bitmap;
        try { bitmap = await createImageBitmap(new Blob([bytes], { type: info.mime })); }
        catch { throw new Error('DeskPup could not decode the image. Open it in an image editor and export a new PNG or JPEG.'); }
        let width, height;
        try {
          ({ width, height } = bitmap);
          roomReference.verifyDecodedSize(info, width, height);
        } finally { bitmap.close(); }
        if (!tracing() || events.signal.aborted) return;
        const saved = await commit('reference-import', { bytes, name, width, height }, { onError: message => announce(message, true) });
        if (saved) {
          controls.open = true;
          announce('Reference imported. Calibrate a known dimension before tracing from the image.');
        }
      } catch (error) {
        controls.open = true;
        announce(error.message, true);
      } finally {
        importing = false;
        syncControls();
      }
    }

    function importFile(file) {
      return importFrom(async () => {
        if (file.size > roomReference.MAX_BYTES) throw new Error('The image exceeds 16 MB. Export a smaller copy and try again.');
        return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
      });
    }

    function change(action, changes, success) {
      if (!reference) return Promise.resolve(false);
      return commit(action, { id: reference.id, revision, ...changes }, { onError: message => announce(message, true) })
        .then(saved => {
          if (saved && success) announce(success);
          return saved;
        });
    }

    function start(next) {
      if (!tracing() || !reference?.visible || !url || isBusy()) return;
      cancel();
      prepareTools();
      mode = next;
      points = [];
      svg.dataset.referenceTool = next;
      $('moveReference').setAttribute('aria-pressed', String(next === 'move'));
      announce(next === 'move' ? 'Drag the image to position it. Press Esc to exit the move tool.' :
        'Click the first endpoint of the reference line.');
      svg.focus({ preventScroll: true });
    }

    function screenPoint(event) {
      return view.pointer(event);
    }

    function pick(event) {
      if (!mode || mode === 'move' || points.length >= 2 || isBusy()) return;
      const world = view.world(screenPoint(event));
      if (!world) return;
      const image = roomReference.worldToPixel(reference, world);
      if (!roomReference.insideImage(reference, image)) { announce('Click a point inside the reference image.', true); return; }
      if (points[0] && Math.hypot(points[0].x - image.x, points[0].y - image.y) <= 1e-6) {
        announce('Choose a different second endpoint.', true);
        return;
      }
      points.push(image);
      view.referencePreview({ points });
      if (points.length === 1) { announce('Click the second endpoint.'); return; }
      const [first, second] = points;
      if (mode.startsWith('align-')) {
        void change('reference-align', { first, second, axis: mode.slice(6) }, 'Reference line aligned.');
        return;
      }
      form.hidden = false;
      distance.value = '';
      $('acceptReferenceMeasure').textContent = mode === 'verify' ? 'Check measurement' : 'Confirm calibration';
      announce('Enter the known physical distance between the points.');
      distance.focus({ preventScroll: true });
    }

    async function applyMeasurement() {
      if (!mode || !points || points.length !== 2 || measuring || isBusy()) return;
      const operation = mode, pair = [...points];
      const before = { id: reference.id, revision, first: pair[0], second: pair[1], distance: distance.value };
      measuring = true;
      try {
        if (operation === 'verify') {
          const verified = await request('reference-verify', before);
          if (mode !== operation || reference?.id !== before.id || revision !== before.revision) return;
          cancel();
          announce('Measured ' + verified.measured + ' · Expected ' + verified.expected + ' · Difference ' + verified.difference +
            (verified.inconsistent ? '. Scale differs here. A photo or distorted scan can vary across the image.' : '. Within the verification tolerance.'), verified.inconsistent);
          view.referencePreview({ points: pair, label: verified.measured });
          return;
        }
        if (!await change('reference-calibrate', { ...before, confirmed: true })) return;
        if (!getSnapshot().walls.length) { view.fitReference(); viewportChanged(); }
        view.referencePreview({ points: pair, label: before.distance.trim() });
        announce('Scale calibrated and reference locked. Verify another known dimension if the drawing may be distorted.');
      } catch (error) { announce(error.message, true); }
      finally { measuring = false; }
    }

    listen(form, 'submit', event => {
      event.preventDefault();
      if (mode === 'calibrate' && getSnapshot().walls.length && !isBusy() && !measuring) {
        confirm(accepted => { if (accepted) void applyMeasurement(); }, 'Recalibrate the reference?',
          'The image scale will change. Confirmed walls and elements keep their measurements.', 'Recalibrate reference');
      } else void applyMeasurement();
    });

    listen(svg, 'pointerdown', event => {
      if (!mode || event.button !== 0) return;
      event.stopImmediatePropagation();
      if (mode !== 'move' || reference?.locked || isBusy()) return;
      const start = view.world(screenPoint(event));
      if (!start || !roomReference.insideImage(reference, roomReference.worldToPixel(reference, start))) return;
      drag = { id: event.pointerId, start, reference };
      if (event.isTrusted) svg.setPointerCapture(event.pointerId);
    }, { capture: true });
    listen(svg, 'click', event => {
      if (!mode || event.button !== 0) return;
      event.stopImmediatePropagation();
      pick(event);
    }, { capture: true });
    listen(svg, 'pointermove', event => {
      if (!drag || event.pointerId !== drag.id) return;
      const point = view.world(screenPoint(event));
      if (!point) return;
      previewPosition = { x: drag.reference.x + point.x - drag.start.x, y: drag.reference.y + point.y - drag.start.y };
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (drag && previewPosition) view.referencePreview({ transform: { ...drag.reference, ...previewPosition } });
      });
    });
    listen(svg, 'pointerup', event => {
      if (!drag || event.pointerId !== drag.id) return;
      const moved = drag;
      const point = view.world(screenPoint(event));
      cancel();
      if (!point || Math.hypot(point.x - moved.start.x, point.y - moved.start.y) <= 1e-6) return;
      void change('reference-move', { x: moved.reference.x + point.x - moved.start.x, y: moved.reference.y + point.y - moved.start.y },
        'Reference moved.');
    });
    listen(svg, 'pointercancel', () => { if (drag) cancel(); });

    listen($('importReference'), 'click', () => void importFrom(() => request('reference-choose')));
    listen($('calibrateReference'), 'click', () => start('calibrate'));
    listen($('verifyReference'), 'click', () => start('verify'));
    listen($('moveReference'), 'click', () => { if (mode === 'move') cancel(); else start('move'); });
    listen($('alignReferenceHorizontal'), 'click', () => start('align-horizontal'));
    listen($('alignReferenceVertical'), 'click', () => start('align-vertical'));
    listen($('fitReference'), 'click', () => { view.fitReference(); viewportChanged(); });
    listen($('removeReference'), 'click', () => void change('reference-remove', {}, 'Reference removed. Undo can restore it.'));
    listen($('referenceVisible'), 'change', event => void change('reference-appearance', { visible: event.target.checked }));
    listen($('referenceLocked'), 'change', event => void change('reference-lock', { locked: event.target.checked }));
    listen($('referenceOpacity'), 'input', event => view.referenceOpacity(event.target.valueAsNumber / 100));
    listen($('referenceOpacity'), 'change', event => void change('reference-appearance', { opacity: event.target.valueAsNumber / 100 }));
    listen($('referenceRotationForm'), 'submit', event => {
      event.preventDefault();
      void change('reference-rotate', { rotation: $('referenceRotation').valueAsNumber }, 'Reference rotated.');
    });
    listen($('resetReferenceRotation'), 'click', () => void change('reference-rotate', { rotation: 0 }, 'Reference rotation reset.'));

    listen(document, 'dragover', event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); });
    listen(document, 'drop', event => {
      const files = event.dataTransfer?.files;
      if (!files?.length) return;
      event.preventDefault();
      if (tracing() && event.target instanceof Element && event.target.closest('#planViewport')) void importFile(files[0]);
    });
    listen(document, 'paste', event => {
      if (!tracing()) return;
      const editable = event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"]');
      if (editable && event.clipboardData?.types.includes('text/plain')) return;
      const file = [...(event.clipboardData?.files ?? [])].find(file => file.type.startsWith('image/'));
      if (file) { event.preventDefault(); void importFile(file); }
    });
    listen(window, 'pagehide', () => { cancel(); releaseUrl(); events.abort(); }, { once: true });

    return { cancel, sync, syncMode };
  }

  root.roomReferenceWorkspace = { createWorkspace };
})(globalThis);
