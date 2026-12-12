'use strict';

((root) => {
  const NS = 'http://www.w3.org/2000/svg';
  const OPENINGS = ['door', 'window'];
  const PX_SNAP = 8;
  const EPS = 1e-6;
  const statusLabel = { concealed: 'Concealed', unresolved: 'Unresolved', opening: 'Opening', unmodeled: 'Reveal depth unspecified' };

  function node(name, attrs = {}, text) {
    const item = document.createElementNS(NS, name);
    for (const [key, value] of Object.entries(attrs)) item.setAttribute(key, value);
    if (text !== undefined) item.textContent = text;
    return item;
  }

  const line = (a, b, className) => node('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: className });
  const points = list => list.map(p => p.x + ',' + p.y).join(' ');
  const text = (at, label, className) => node('text', { x: at.x, y: at.y, class: className }, label);
  const point = (x, y) => ({ x, y });

  function nearest(value, targets, scale) {
    let best = value, threshold = PX_SNAP / scale;
    for (const target of targets) {
      const distance = Math.abs(target - value);
      if (distance <= threshold) { best = target; threshold = distance; }
    }
    return { value: best, snapped: best !== value || targets.includes(value) };
  }

  function moveCandidate(frame, section, dx, dy, scale, snapping, vertical) {
    const width = section.right - section.left, height = section.top - section.bottom;
    let offset = section.left + dx;
    let bottom = vertical ? section.bottom + dy : undefined;
    const guides = {};
    if (snapping) {
      const siblings = frame.sections.filter(item => item.id !== section.id && !item.invalid);
      const edges = [0, frame.length, ...siblings.flatMap(item => [item.left, item.right])];
      const target = nearest(offset, edges.flatMap(x => [x, x - width]), scale);
      offset = target.value;
      if (target.snapped) guides.x = edges.includes(offset) ? offset : offset + width;
      if (vertical) {
        const slope = (frame.endHeight - frame.startHeight) / frame.length;
        const localCeiling = frame.startHeight + Math.min(offset * slope, (offset + width) * slope);
        const levels = [0, localCeiling, ...siblings.flatMap(item => [item.bottom, item.top])];
        const level = nearest(bottom, levels.flatMap(y => [y, y - height]), scale);
        bottom = level.value;
        if (level.snapped) guides.y = levels.includes(bottom) ? bottom : bottom + height;
      }
    }
    return { payload: { id: section.id, elevationMove: { wallId: frame.id, offset, bottom } }, guides };
  }

  function surfaceStyle(face) {
    return !face ? 'plain' : face.state === 'exposed' ? face.included ? 'included' : 'excluded' : face.state;
  }

  function createWorkspace({ getSnapshot, getWall, getElement, selectWall, elements, readPreview, commit, isBusy, cameraOps }) {
    const $ = id => document.getElementById(id);
    const svg = $('elevationCanvas'), viewport = $('elevationViewport'), mini = $('elevationMiniPlan');
    const layers = ['elevationGeometry', 'elevationAnnotations', 'elevationPreview'].map($);
    const listeners = new AbortController();
    const listen = (target, event, fn, options) => target.addEventListener(event, fn, { ...options, signal: listeners.signal });
    let frame, revision, active = false, camera, manual = false, selectedSurface, gesture, pending, preview, guides;
    let generation = 0, queued, scheduled = 0, waiting = false, suppressClick = false, referenceKey;
    const size = { width: 1, height: 1 };
    const wallPicker = $('elevationWall'), status = $('elevationStatus'), unitPicker = $('elevationUnit');
    unitPicker.replaceChildren(...[...$('roomUnit').options].map(option => option.cloneNode(true)));
    const toScreen = p => cameraOps.project(p, size, camera);
    const toLocal = p => cameraOps.unproject(p, size, camera);

    function setStatus(message, invalid = false) {
      if (message !== status.textContent) status.textContent = message;
      status.classList.toggle('error', invalid);
    }

    function shape(section, face, ghost = false, { map = toScreen, exportMode = false } = {}) {
      const selected = !exportMode && getElement() === section.id;
      const style = OPENINGS.includes(section.type) && !section.invalid ? 'opening' : section.invalid ? 'unresolved' : surfaceStyle(face);
      const attrs = { class: 'elevation-symbol ' + section.type + ' ' + style +
        (selected ? ' selected' : '') + (ghost ? ' ghost' : '') };
      if (!ghost) Object.assign(attrs, { 'data-elevation-element': section.id, role: 'button', tabindex: '0',
        'aria-pressed': String(selected), 'aria-label': section.name + ', ' + section.label });
      const group = node('g', attrs);
      const a = map(point(section.left, section.top)), b = map(point(section.right, section.bottom));
      const w = Math.max(0, b.x - a.x), h = Math.max(0, b.y - a.y);
      const box = { x: a.x, y: a.y, width: w, height: h };
      group.append(node('title', {}, section.name + ' · ' + section.label + (section.contact ? ' · beam intersects wall' : '')));
      group.append(node('rect', { ...box, class: 'elevation-shape' }));
      if (!exportMode && !ghost && $('elevationCoverage').checked && face?.state === 'exposed' && section.faceOrigin !== null) {
        for (const region of face.occlusionRegions ?? []) {
          const a = section.faceOrigin + section.faceDirection * region.left;
          const b = section.faceOrigin + section.faceDirection * region.right;
          const left = Math.max(section.left, Math.min(a, b)), right = Math.min(section.right, Math.max(a, b));
          if (right > left) group.append(coverageRectangle({ ...region, left, right }, 'concealed'));
        }
      }
      if (section.type === 'window') {
        group.append(line(point(a.x + w / 2, a.y), point(a.x + w / 2, b.y), 'window-mullion'),
          line(point(a.x, a.y + h / 2), point(b.x, a.y + h / 2), 'window-mullion'));
      }
      if (section.type === 'niche' && Math.min(w, h) > 8) {
        const inset = Math.min(8, w / 5, h / 5);
        group.append(node('rect', { x: a.x + inset, y: a.y + inset, width: w - 2 * inset, height: h - 2 * inset, class: 'inset-line' }));
      }
      if (section.contact || section.type === 'corner-pillar') {
        group.append(line(a, b, 'section-mark'), line(point(b.x, a.y), point(a.x, b.y), 'section-mark'));
      }
      if (w >= 52 && h >= 26 && !ghost) {
        const label = section.name.length <= 24 ? section.name : section.name.slice(0, 23) + '…';
        const caption = text(point((a.x + b.x) / 2, (a.y + b.y) / 2 + 4), label, 'elevation-caption');
        if (label.length * 6 > w - 8) { caption.setAttribute('textLength', String(w - 8)); caption.setAttribute('lengthAdjust', 'spacingAndGlyphs'); }
        group.append(caption);
      }
      return group;
    }

    function rectangleCorners(region) {
      const { left, right, bottom, top } = region;
      return [point(left, bottom), point(right, bottom), point(right, top), point(left, top)];
    }

    function coverageRectangle(region, type) {
      return node('polygon', { points: points(rectangleCorners(region).map(toScreen)), class: 'coverage-region ' + type });
    }

    function calculatedWallRegions(wall) {
      const polygon = corners => 'M' + corners.map(toScreen).map(point => point.x + ',' + point.y).join('L') + 'Z';
      const cuts = wall.surface.occlusionRegions.map(region => polygon(rectangleCorners(region)));
      const placed = node('path', { d: [polygon(frame.outline), ...cuts].join(' '),
        class: 'coverage-wall-fill ' + surfaceStyle(wall.surface), 'fill-rule': 'evenodd' });
      const regions = wall.deductions.map(deduction => coverageRectangle(deduction.region, deduction.category));
      return [placed, ...regions];
    }

    function horizontal(a, b, y, label) {
      if (b - a < 7) return [];
      const result = [line(point(a, y), point(b, y), 'elevation-dimension-line'),
        line(point(a, y - 4), point(a, y + 4), 'elevation-dimension-line'),
        line(point(b, y - 4), point(b, y + 4), 'elevation-dimension-line')];
      const caption = text(point((a + b) / 2, y - 4), label, 'elevation-caption');
      if (b - a > label.length * 6) result.push(caption);
      return result;
    }

    function vertical(x, top, bottom, label) {
      if (bottom - top < 7) return [];
      const result = [line(point(x, top), point(x, bottom), 'elevation-dimension-line'),
        line(point(x - 4, top), point(x + 4, top), 'elevation-dimension-line'),
        line(point(x - 4, bottom), point(x + 4, bottom), 'elevation-dimension-line')];
      const cx = x + 4, cy = (top + bottom) / 2;
      if (bottom - top > label.length * 6) {
        const caption = text(point(cx, cy), label, 'elevation-caption');
        caption.setAttribute('transform', 'rotate(-90 ' + cx + ' ' + cy + ')');
        result.push(caption);
      }
      return result;
    }

    function drawAnnotations(frame, section, map = toScreen, exportMode = false) {
      if (!exportMode && !$('elevationDimensions').checked) return [];
      const [start, end, topEnd, topStart] = frame.outline.map(map);
      const result = [
        ...horizontal(start.x, end.x, start.y + 34, frame.dimensions.length),
        ...vertical(start.x - 23, topStart.y, start.y, frame.dimensions.start),
        text(point(start.x, start.y + 17), 'START', 'elevation-orientation'),
        text(point(end.x, end.y + 17), 'END', 'elevation-orientation end'),
        text(point((start.x + end.x) / 2, start.y + 17), 'FLOOR', 'elevation-caption'),
        text(point((topStart.x + topEnd.x) / 2, (topStart.y + topEnd.y) / 2 - 8), 'CEILING', 'elevation-caption'),
      ];
      if (frame.startHeight !== frame.endHeight) result.push(...vertical(end.x + 20, topEnd.y, end.y, frame.dimensions.end));
      if (!section) return result;
      const a = map(point(section.left, section.top)), b = map(point(section.right, section.bottom));
      const measurements = section.measurements;
      const slope = (frame.endHeight - frame.startHeight) / frame.length;
      const ceiling = map(point(0, frame.startHeight + Math.min(section.left * slope, section.right * slope))).y;
      result.push(...horizontal(a.x, b.x, Math.max(Math.min(topStart.y, topEnd.y) + 10, a.y - 7), measurements.width),
        ...horizontal(start.x, a.x, start.y + 52, measurements.start),
        ...horizontal(b.x, end.x, start.y + 52, measurements.end),
        ...vertical(b.x + 10, a.y, b.y, measurements.height),
        ...vertical(b.x + 22, b.y, start.y, measurements.floor),
        ...vertical(a.x - 9, ceiling, a.y, measurements.ceiling));
      return result;
    }

    function drawGhost() {
      const layer = layers[2];
      if (!active || !frame || !camera) { layer.replaceChildren(); return; }
      const children = [];
      if (guides?.x !== undefined) {
        const x = toScreen(point(guides.x, 0)).x;
        children.push(line(point(x, 0), point(x, size.height), 'snap-guide'));
      }
      if (guides?.y !== undefined) {
        const y = toScreen(point(0, guides.y)).y;
        children.push(line(point(0, y), point(size.width, y), 'snap-guide'));
      }
      if (preview && preview.wallId === frame.id && Number.isFinite(preview.bottomMm) && Number.isFinite(preview.topMm)) {
        children.push(shape({ id: preview.id, name: preview.name, label: preview.label, type: preview.type,
          left: preview.offsetMm, right: preview.offsetMm + preview.widthMm, bottom: preview.bottomMm, top: preview.topMm,
          invalid: preview.validation.errors.length > 0 }, null, true));
      }
      layer.replaceChildren(...children);
    }

    function draw() {
      if (!active || !frame) { layers.forEach(layer => layer.replaceChildren()); return; }
      const focused = document.activeElement?.dataset.elevationElement;
      size.width = Math.max(1, viewport.clientWidth);
      size.height = Math.max(1, viewport.clientHeight);
      svg.setAttribute('viewBox', '0 0 ' + size.width + ' ' + size.height);
      svg.classList.toggle('coverage-on', $('elevationCoverage').checked);
      if (!camera || !manual) {
        camera = cameraOps.fitCamera({ minX: -frame.length * 0.04, maxX: frame.length * 1.04, minY: -140,
          maxY: Math.max(frame.startHeight, frame.endHeight) + 100 }, size, null);
      }
      const origin = toScreen(point(0, 0));
      const pattern = $('elevationGrid');
      const spacing = Math.max(16, 10 ** Math.round(Math.log10(38 / camera.scale)) * camera.scale);
      for (const [key, value] of Object.entries({ width: spacing, height: spacing, x: origin.x % spacing, y: origin.y % spacing })) {
        pattern.setAttribute(key, value);
      }
      pattern.firstElementChild.setAttribute('d', 'M' + spacing + ' 0H0V' + spacing);
      $('elevationGridFill').classList.toggle('invisible', !$('elevationGridOption').checked);

      const snapshot = getSnapshot();
      const wall = snapshot.netSurfaces.walls.find(wall => wall.id === frame.id);
      const coverage = Boolean(wall && $('elevationCoverage').checked);
      const geometry = node('polygon', { points: points(frame.outline.map(toScreen)), class: 'elevation-wall ' + surfaceStyle(frame.surface) +
        (coverage ? ' calculated-outline' : '') +
        (selectedSurface === frame.surface.id ? ' surface-selected' : ''), 'data-elevation-wall': frame.id, tabindex: '0',
        role: 'button', 'aria-label': 'Select original wall surface' });
      const allFaces = snapshot.elevations.faces;
      const filled = frame.sections.map(section => {
        const face = allFaces[section.id]?.find(face => face.id === section.faceId);
        const report = snapshot.netSurfaces.elements.find(item => item.id === section.id);
        const symbol = shape({ ...section, invalid: section.invalid || report?.valid === false }, face);
        if (face && face.id === selectedSurface) symbol.classList.add('surface-selected');
        return symbol;
      });
      layers[0].replaceChildren(...(coverage ? calculatedWallRegions(wall) : []), geometry, ...filled);
      layers[1].replaceChildren(...drawAnnotations(frame, frame.sections.find(section => section.id === getElement())));
      if (focused) filled.find(symbol => symbol.dataset.elevationElement === focused)?.focus({ preventScroll: true });
      drawGhost();
    }

    function miniPlan(snapshot) {
      const focus = document.activeElement?.dataset.miniWall;
      const miniSize = { width: 155, height: 86 };
      const miniCamera = cameraOps.fitCamera(snapshot.bounds, miniSize, null);
      const project = p => cameraOps.project(p, miniSize, miniCamera);
      const vertices = snapshot.room.vertices.map(project);
      const children = snapshot.validation.validClosed ? [node('polygon', { points: points(vertices), class: 'floor-fill' })] : [];
      const first = vertices[0];
      const groups = snapshot.walls.map((wall, i) => {
        const a = vertices[i], b = vertices[i + 1];
        const group = node('g', { 'data-mini-wall': wall.id, role: 'button', tabindex: '0', 'aria-label': 'View ' + wall.name,
          'aria-pressed': String(wall.id === frame?.id), class: 'mini-wall' + (wall.id === frame?.id ? ' selected' : '') });
        const center = point((a.x + b.x) / 2, (a.y + b.y) / 2);
        group.append(node('title', {}, wall.label + ' · ' + wall.name), line(a, b, 'mini-hit'), line(a, b, 'mini-line'),
          text(point(center.x, center.y - 4), wall.label, 'mini-label'));
        return group;
      });
      mini.replaceChildren(...children, ...groups, node('circle', { cx: first.x, cy: first.y, r: 3, class: 'mini-origin' }));
      if (focus) groups.find(group => group.dataset.miniWall === focus)?.focus({ preventScroll: true });
    }

    function describeSection(section) {
      if (!section) return '';
      const m = section.measurements;
      const facts = ['Width ' + m.width, 'height ' + m.height, 'from start ' + m.start, 'from end ' + m.end,
        (section.type === 'window' ? 'sill ' : 'base ') + m.floor, 'top ' + m.top, 'below ceiling ' + m.ceiling];
      if (m.depth) facts.push('depth ' + m.depth);
      if (section.contact) facts.push('beam section at this wall');
      return facts.join(' · ');
    }

    function faceRows(list, faces, id) {
      const focused = document.activeElement?.dataset.surfaceControl;
      const children = [];
      for (const face of faces) {
        const row = document.createElement('li'), select = document.createElement('button'), detail = document.createElement('small');
        select.type = 'button';
        select.dataset.pickSurface = face.id;
        select.dataset.surfaceControl = face.id;
        select.setAttribute('aria-pressed', String(selectedSurface === face.id));
        select.textContent = face.name;
        detail.textContent = [statusLabel[face.state] ?? (face.included ? 'Exposed · included' : 'Exposed · excluded'), face.size].filter(Boolean).join(' · ');
        const label = document.createElement('label'), check = document.createElement('input');
        label.className = 'surface-include';
        label.title = 'Include ' + face.name + ' for wallpaper';
        check.type = 'checkbox';
        check.checked = face.included;
        check.disabled = face.state !== 'exposed' || isBusy() || elements.dirty;
        check.setAttribute('aria-label', label.title);
        check.dataset.surfaceControl = 'toggle:' + face.id;
        check.addEventListener('change', async () => {
          let saved;
          if (id) saved = await commit('save-element', { id, revision: getSnapshot().revision, values: { coverage: { [face.face]: check.checked } } });
          else saved = await commit('edit', { id: frame.id, included: check.checked });
          if (!saved) check.checked = face.included;
        });
        label.append(check);
        row.dataset.surfaceId = face.id;
        row.dataset.surfaceState = face.state;
        row.append(select, label, detail);
        children.push(row);
      }
      list.replaceChildren(...children);
      if (focused) [...list.querySelectorAll('[data-surface-control]')].find(control => control.dataset.surfaceControl === focused)?.focus({ preventScroll: true });
    }

    function drawFace(face) {
      $('faceInspection').hidden = !face;
      if (!face) return;
      const target = $('faceDiagram');
      const [width, height] = face.sizeMm ?? [];
      $('faceCaption').textContent = face.name + (face.size ? ' · ' + face.size : ' · Dimensions unavailable');
      if (!(width > 0 && height > 0)) { target.replaceChildren(); return; }
      const scale = Math.min(196 / width, 87 / height);
      target.replaceChildren(node('rect', { x: 115 - width * scale / 2, y: 58 - height * scale / 2,
        width: width * scale, height: height * scale, class: 'face-shape ' + surfaceStyle(face) }));
    }

    function refreshInspector() {
      if (!active) return;
      const snapshot = getSnapshot();
      if (!snapshot) return;
      const item = snapshot.elements.find(item => item.id === getElement());
      const section = frame?.sections.find(section => section.id === item?.id);
      const faces = item ? snapshot.elevations.faces[item.id] ?? [] : [];
      $('elementFaceTitle').textContent = item ? item.name + ' · ' + item.label : 'Element faces';
      const note = section ? describeSection(section) : item ?
        item.label + ' · ' + item.dimensions + '. Inspect its faces here or edit its position in properties.' :
        'Select an element in this elevation or in the architectural elements list.';
      const issues = item ? [...item.validation.errors, ...item.validation.warnings].map(issue => issue.message) : [];
      $('elementFaceHint').textContent = [note, ...issues].filter(Boolean).join(' ');
      $('elementFaceHint').classList.toggle('error', Boolean(item?.validation.errors.length));
      faceRows($('wallSurface'), frame ? [frame.surface] : []);
      faceRows($('elementSurfaces'), faces, item?.id);
      drawFace(faces.find(face => face.id === selectedSurface));
    }

    function refreshControls(snapshot) {
      const index = snapshot.walls.findIndex(wall => wall.id === frame?.id);
      const wall = snapshot.walls[index];
      const key = snapshot.walls.map(wall => wall.id + '=' + wall.name).join('\0');
      if (referenceKey !== key || !wallPicker.options.length && !snapshot.walls.length) {
        wallPicker.replaceChildren(...snapshot.walls.map(wall => new Option(wall.label + ' · ' + wall.name, wall.id)));
        if (!snapshot.walls.length) wallPicker.append(new Option('No walls', ''));
        referenceKey = key;
      }
      wallPicker.value = frame?.id ?? '';
      wallPicker.disabled = isBusy() || !wall;
      $('previousWall').disabled = isBusy() || index < 1;
      $('nextWall').disabled = isBusy() || !wall || index === snapshot.walls.length - 1;
      $('elevationTitle').textContent = wall ? wall.label + ' · ' + wall.name : 'Wall elevation';
      $('elevationWallInfo').textContent = wall ? wall.length + ' wide · ' + wall.height + ' high · Start at left' : '';
      $('emptyElevation').hidden = Boolean(frame);
      $('elevationUndo').disabled = isBusy() || !snapshot.canUndo;
      $('elevationRedo').disabled = isBusy() || !snapshot.canRedo;
      unitPicker.value = snapshot.room.measurementUnit;
    }

    function sync() {
      if (!active) return;
      const snapshot = getSnapshot();
      if (!snapshot) return;
      const next = snapshot.elevations.walls[getWall()] ?? null;
      if (next?.id !== frame?.id) {
        camera = null;
        manual = false;
        selectedSurface = null;
      }
      if (next?.id !== frame?.id || snapshot.revision !== revision) {
        invalidate();
        updatePreview(null);
        revision = snapshot.revision;
      }
      frame = next;
      refreshControls(snapshot);
      miniPlan(snapshot);
      refreshInspector();
      draw();
    }

    function navigating(delta) {
      const walls = getSnapshot()?.walls ?? [];
      const target = walls[walls.findIndex(wall => wall.id === frame?.id) + delta];
      if (target) selectWall(target.id);
    }

    function invalidate() {
      generation++;
      queued = null;
      if (scheduled) cancelAnimationFrame(scheduled);
      scheduled = 0;
      if (gesture && svg.hasPointerCapture(gesture.pointer)) svg.releasePointerCapture(gesture.pointer);
      gesture = null;
      svg.classList.remove('is-panning');
    }

    function updatePreview(item) {
      if (!active) return;
      preview = item;
      if (!item) {
        pending = null;
        guides = null;
      }
      const errors = item?.validation.errors ?? [];
      setStatus(errors.length ? errors.map(error => error.message).join(' ') :
        pending ? 'Confirm the move or refine its measurements in the element editor.' :
          item ? 'Preview · save the element to apply changes.' : 'Select an element to inspect it. Drag attached elements to preview a move.', Boolean(errors.length));
      $('elevationDraftActions').hidden = !pending;
      $('elevationConfirm').disabled = isBusy() || Boolean(errors.length);
      drawGhost();
    }

    function enqueue(candidate, final = false) {
      queued = { ...candidate, final, revision, token: ++generation };
      if (!waiting && !scheduled) scheduled = requestAnimationFrame(flush);
    }

    async function flush() {
      scheduled = 0;
      const latest = queued;
      queued = null;
      if (!latest) return;
      waiting = true;
      try {
        const item = await readPreview(latest.payload);
        if (latest.token !== generation || !active || latest.revision !== revision) return;
        if (!item || item.revision !== revision) {
          updatePreview(null);
          setStatus('The movement preview could not be validated.', true);
          return;
        }
        if (latest.final) {
          elements.stageElevation(latest.payload, item);
          pending = latest.payload;
          refreshInspector();
        }
        guides = latest.guides;
        updatePreview(item);
      } finally {
        waiting = false;
        if (queued && !scheduled) scheduled = requestAnimationFrame(flush);
      }
    }

    function canvasPoint(event) {
      return cameraOps.pointer(svg, event);
    }

    function activate(hit) {
      const section = frame?.sections.find(section => section.id === hit.closest('[data-elevation-element]')?.dataset.elevationElement);
      if (section) {
        elements.select(section.id, false);
        selectedSurface = section.faceId ?? getSnapshot().elevations.faces[section.id]?.[0]?.id;
      } else if (frame && hit.closest('[data-elevation-wall]')) selectedSurface = frame.surface.id;
      else return;
      refreshInspector();
      draw();
    }

    listen(svg, 'click', event => {
      if (!suppressClick && !isBusy() && !$('elevationPan').matches('[aria-pressed="true"]')) activate(event.target);
    });
    listen(svg, 'keydown', event => {
      if (!['Enter', ' '].includes(event.key)) return;
      if (!event.target.closest('[data-elevation-element], [data-elevation-wall]')) return;
      event.preventDefault();
      activate(event.target);
    });
    listen(mini, 'click', event => {
      const id = event.target.closest('[data-mini-wall]')?.dataset.miniWall;
      if (id) selectWall(id);
    });
    listen(mini, 'keydown', event => {
      const id = event.target.closest('[data-mini-wall]')?.dataset.miniWall;
      if (!id || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      selectWall(id);
    });

    listen(svg, 'pointerdown', event => {
      if (!frame || !camera || isBusy() || gesture) return;
      const at = canvasPoint(event);
      const pan = event.button === 1 || event.button === 0 && $('elevationPan').matches('[aria-pressed="true"]');
      const section = frame.sections.find(section => section.id === event.target.closest('[data-elevation-element]')?.dataset.elevationElement);
      if (!pan && (event.button !== 0 || !section?.attached)) return;
      if (!pan && elements.dirty) { setStatus('Save or cancel the current element edits before starting another move.', true); return; }
      const item = getSnapshot().elements.find(item => item.id === section?.id);
      gesture = { pointer: event.pointerId, at, pan, section, item, target: event.target, moved: false };
      if (pan) {
        svg.classList.add('is-panning');
        event.preventDefault();
      }
      if (event.isTrusted) svg.setPointerCapture(event.pointerId);
    });

    function proposedMove(at) {
      const from = toLocal(gesture.at), to = toLocal(at);
      return moveCandidate(frame, gesture.section, to.x - from.x, to.y - from.y, camera.scale, $('elevationSnap').checked,
        gesture.item.heightMm !== null);
    }

    listen(svg, 'pointermove', event => {
      if (gesture?.pointer !== event.pointerId) return;
      const at = canvasPoint(event), dx = at.x - gesture.at.x, dy = at.y - gesture.at.y;
      if (gesture.pan) {
        manual = true;
        camera = { ...camera, x: camera.x - dx / camera.scale, y: camera.y + dy / camera.scale };
        gesture.at = at;
        draw();
        return;
      }
      if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
      if (!gesture.moved) {
        gesture.moved = true;
        elements.select(gesture.section.id, false);
      }
      enqueue(proposedMove(at));
    });
    listen(svg, 'pointerup', event => {
      if (gesture?.pointer !== event.pointerId) return;
      const action = gesture;
      const final = !action.pan && action.moved ? proposedMove(canvasPoint(event)) : null;
      gesture = null;
      if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
      svg.classList.remove('is-panning');
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      if (final) enqueue(final, true);
      else if (!action.pan) activate(action.target);
    });
    listen(svg, 'pointercancel', () => { invalidate(); updatePreview(null); });
    listen(svg, 'auxclick', event => { if (event.button === 1) event.preventDefault(); });

    function zoom(factor, pixel) {
      if (!camera) return;
      camera = cameraOps.zoomCamera(camera, size, factor, pixel);
      manual = true;
      draw();
    }

    listen(svg, 'wheel', event => {
      if (gesture && !gesture.pan) return;
      event.preventDefault();
      zoom(Math.exp(-Math.max(-400, Math.min(400, event.deltaY)) / 500), canvasPoint(event));
    }, { passive: false });
    listen($('elevationZoomIn'), 'click', () => zoom(1.22));
    listen($('elevationZoomOut'), 'click', () => zoom(1 / 1.22));
    listen($('elevationFit'), 'click', () => { manual = false; draw(); });
    listen($('elevationPan'), 'click', event => {
      const on = !event.target.matches('[aria-pressed="true"]');
      event.target.setAttribute('aria-pressed', String(on));
      svg.classList.toggle('pan-enabled', on);
    });
    listen($('previousWall'), 'click', () => navigating(-1));
    listen($('nextWall'), 'click', () => navigating(1));
    listen(wallPicker, 'change', event => selectWall(event.target.value));
    listen(unitPicker, 'change', async event => {
      if (!await commit('unit', { unit: event.target.value })) unitPicker.value = getSnapshot().room.measurementUnit;
    });
    for (const action of ['Undo', 'Redo']) {
      listen($('elevation' + action), 'click', () => void commit(action.toLowerCase()));
    }
    for (const option of ['Dimensions', 'GridOption', 'Coverage']) {
      listen($('elevation' + option), 'change', () => {
        $('elevationLegend').hidden = !$('elevationCoverage').checked;
        draw();
      });
    }
    listen($('surfaceInspector'), 'click', event => {
      const id = event.target.closest('[data-pick-surface]')?.dataset.pickSurface;
      if (!id) return;
      selectedSurface = id;
      refreshInspector();
      draw();
    });
    listen($('elevationConfirm'), 'click', () => $('elementEditor').requestSubmit());
    listen($('elevationCancel'), 'click', () => { cancel(); svg.focus({ preventScroll: true }); });

    function cancel() {
      const hadDraft = Boolean(gesture || queued || preview || pending);
      invalidate();
      const reverted = elements.revert();
      updatePreview(null);
      refreshInspector();
      return hadDraft || reverted;
    }

    const observer = new ResizeObserver(draw);
    observer.observe(viewport);
    listen(window, 'pagehide', () => { invalidate(); observer.disconnect(); listeners.abort(); }, { once: true });

    return {
      sync, cancel,
      exportDrawing(snapshot, wallId, width, height) {
        const wall = snapshot.elevations.walls[wallId];
        const dimensions = { width, height };
        const camera = cameraOps.fitCamera({ minX: -wall.length * 0.08, maxX: wall.length * 1.08,
          minY: -Math.max(wall.startHeight, wall.endHeight) * 0.12,
          maxY: Math.max(wall.startHeight, wall.endHeight) * 1.1 }, dimensions, null);
        const map = point => cameraOps.project(point, dimensions, camera);
        const drawing = node('svg', { viewBox: '0 0 ' + width + ' ' + height, width, height });
        drawing.append(node('polygon', { points: points(wall.outline.map(map)), class: 'elevation-wall ' + surfaceStyle(wall.surface) }));
        for (const section of wall.sections) {
          const face = snapshot.elevations.faces[section.id]?.find(face => face.id === section.faceId);
          const report = snapshot.netSurfaces.elements.find(item => item.id === section.id);
          const item = shape({ ...section, invalid: section.invalid || report?.valid === false }, face, false, { map, exportMode: true });
          const a = map(point(section.left, section.top)), b = map(point(section.right, section.bottom));
          const label = section.measurements.width + ' × ' + section.measurements.height;
          if (b.x - a.x > 18) {
            const caption = text(point((a.x + b.x) / 2, a.y - 6), label, 'elevation-caption');
            item.append(caption);
          }
          drawing.append(item);
        }
        drawing.append(...drawAnnotations(wall, null, map, true));
        return drawing;
      },
      setActive(value) {
        active = value;
        if (active) sync();
        else {
          invalidate();
          updatePreview(null);
          pending = preview = guides = null;
        }
      },
      selectElement(id) {
        if (!active) return;
        const section = frame?.sections.find(section => section.id === id);
        selectedSurface = section?.faceId ?? getSnapshot()?.elevations.faces[id]?.find(face => face.state !== 'concealed')?.id;
        refreshInspector();
        draw();
      },
      showEditorPreview(item) {
        updatePreview(item);
        if (active) refreshInspector();
      },
      focus() { svg.focus({ preventScroll: true }); },
    };
  }

  const api = { moveCandidate, createWorkspace };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.roomElevation = api;
})(globalThis);
