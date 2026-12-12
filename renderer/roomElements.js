'use strict';

((root) => {
  const NS = 'http://www.w3.org/2000/svg';
  const variants = {
    pillar: [['corner-pillar', 'Corner pillar'], ['wall-pillar', 'Wall-attached pillar'], ['standalone-pillar', 'Standalone pillar']],
    beam: [['beam', 'Wall-attached beam'], ['spanning-beam', 'Ceiling-spanning beam']],
  };
  const attachment = type => type === 'corner-pillar' ? 'corner' :
    ['standalone-pillar', 'spanning-beam'].includes(type) ? 'free' : 'wall';
  const overhead = item => item.type === 'beam' || item.type === 'spanning-beam';
  const move = (p, axis, n) => ({ x: p.x + axis.x * n, y: p.y + axis.y * n });
  const subtract = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const points = list => list.map(p => p.x + ',' + p.y).join(' ');
  const mmText = n => Number.isFinite(n) ? n.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 15 }) + ' mm' : '';
  const fieldNames = {
    'left-reveal': 'Left reveal', 'right-reveal': 'Right reveal', 'top-reveal': 'Top reveal', 'bottom-reveal': 'Bottom reveal',
  };

  function svgNode(tag, attrs, text) {
    const node = document.createElementNS(NS, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function line(a, b, className = '') {
    return svgNode('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: className });
  }

  function doorLeaves(item) {
    const { door, span, widthMm, along, inward } = item;
    if (door.swing === 'none') return [];
    const radius = widthMm / door.leaves;
    const theta = door.angle * Math.PI / 180;
    const normal = door.swing === 'outward' ? -1 : 1;
    return span.flatMap((hinge, index) => {
      if (door.leaves === 1 && index !== Number(door.hinge === 'end')) return [];
      const direction = index === 0 ? 1 : -1;
      const tangent = { x: along.x * direction, y: along.y * direction };
      const perpendicular = { x: inward.x * normal, y: inward.y * normal };
      const at = angle => move(move(hinge, tangent, Math.cos(angle) * radius), perpendicular, Math.sin(angle) * radius);
      return [{ hinge, theta, radius, tangent, perpendicular, at }];
    });
  }

  function windowOutline(item) {
    const [start, end] = item.span, depth = item.depthMm ?? 100;
    return [start, end, move(end, item.inward, depth), move(start, item.inward, depth)];
  }

  function planExtentPoints(item) {
    if (!item.span || !item.widthMm) return item.footprint ?? [];
    if (item.type === 'window') return windowOutline(item);
    if (item.type !== 'door') return item.footprint ?? item.span;
    return [...item.span, ...doorLeaves(item).flatMap(({ theta, tangent, perpendicular, at }) => {
      const angles = [0, theta];
      for (const axis of ['x', 'y']) {
        const extremum = (Math.atan2(perpendicular[axis], tangent[axis]) + Math.PI) % Math.PI;
        if (extremum > 0 && extremum < theta) angles.push(extremum);
      }
      return angles.map(at);
    })];
  }

  function doorSymbol(group, item, map) {
    const [a, b] = item.span.map(map);
    group.append(line(a, b, 'opening-hit'));
    const scale = distance(a, b) / item.widthMm;
    const jamb = 5 / scale;
    for (const hinge of item.span) group.append(line(map(hinge), map(move(hinge, item.inward, jamb))));
    if (item.door.swing === 'none') group.append(line(a, b, 'opening-marker'));
    for (const leaf of doorLeaves(item)) {
      const hinge = map(leaf.hinge), closed = map(leaf.at(0)), open = map(leaf.at(leaf.theta));
      const radial = subtract(closed, hinge);
      const normal = subtract(map(move(leaf.hinge, leaf.perpendicular, leaf.radius)), hinge);
      const sweep = Number(radial.x * normal.y - radial.y * normal.x > 0);
      const radius = leaf.radius * scale;
      if (leaf.theta > 0) group.append(svgNode('path', { d: 'M' + closed.x + ' ' + closed.y + ' A' + radius + ' ' +
        radius + ' 0 0 ' + sweep + ' ' + open.x + ' ' + open.y, class: 'door-arc' }));
      group.append(line(hinge, open));
    }
  }

  function symbol(item, map, phase = '') {
    if (!item.position) return null;
    const invalid = item.validation.errors.length;
    const group = svgNode('g', { class: ['architectural-symbol', item.type, phase, invalid ? 'invalid' : ''].join(' ') });
    if (item.footprint && item.footprint.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) {
      const polygon = item.footprint.map(map);
      if (item.type === 'niche') {
        group.append(svgNode('polyline', { points: points([polygon[0], polygon[3], polygon[2], polygon[1]]) }),
          line(polygon[0], polygon[1], 'opening-hit'));
      } else {
        group.append(svgNode('polygon', { points: points(polygon) }));
        if (item.type.endsWith('pillar')) group.append(line(polygon[0], polygon[2], 'pillar-mark'), line(polygon[1], polygon[3], 'pillar-mark'));
      }
    }
    if (item.type === 'door' && item.widthMm > 0) doorSymbol(group, item, map);
    if (item.type === 'window' && item.widthMm > 0) {
      const [start, end] = item.span, a = map(start), b = map(end);
      const width = item.widthMm, separation = item.depthMm ?? 100;
      const outline = windowOutline(item).map(map);
      const middle = move(start, item.along, width / 2);
      group.append(line(a, b, 'opening-hit'), svgNode('polygon', { points: points(outline) }),
        line(map(move(start, item.inward, separation / 2)), map(move(end, item.inward, separation / 2))),
        line(map(middle), map(move(middle, item.inward, separation))));
    }
    return group;
  }

  function paint(svg, items, map, selectedId, preview) {
    const elements = [], beams = [], labels = [], handles = [];
    const focus = document.activeElement?.dataset.elementId;
    for (const item of items) {
      const selected = selectedId === item.id;
      const node = symbol(item, map, selected ? 'selected' : '');
      if (!node) continue;
      node.dataset.elementId = item.id;
      for (const [key, value] of Object.entries({ tabindex: 0, role: 'button', 'aria-pressed': String(selected), 'aria-label': item.name + ', ' + item.label })) {
        node.setAttribute(key, value);
      }
      node.prepend(svgNode('title', {}, item.name + ' · ' + item.dimensions));
      (overhead(item) ? beams : elements).push(node);
      if (selected) {
        const pt = map(item.position);
        handles.push(svgNode('circle', { cx: pt.x, cy: pt.y, r: 4, class: 'element-handle' }));
        labels.push(svgNode('text', { x: pt.x, y: pt.y - 10, class: 'dimension element-dimension' }, item.name));
      }
    }
    svg.querySelector('#planElements').replaceChildren(...elements);
    svg.querySelector('#planOverhead').replaceChildren(...beams);
    svg.querySelector('#planAnnotations').replaceChildren(...labels);
    svg.querySelector('#planElementHandles').replaceChildren(...handles);
    if (focus) [...elements, ...beams].find(node => node.dataset.elementId === focus)?.focus({ preventScroll: true });
    paintDraft(svg, map, preview);
  }

  function paintDraft(svg, map, preview) {
    const layer = svg.querySelector('#planElementDraft');
    if (!preview || !map) { layer.replaceChildren(); return; }
    const { item, snap } = preview;
    const invalid = preview.invalid || item?.validation.errors.length;
    const nodes = [];
    if (snap?.highlight) nodes.push(line(...snap.highlight.map(map), 'element-target' + (invalid ? ' invalid' : '')));
    if (snap?.guide) {
      const p = map(snap.point);
      if (snap.guide.x) nodes.push(line({ x: p.x, y: 0 }, { x: p.x, y: svg.clientHeight }, 'snap-guide'));
      if (snap.guide.y) nodes.push(line({ x: 0, y: p.y }, { x: svg.clientWidth, y: p.y }, 'snap-guide'));
    }
    const ghost = item && symbol(item, map, 'ghost');
    if (ghost) nodes.push(ghost);
    if (snap?.marker) {
      const at = map(snap.point);
      nodes.push(svgNode('rect', { x: at.x - 6, y: at.y - 6, width: 12, height: 12, class: 'snap-target' + (invalid ? ' invalid' : '') }));
    }
    layer.replaceChildren(...nodes);
  }

  function segmentPoint(point, a, b) {
    const d = subtract(b, a), delta = subtract(point, a);
    const fraction = Math.max(0, Math.min(1, (d.x * delta.x + d.y * delta.y) / (d.x ** 2 + d.y ** 2)));
    return { point: move(a, d, fraction), fraction };
  }

  function snapTarget(type, pixel, snapshot, view, { align = true, grid = false, radius = 14 } = {}) {
    const anchor = attachment(type), vertices = snapshot.room.vertices;
    const world = view.world(pixel);
    if (!world) return null;
    if (anchor === 'free') {
      const step = view.gridStepMm;
      const point = grid && step ? { x: Math.round(world.x / step) * step, y: Math.round(world.y / step) * step } : { ...world };
      const guide = {};
      if (align) {
        const center = { x: (snapshot.bounds.minX + snapshot.bounds.maxX) / 2, y: (snapshot.bounds.minY + snapshot.bounds.maxY) / 2 };
        for (const axis of ['x', 'y']) {
          const choices = [...vertices, center].map(p => ({ p, delta: Math.abs(view.screen(p)[axis] - pixel[axis]) }))
            .sort((a, b) => a.delta - b.delta);
          if (choices[0]?.delta <= 7) { point[axis] = choices[0].p[axis]; guide[axis] = true; }
        }
      }
      return { target: { point }, point, marker: grid || guide.x || guide.y, guide };
    }
    if (anchor === 'corner') {
      if (!snapshot.validation.validClosed) return null;
      const nearest = vertices.slice(0, -1).map(point => ({ point, delta: distance(view.screen(point), pixel) }))
        .sort((a, b) => a.delta - b.delta)[0];
      return nearest?.delta <= radius ? { target: { vertexId: nearest.point.id }, point: nearest.point, marker: true } : null;
    }
    const nearest = snapshot.walls.map((wall, i) => {
      const a = view.screen(vertices[i]), b = view.screen(vertices[i + 1]);
      const nearest = segmentPoint(pixel, a, b);
      return { wall, i, ...nearest, delta: distance(nearest.point, pixel), a, b };
    }).sort((a, b) => a.delta - b.delta)[0];
    if (!nearest || nearest.delta > radius) return null;
    let at = nearest.fraction;
    const span = distance(nearest.a, nearest.b);
    if (align) for (const fraction of [0, 0.5, 1]) {
      if (Math.abs(fraction - nearest.fraction) * span <= 8) { at = fraction; break; }
    }
    const a = vertices[nearest.i], b = vertices[nearest.i + 1], point = move(a, subtract(b, a), at);
    return { target: { wallId: nearest.wall.id, point }, point, marker: true, highlight: [a, b] };
  }

  function createWorkspace({ svg, view, drawing, getSnapshot, isBusy, readPreview, commit, onSelection, onPreview,
    onRequestDrawing, onCleared, confirm }) {
    const $ = id => document.getElementById(id);
    const tools = $('elementTools'), form = $('elementEditor'), fields = $('elementFields');
    const status = $('placementStatus'), subtype = $('elementSubtype');
    const listeners = new AbortController();
    const listen = (node, event, handler, options) => node.addEventListener(event, handler, { ...options, signal: listeners.signal });
    let activeTool, selectedId, draft, baseline, currentPreview, gesture, duplicate, latest, awaitingTarget;
    let inFlight = false, frame = 0, generation = 0, lastRevision, saving = false, ignoreClick = false;
    const inputs = new Map();

    function instructions() {
      if (!activeTool) return 'Choose a tool to place an element. Select an existing element to edit or drag it.';
      const anchor = attachment(type());
      if (anchor === 'corner') return 'Hover near a corner of the closed room, then click to enter exact dimensions.';
      if (anchor === 'wall') return 'Hover near a wall, then click to configure the attachment.';
      return 'Hover inside the closed room, then click to enter exact coordinates.';
    }
    function type() { return variants[activeTool] ? subtype.value : activeTool; }
    function announce(message, invalid = false) {
      if (status.textContent !== message) status.textContent = message;
      status.classList.toggle('error', invalid);
    }
    function validation(item) {
      const node = $('elementValidation');
      const errors = item?.validation.errors ?? [], warnings = item?.validation.warnings ?? [];
      node.textContent = [...errors, ...warnings].map(issue => issue.message).join(' ');
      node.classList.toggle('error', !!errors.length);
      node.classList.toggle('warning', !!warnings.length && !errors.length);
    }
    function reportEditorError(message) {
      validation({ validation: { errors: [{ message }], warnings: [] } });
    }

    function renderList() {
      const snapshot = getSnapshot();
      if (!snapshot) return;
      const list = $('elementList'), focused = document.activeElement?.dataset.listElement;
      const items = snapshot.elements.map(item => {
        const li = document.createElement('li'), button = document.createElement('button');
        const title = document.createElement('strong'), detail = document.createElement('small');
        button.type = 'button';
        button.dataset.listElement = item.id;
        button.setAttribute('aria-pressed', String(selectedId === item.id));
        button.classList.toggle('invalid', item.validation.errors.length > 0);
        title.textContent = item.name;
        const wall = snapshot.walls.find(wall => wall.id === item.wallId);
        const walls = item.cornerWalls?.map(id => snapshot.walls.find(wall => wall.id === id)?.label).filter(Boolean);
        const anchor = wall ? ' · Wall ' + wall.label : walls?.length ? ' · Walls ' + walls.join(' / ') : '';
        const state = item.validation.errors.length ? 'Needs attention' : item.validation.warnings.length ? 'Check details' : 'Valid';
        detail.textContent = [item.label + anchor, item.dimensions, state].filter(Boolean).join(' · ');
        button.append(title, detail);
        li.append(button);
        return li;
      });
      $('emptyElements').hidden = !!items.length;
      list.replaceChildren(...items);
      if (focused) [...list.querySelectorAll('button')].find(node => node.dataset.listElement === focused)?.focus({ preventScroll: true });
    }

    function syncTool() {
      if (activeTool) svg.dataset.elementTool = type();
      else delete svg.dataset.elementTool;
      $('elementSubtypeLabel').hidden = !variants[activeTool];
      for (const button of tools.querySelectorAll('[data-element-tool]')) {
        button.setAttribute('aria-pressed', String(button.dataset.elementTool === activeTool));
      }
      announce(instructions());
    }

    function clearPreview() {
      generation++;
      latest = null;
      awaitingTarget = null;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      gesture = null;
      currentPreview = null;
      view.elementPreview(null);
      onPreview?.(null);
    }

    function cancel({ keepTool = true, keepSelection = false } = {}) {
      const hadDraft = Boolean(draft || activeTool || latest || gesture);
      clearPreview();
      draft = baseline = null;
      duplicate = null;
      form.hidden = true;
      if (!keepTool) activeTool = null;
      if (!keepSelection) {
        const previous = selectedId;
        selectedId = null;
        view.selectElement(null);
        renderList();
        if (previous) onCleared?.();
      }
      syncTool();
      return hadDraft;
    }

    function choose(tool, exactType) {
      cancel({ keepTool: false });
      drawing.cancel();
      drawing.choose('select');
      activeTool = tool;
      const options = variants[tool] ?? [];
      subtype.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
      if (exactType && options.length) subtype.value = exactType;
      syncTool();
      svg.focus({ preventScroll: true });
    }

    function addField(key, title, value, options, placeholder = '') {
      const label = document.createElement('label');
      label.textContent = title;
      const control = document.createElement(options ? 'select' : 'input');
      control.name = key;
      if (options) control.replaceChildren(...options.map(([option, description]) => new Option(description, option)));
      else { control.maxLength = 100; control.placeholder = placeholder; control.spellcheck = false; }
      control.value = value ?? '';
      inputs.set(key, control);
      label.append(control);
      fields.append(label);
    }

    function showEditor(item, scroll = false) {
      baseline = item;
      currentPreview = item;
      form.hidden = false;
      $('elementEditorTitle').textContent = (draft.id ? 'Edit ' : 'Place ') + item.label;
      $('elementEditorHint').textContent = 'Plain numbers use ' +
        (getSnapshot().room.measurementUnit === 'ft-in' ? 'ft' : getSnapshot().room.measurementUnit) + '.';
      $('saveElement').textContent = draft.id ? 'Save element' : 'Confirm placement';
      $('deleteElement').hidden = !draft.id;
      $('duplicateElement').hidden = !draft.id;
      fields.replaceChildren();
      inputs.clear();
      addField('name', 'Name', item.name);
      const snapshot = getSnapshot();
      const tracing = drawing.active && snapshot.reference?.visible && !draft.id && !draft.sourceId;
      const uncalibrated = tracing && !snapshot.reference.calibration;
      const supplied = value => tracing ? '' : mmText(value);
      if (tracing) $('elementEditorHint').textContent += ' Enter the physical dimensions. A blank pillar or projection height inherits the room height.';
      if (item.anchor === 'wall') {
        addField('wallId', 'Attached wall', item.wallId ?? '', [['', 'Choose wall'], ...snapshot.walls.map(wall => [wall.id, 'Wall ' + wall.label])]);
        addField('reference', 'Measure from', 'start', [['start', 'Start of wall'], ['end', 'End of wall']]);
        addField('offset', 'Distance to nearest opening or element edge', uncalibrated ? '' : mmText(item.offsetMm));
      } else if (item.anchor === 'corner') {
        const vertices = snapshot.validation.closed ? snapshot.room.vertices.slice(0, -1) : snapshot.room.vertices;
        addField('vertexId', 'Attached corner', item.vertexId ?? '', [['', 'Choose corner'], ...vertices.map((v, i) => [v.id, 'Corner ' + (i + 1)])]);
      } else {
        addField('x', 'Centre X from room origin', uncalibrated ? '' : mmText(item.xMm));
        addField('y', 'Centre Y from room origin', uncalibrated ? '' : mmText(item.yMm));
        addField('angle', 'Rotation (°)', String(item.angle));
      }
      addField('width', overhead(item) ? 'Length' : 'Width', supplied(item.widthMm));
      if (item.depthMm !== null || item.type === 'window') {
        const depth = item.type === 'window' ? 'Reveal depth' : item.type === 'niche' ? 'Recess depth' : 'Depth';
        addField('depth', depth, supplied(item.depthMm), null, item.type === 'window' ? 'Optional' : '');
      }
      addField('height', 'Height', supplied(item.heightMm), null, item.heightMm === null ? 'Inherit available height' : '');
      addField('base', item.type === 'window' ? 'Sill height' : 'Bottom elevation', supplied(item.baseMm));
      if (overhead(item)) addField('ceilingGap', 'Distance below ceiling', supplied(item.ceilingGapMm), null, 'Blank uses bottom elevation');
      draft.traceMeasurements = tracing ? {
        required: ['width', ...(item.depthMm !== null && item.type !== 'window' ? ['depth'] : []),
          ...(item.heightMm !== null ? ['height'] : []), ...(!overhead(item) ? ['base'] : []),
          ...(uncalibrated && item.anchor === 'wall' ? ['offset'] : []),
          ...(uncalibrated && item.anchor === 'free' ? ['x', 'y'] : [])],
        beam: overhead(item),
      } : null;
      if (item.door) {
        addField('hinge', 'Hinge', item.door.hinge, [['start', 'Start side'], ['end', 'End side']]);
        addField('swing', 'Opening', item.door.swing, [['inward', 'Inward'], ['outward', 'Outward'], ['none', 'Non-swing']]);
        addField('leaves', 'Leaves', String(item.door.leaves), [['1', 'Single leaf'], ['2', 'Double leaf']]);
        addField('openingAngle', 'Opening angle (°)', String(item.door.angle));
      }
      if (item.coverage.length) {
        const faces = document.createElement('fieldset'), legend = document.createElement('legend');
        legend.textContent = 'Include faces in future coverage';
        faces.append(legend);
        for (const face of item.coverage) {
          const control = document.createElement('input'), label = document.createElement('label');
          control.type = 'checkbox';
          control.name = 'face-' + face.face;
          control.checked = face.included;
          label.className = 'check face-option';
          label.append(control, fieldNames[face.face] ?? face.face[0].toUpperCase() + face.face.slice(1));
          inputs.set(control.name, control);
          faces.append(label);
        }
        fields.append(faces);
      }
      for (const node of inputs.values()) {
        if (node.type === 'checkbox') node.defaultChecked = node.checked;
        else node.dataset.initial = node.value;
      }
      const base = inputs.get('base');
      base.disabled = Boolean(inputs.get('ceilingGap')?.value.trim());
      validation(item);
      if (scroll) {
        form.scrollIntoView({ block: 'nearest' });
        inputs.get('name').focus({ preventScroll: true });
      }
    }

    function parameters() {
      const values = {}, coverage = {};
      for (const [key, node] of inputs) {
        if (key === 'reference') continue;
        if (node.type === 'checkbox') {
          if (node.checked !== node.defaultChecked) coverage[key.slice(5)] = node.checked;
        } else if (node.value !== node.dataset.initial) values[key] = node.value;
      }
      if (Object.keys(coverage).length) values.coverage = coverage;
      if (inputs.get('reference')?.value === 'end') values.fromEnd = true;
      if (draft.traceMeasurements?.beam && !inputs.get('ceilingGap').value.trim() && inputs.get('base').value.trim()) {
        values.ceilingGap = '';
      }
      const { traceMeasurements, ...target } = draft;
      return { ...target, values, revision: getSnapshot().revision };
    }

    function queue(payload, snap, reason) {
      latest = { payload, snap, reason, generation: ++generation };
      if (!inFlight && !frame) frame = requestAnimationFrame(flush);
    }

    async function flush() {
      frame = 0;
      const request = latest;
      latest = null;
      if (!request) return;
      inFlight = true;
      try {
        const data = await readPreview(request.payload);
        if (generation !== request.generation || !data || data.revision !== getSnapshot()?.revision) return;
        const { snap, reason } = request;
        currentPreview = data;
        if (reason === 'place') {
          awaitingTarget = null;
          draft = fixedTarget(request.payload, data);
          showEditor(data, true);
          announce('Check the measurements and confirm the placement.');
        }
        if (reason === 'move') {
          draft = fixedTarget(request.payload, data);
          showEditor(data, true);
        }
        if (reason === 'edit') { validation(data); onPreview?.(data); }
        if (reason === 'hover') {
          const error = data.validation.errors[0];
          announce(error?.message ?? 'Click to set this position.', !!error);
        }
        view.elementPreview({ item: data, snap });
      } finally {
        inFlight = false;
        if (latest && !frame) frame = requestAnimationFrame(flush);
      }
    }

    function fixedTarget(payload, item) {
      return item.anchor === 'wall' ? { ...payload, target: { wallId: item.wallId, offsetMm: item.offsetMm } } : payload;
    }

    function select(id, scroll = true) {
      if (isBusy()) return;
      const item = getSnapshot()?.elements.find(entry => entry.id === id);
      if (!item) return;
      if (id === selectedId && draft?.id === id) return;
      cancel({ keepTool: false });
      selectedId = id;
      draft = { id };
      showEditor(item, scroll);
      view.selectElement(id);
      renderList();
      onSelection(id);
    }

    function selectFromPlan(event) {
      if (activeTool || ignoreClick || ['hand', 'delete'].includes(svg.dataset.tool)) return;
      const id = event.target.closest('[data-element-id]')?.dataset.elementId;
      if (id) select(id);
    }

    function canvasPoint(event) {
      return view.pointer(event);
    }
    function at(inputType, pixel, drag = false) {
      return snapTarget(inputType, pixel, getSnapshot(), view,
        { align: $('drawSnap').checked, grid: $('drawGrid').checked, radius: drag ? 30 : 14 });
    }

    listen(svg, 'pointerdown', event => {
      if (event.button !== 0 || activeTool || isBusy() || ['hand', 'delete', 'wall', 'rectangle'].includes(svg.dataset.tool)) return;
      const item = getSnapshot()?.elements.find(entry => entry.id === event.target.closest('[data-element-id]')?.dataset.elementId);
      if (!item?.position) return;
      const point = canvasPoint(event);
      const anchor = item.anchor === 'wall' ? move(item.position, item.along, item.widthMm / 2) : item.position;
      gesture = { item, point, pointer: event.pointerId, grab: subtract(view.screen(anchor), point), moving: false };
      if (event.isTrusted) svg.setPointerCapture(event.pointerId);
    });
    listen(svg, 'pointermove', event => {
      if (!getSnapshot() || isBusy() || svg.classList.contains('panning') || awaitingTarget) return;
      const pixel = canvasPoint(event);
      if (gesture && gesture.pointer === event.pointerId) {
        if (!gesture.moving && distance(pixel, gesture.point) < 4) return;
        gesture.moving = true;
        const { item, grab } = gesture;
        const snap = at(item.type, move(pixel, grab, 1), true);
        if (snap) queue({ id: item.id, target: snap.target }, snap, 'drag');
        else { clearQueuedGhost(); view.elementPreview(null); }
        return;
      }
      if (!activeTool || draft) return;
      const snap = at(type(), pixel);
      if (snap) queue({ type: type(), sourceId: duplicate, target: snap.target }, snap, 'hover');
      else {
        clearQueuedGhost();
        view.elementPreview(null);
        announce(attachment(type()) === 'corner' && !getSnapshot().validation.validClosed ? 'Close a valid room first.' : instructions(), true);
      }
    });
    function clearQueuedGhost() {
      generation++;
      latest = null;
    }

    listen(svg, 'pointerup', event => {
      if (gesture?.pointer !== event.pointerId) return;
      const { item, moving, grab } = gesture;
      gesture = null;
      if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
      if (!moving) return;
      ignoreClick = true;
      setTimeout(() => { ignoreClick = false; }, 0);
      const snap = at(item.type, move(canvasPoint(event), grab, 1), true);
      if (!snap) { clearPreview(); return; }
      select(item.id, false);
      queue({ id: item.id, target: snap.target }, snap, 'move');
    });
    listen(svg, 'pointercancel', () => { if (gesture) clearPreview(); });
    listen(svg, 'pointerleave', () => {
      if (activeTool && !draft && !awaitingTarget) { clearPreview(); announce(instructions()); }
    });
    listen(svg, 'click', event => {
      if (!activeTool) { selectFromPlan(event); return; }
      if (draft || awaitingTarget || isBusy()) return;
      const snap = at(type(), canvasPoint(event));
      if (!snap) { announce('Choose a valid attachment or placement location.', true); return; }
      awaitingTarget = true;
      queue({ type: type(), sourceId: duplicate, target: snap.target }, snap, 'place');
    });
    listen(svg, 'keydown', event => {
      if (!['Enter', ' '].includes(event.key) || !event.target.closest('[data-element-id]')) return;
      event.preventDefault();
      selectFromPlan(event);
    });

    listen($('elementList'), 'click', event => {
      const id = event.target.closest('[data-list-element]')?.dataset.listElement;
      if (id) select(id);
    });
    listen(tools, 'click', event => {
      const tool = event.target.closest('[data-element-tool]')?.dataset.elementTool;
      if (tool) choose(tool);
    });
    listen(subtype, 'change', () => {
      const tool = activeTool;
      choose(tool, subtype.value);
    });
    listen(tools, 'toggle', () => { if (!tools.open && activeTool) cancel({ keepTool: false }); });
    listen(form, 'input', event => {
      if (!draft || event.target.name === 'reference') return;
      inputs.get('base').disabled = Boolean(inputs.get('ceilingGap')?.value.trim());
      queue(parameters(), null, 'edit');
    });
    listen(form, 'change', async event => {
      if (event.target.name !== 'reference' || !draft || baseline.wallLengthMm == null) return;
      const before = event.target.value === 'end' ? 'start' : 'end';
      const payload = parameters();
      payload.values.fromEnd = before === 'end';
      const marker = ++generation;
      const item = await readPreview(payload);
      if (marker !== generation || !draft) return;
      if (!item || item.validation.errors.some(error => ['offset', 'width', 'wallId'].includes(error.field))) {
        event.target.value = before;
        reportEditorError('Correct the width and offset before switching the measurement end.');
        return;
      }
      const offset = inputs.get('offset');
      const newValue = event.target.value === 'end' ? item.wallLengthMm - item.widthMm - item.offsetMm : item.offsetMm;
      const original = event.target.value === 'end' ? baseline.wallLengthMm - baseline.widthMm - baseline.offsetMm : baseline.offsetMm;
      offset.dataset.initial = mmText(Math.abs(original) < 1e-6 ? 0 : original);
      offset.value = mmText(Math.abs(newValue) < 1e-6 ? 0 : newValue);
      validation(item);
    });
    listen(form, 'submit', async event => {
      event.preventDefault();
      if (!draft || saving || isBusy()) return;
      const measurements = draft.traceMeasurements;
      if (measurements && (measurements.required.some(key => !inputs.get(key).value.trim()) ||
          measurements.beam && !['base', 'ceilingGap'].some(key => inputs.get(key).value.trim()))) {
        reportEditorError('Enter the physical measurements for this traced element. Use 0 for a floor-level base or a beam touching the ceiling.');
        return;
      }
      saving = true;
      const payload = parameters();
      try {
        const item = await readPreview(payload);
        if (item && !item.validation.errors.length) {
          const response = await commit('save-element', payload);
          if (response) {
            if (payload.id) {
              const confirmed = getSnapshot().elements.find(item => item.id === payload.id);
              clearPreview();
              draft = { id: payload.id };
              if (confirmed) showEditor(confirmed);
            } else {
              cancel({ keepTool: false });
              select(getSnapshot().elements.at(-1).id, false);
            }
            announce('Element saved.');
          }
        } else if (item) validation(item);
        else reportEditorError('The element could not be saved. Try again.');
      } finally {
        saving = false;
      }
    });
    listen($('cancelElement'), 'click', () => { cancel({ keepTool: false }); svg.focus({ preventScroll: true }); });
    listen($('duplicateElement'), 'click', () => {
      const item = getSnapshot()?.elements.find(item => item.id === selectedId);
      if (!item) return;
      onRequestDrawing();
      tools.hidden = false;
      tools.open = true;
      const tool = item.type.endsWith('pillar') ? 'pillar' : overhead(item) ? 'beam' : item.type;
      choose(tool, item.type);
      duplicate = item.id;
      announce('Choose a new position for a copy of ' + item.name + '.');
    });

    function deleteSelected() {
      if (!selectedId) return false;
      const id = selectedId, name = getSnapshot()?.elements.find(item => item.id === id)?.name;
      confirm(accepted => { if (accepted) void commit('delete-element', { id }); },
        'Delete element?', 'Remove ' + name + ' from the room. Undo restores it.', 'Delete element');
      return true;
    }
    listen($('deleteElement'), 'click', deleteSelected);
    listen(window, 'pagehide', () => { clearPreview(); listeners.abort(); }, { once: true });

    return {
      cancel, select, deleteSelected, showError: reportEditorError,
      get selectedId() { return selectedId; },
      get dirty() {
        if (!draft) return false;
        if (!draft.id || draft.target || draft.elevationMove) return true;
        return Object.keys(parameters().values).some(key => key !== 'fromEnd');
      },
      revert() {
        const changed = this.dirty;
        if (!changed) return false;
        if (!selectedId) return cancel({ keepTool: false });
        const item = getSnapshot().elements.find(item => item.id === selectedId);
        clearPreview();
        draft = { id: selectedId };
        if (item) showEditor(item);
        return true;
      },
      stageElevation(payload, item) {
        select(item.id, false);
        clearPreview();
        draft = payload;
        showEditor(item);
        onPreview?.(item);
      },
      syncMode() {
        tools.hidden = !drawing.active;
        if (!drawing.active && (activeTool || draft && !draft.id)) cancel({ keepTool: false });
      },
      sync(snapshot) {
        if (lastRevision !== snapshot.revision) {
          const item = snapshot.elements.find(item => item.id === selectedId);
          if (item) {
            clearPreview();
            activeTool = duplicate = null;
            syncTool();
            draft = { id: selectedId };
            showEditor(item);
          } else cancel({ keepTool: false });
          lastRevision = snapshot.revision;
        }
        renderList();
      },
    };
  }

  const api = { snapTarget, createWorkspace, paint, paintDraft, planExtentPoints };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.roomElements = api;
})(globalThis);
