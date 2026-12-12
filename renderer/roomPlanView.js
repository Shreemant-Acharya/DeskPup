'use strict';
/* global roomReference */

((root) => {
  const SVG = 'http://www.w3.org/2000/svg';

  function fitCamera(bounds, size, draft, minimumSpan = 1000) {
    const minX = Math.min(bounds.minX, draft?.x ?? bounds.minX);
    const maxX = Math.max(bounds.maxX, draft?.x ?? bounds.maxX);
    const minY = Math.min(bounds.minY, draft?.y ?? bounds.minY);
    const maxY = Math.max(bounds.maxY, draft?.y ?? bounds.maxY);
    const padding = Math.min(52, size.width / 5, size.height / 5);
    const scale = Math.min((size.width - 2 * padding) / Math.max(minimumSpan, maxX - minX),
      (size.height - 2 * padding) / Math.max(minimumSpan, maxY - minY));
    return { x: minX + (maxX - minX) / 2, y: minY + (maxY - minY) / 2, scale };
  }

  function unproject(pixel, size, camera) {
    return { x: camera.x + (pixel.x - size.width / 2) / camera.scale,
      y: camera.y - (pixel.y - size.height / 2) / camera.scale };
  }

  function zoomCamera(camera, size, factor, pixel = { x: size.width / 2, y: size.height / 2 }) {
    const before = unproject(pixel, size, camera);
    const next = { ...camera, scale: Math.min(50, Math.max(camera.scale * factor, 1e-10)) };
    const after = unproject(pixel, size, next);
    return { ...next, x: next.x + before.x - after.x, y: next.y + before.y - after.y };
  }

  function project(point, size, camera) {
    return {
      x: size.width / 2 + (point.x - camera.x) * camera.scale,
      y: size.height / 2 - (point.y - camera.y) * camera.scale,
    };
  }

  function moveCamera(camera, direction) {
    const step = 44 / camera.scale;
    const shifts = { left: [-step, 0], up: [0, step], right: [step, 0], down: [0, -step] };
    const [x, y] = shifts[direction];
    return { ...camera, x: camera.x + x, y: camera.y + y };
  }

  function annotation(start, end, offset = 13) {
    const dx = end.x - start.x, dy = end.y - start.y;
    const length = Math.hypot(dx, dy) || 1;
    let angle = Math.atan2(dy, dx) * 180 / Math.PI;
    if (angle > 90) angle -= 180;
    if (angle < -90) angle += 180;
    return { x: (start.x + end.x) / 2 + dy / length * offset, y: (start.y + end.y) / 2 - dx / length * offset, angle };
  }

  function pointer(svg, event) {
    const matrix = svg.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x, y };
  }

  function layoutCaptions(captions, size, includeCrowded = false) {
    const occupied = [];
    return captions.slice().sort((a, b) => Number(b.priority) - Number(a.priority)).flatMap(caption => {
      const { start, end, text, priority } = caption;
      const width = text.length * 7 + 7, height = 17;
      for (const offset of [13, 26, -15, 39, -29]) {
        const at = annotation(start, end, offset);
        const radians = at.angle * Math.PI / 180;
        const cos = Math.abs(Math.cos(radians)), sin = Math.abs(Math.sin(radians));
        const x = (width * cos + height * sin) / 2, y = (width * sin + height * cos) / 2;
        const bounds = { left: at.x - x, right: at.x + x, top: at.y - y - 3, bottom: at.y + y - 3 };
        if (bounds.left < 3 || bounds.top < 3 || bounds.right > size.width - 3 || bounds.bottom > size.height - 3 ||
            occupied.some(other => bounds.left < other.right && bounds.right > other.left &&
              bounds.top < other.bottom && bounds.bottom > other.top)) continue;
        occupied.push(bounds);
        return [{ ...caption, at }];
      }
      return priority || includeCrowded ? [{ ...caption, at: annotation(start, end) }] : [];
    });
  }

  function element(name, attributes, title) {
    const el = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
    if (title != null) el.textContent = title;
    return el;
  }

  function line(start, end, className) {
    return element('line', { x1: start.x, y1: start.y, x2: end.x, y2: end.y, class: className });
  }

  function label(start, end, text, draft = false, placement = annotation(start, end)) {
    const { x, y, angle } = placement;
    return element('text', { x, y, transform: `rotate(${angle} ${x} ${y})`, class: draft ? 'dimension draft' : 'dimension' }, text);
  }

  function point(at, radius, kind, title) {
    const el = element('circle', { cx: at.x, cy: at.y, r: radius, class: `vertex ${kind}` });
    if (title) el.append(element('title', {}, title));
    return el;
  }

  function createView(svg, selectWall, elements, output) {
    const viewport = svg.parentElement;
    const drawing = svg.querySelector('#planDrawing');
    const sketch = svg.querySelector('#planSketch');
    const grid = svg.querySelector('#planGrid');
    const referenceImage = svg.querySelector('#planReferenceImage');
    const referenceMarkers = svg.querySelector('#planReferenceMarkers');
    let camera, snapshot, draft, selected, invalid;
    let reference, referenceUrl, referencePreview, referenceOpacity;
    let automatic = true, interactive = false, overlay, gridStepMm, selectedVertex, architecturalSelection, architecturalPreview;
    const size = { width: 1, height: 1 };
    const referencePaintKeys = ['id', 'x', 'y', 'scale', 'rotation', 'width', 'height', 'visible', 'opacity'];

    function render() {
      if (!snapshot) return;
      const focusedWall = document.activeElement?.dataset.wall;
      size.width = output?.width ?? Math.max(1, viewport.clientWidth);
      size.height = output?.height ?? Math.max(1, viewport.clientHeight);
      svg.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
      if (automatic || !camera) {
        const bounds = { ...snapshot.bounds };
        if ((interactive || output) && reference?.visible) {
          const image = roomReference.referenceBounds(reference);
          bounds.minX = Math.min(bounds.minX, image.minX); bounds.minY = Math.min(bounds.minY, image.minY);
          bounds.maxX = Math.max(bounds.maxX, image.maxX); bounds.maxY = Math.max(bounds.maxY, image.maxY);
        }
        for (const item of elements ? snapshot.elements : []) {
          for (const point of elements.planExtentPoints(item)) {
            bounds.minX = Math.min(bounds.minX, point.x); bounds.maxX = Math.max(bounds.maxX, point.x);
            bounds.minY = Math.min(bounds.minY, point.y); bounds.maxY = Math.max(bounds.maxY, point.y);
          }
        }
        camera = fitCamera(bounds, size, draft?.wall?.end, interactive ? 6000 : 1000);
      }
      const map = point => project(point, size, camera);
      const origin = map({ x: 0, y: 0 });
      const spacing = Math.pow(10, Math.round(Math.log10(42 / camera.scale))) * camera.scale;
      const gridSize = Math.max(20, spacing);
      gridStepMm = gridSize / camera.scale;
      grid.setAttribute('width', gridSize);
      grid.setAttribute('height', gridSize);
      grid.setAttribute('x', origin.x % gridSize);
      grid.setAttribute('y', origin.y % gridSize);
      grid.querySelector('path').setAttribute('d', `M ${gridSize} 0 H 0 V ${gridSize}`);

      const nodes = [], captions = [];
      const vertices = snapshot.room.vertices.map(map);
      if (snapshot.validation.validClosed) {
        nodes.push(element('polygon', { class: 'floor-fill', points: vertices.map(v => `${v.x},${v.y}`).join(' ') }));
      }
      snapshot.walls.forEach((wall, i) => {
        const start = vertices[i], end = vertices[i + 1];
        const classes = ['plan-wall', selected === wall.id && 'selected', invalid.has(wall.id) && 'invalid'];
        const text = `${wall.label} · ${wall.length}`;
        const group = element('g', { class: classes.filter(Boolean).join(' '), 'data-wall': wall.id,
          tabindex: 0, role: 'button', 'aria-pressed': String(selected === wall.id), 'aria-label': `Select wall ${wall.label}, ${wall.length}` });
        group.append(element('title', {}, text), line(start, end, 'wall-hit'));
        const length = snapshot.room.walls[i].lengthMm;
        const at = distance => ({ x: start.x + (end.x - start.x) * distance / length,
          y: start.y + (end.y - start.y) * distance / length });
        const gaps = (output && !output.elements ? [] : snapshot.elements).filter(item => item.type === 'door' && item.wallId === wall.id && !item.validation.errors.length)
          .sort((a, b) => a.offsetMm - b.offsetMm);
        let cursor = 0;
        for (const gap of gaps) {
          if (gap.offsetMm > cursor) group.append(line(at(cursor), at(gap.offsetMm), 'wall-line'));
          cursor = Math.max(cursor, gap.offsetMm + gap.widthMm);
        }
        if (!gaps.length || cursor < length) group.append(line(gaps.length ? at(cursor) : start, end, 'wall-line'));
        if (!output || output.dimensions || output.identifiers) {
          const caption = !output || output.dimensions && output.identifiers ? text : output.dimensions ? wall.length : wall.label;
          captions.push({ group, start, end, text: caption, priority: wall.id === selected || wall.id === focusedWall });
        }
        if (output?.coverage) {
          const surface = snapshot.netSurfaces.walls.find(item => item.id === wall.id)?.surface;
          group.classList.add(surface?.state === 'unresolved' ? 'coverage-unresolved' : wall.included ? 'coverage-included' : 'coverage-excluded');
        }
        nodes.push(group);
      });
      if (!output) vertices.forEach((vertex, index) => {
        const first = index === 0, last = index === vertices.length - 1 && !first;
        const title = first ? 'Start' : last ? 'Current endpoint' : `Vertex ${index + 1}`;
        const dot = point(vertex, first ? 6 : last && !snapshot.validation.closed ? 5 : 3.5,
          first ? 'start' : last ? 'endpoint' : 'junction', title);
        if (interactive && snapshot.walls.length) {
          dot.classList.add('vertex-handle');
          dot.classList.toggle('selected', selectedVertex === snapshot.room.vertices[index].id);
          dot.setAttribute('data-vertex', index);
          dot.setAttribute('role', 'button');
          dot.setAttribute('tabindex', '0');
          dot.setAttribute('aria-label', `Select ${title.toLowerCase()}`);
          dot.setAttribute('aria-pressed', String(selectedVertex === snapshot.room.vertices[index].id));
        }
        nodes.push(dot);
      });
      if (draft?.wall) {
        const start = map(draft.wall.start), end = map(draft.wall.end);
        nodes.push(line(start, end, 'draft-line'), point(end, 4.5, 'draft-point', 'Draft endpoint'));
      }
      if (draft?.wall) {
        captions.push({ start: map(draft.wall.start), end: map(draft.wall.end), text: draft.length, priority: true });
      }
      for (const caption of layoutCaptions(captions, size, Boolean(output))) {
        if (caption.group) caption.group.append(label(caption.start, caption.end, caption.text, false, caption.at));
        else nodes.push(label(caption.start, caption.end, caption.text, true, caption.at));
      }
      drawing.replaceChildren(...nodes);
      paintReference();
      elements?.paint(svg, snapshot.elements, map, architecturalSelection, architecturalPreview);
      if (output?.coverage) {
        svg.querySelectorAll('[data-element-id]').forEach(symbol => {
          const entry = snapshot.netSurfaces.elements.find(item => item.id === symbol.dataset.elementId);
          symbol.classList.add(!entry?.valid ? 'coverage-unresolved' :
            entry.selectedMm2 > 0 ? 'coverage-included' : 'coverage-excluded');
        });
      }
      renderSketch();
      if (focusedWall) {
        [...drawing.querySelectorAll('[data-wall]')].find(group => group.dataset.wall === focusedWall)?.focus({ preventScroll: true });
      }
    }

    function paintReference() {
      const shown = Boolean((interactive || output) && reference?.visible && referenceUrl && camera);
      svg.classList.toggle('reference-visible', shown);
      referenceImage.setAttribute('visibility', shown ? 'visible' : 'hidden');
      if (!shown) { referenceMarkers.replaceChildren(); return; }
      const transform = referencePreview?.transform ?? reference;
      const at = pixel => project(roomReference.pixelToWorld(transform, pixel), size, camera);
      const origin = at({ x: 0, y: 0 }), right = at({ x: 1, y: 0 }), down = at({ x: 0, y: 1 });
      referenceImage.setAttribute('transform', `matrix(${right.x - origin.x} ${right.y - origin.y} ${down.x - origin.x} ${down.y - origin.y} ${origin.x} ${origin.y})`);
      referenceImage.setAttribute('opacity', referenceOpacity ?? reference.opacity);
      referenceImage.setAttribute('width', reference.width);
      referenceImage.setAttribute('height', reference.height);
      const { points, label: markerLabel } = referencePreview ?? {};
      const marks = (points ?? []).map(at);
      const nodes = marks.length === 2 ? [line(...marks, 'reference-line')] : [];
      marks.forEach((mark, index) => {
        nodes.push(element('circle', { cx: mark.x, cy: mark.y, r: 5, class: 'reference-point' }),
          element('text', { x: mark.x + 9, y: mark.y - 8, class: 'reference-measurement' }, String(index + 1)));
      });
      if (marks.length === 2 && markerLabel) {
        const mid = annotation(...marks);
        nodes.push(element('text', { x: mid.x, y: mid.y + 2, class: 'dimension' }, markerLabel));
      }
      referenceMarkers.replaceChildren(...nodes);
    }

    function renderSketch() {
      if (!camera || !overlay) { sketch.replaceChildren(); return; }
      const map = world => project(world, size, camera);
      const { proposal, guide, marker, anchor } = overlay;
      const nodes = [];
      if (guide) {
        const { x, y } = map(guide.point);
        if (guide.horizontal) nodes.push(line({ x: 0, y }, { x: size.width, y }, 'snap-guide'));
        if (guide.vertical) nodes.push(line({ x, y: 0 }, { x, y: size.height }, 'snap-guide'));
      }
      if (proposal?.kind === 'rectangle') {
        const points = proposal.points.map(map);
        for (let i = 1; i < points.length; i++) nodes.push(line(points[i - 1], points[i], 'draft-line'));
        if (!proposal.requiresExact) nodes.push(label(points[0], points[1], proposal.width, true), label(points[1], points[2], proposal.depth, true));
      } else if (proposal) {
        const start = map(proposal.start), end = map(proposal.end);
        nodes.push(line(start, end, 'draft-line'));
        if (!proposal.requiresExact) nodes.push(label(start, end, `${proposal.length} · ${proposal.angle}°`, true));
      }
      if (anchor) nodes.push(point(map(anchor), 4.5, 'draft-point'));
      if (marker) {
        const { x, y } = map(marker);
        nodes.push(element('rect', { x: x - 6, y: y - 6, width: 12, height: 12, class: 'snap-target' }));
      }
      sketch.replaceChildren(...nodes);
    }

    function selectCanvas(target) {
      if (svg.dataset.elementTool || svg.dataset.referenceTool) return;
      const tool = svg.dataset.tool;
      if (tool && tool !== 'select' && tool !== 'delete') return;
      const vertex = target.closest('[data-vertex]');
      if (vertex && tool === 'select') {
        const index = Number(vertex.dataset.vertex);
        selectedVertex = snapshot.room.vertices[index].id;
        selectWall(snapshot.walls[Math.min(index, snapshot.walls.length - 1)].id);
        render();
        [...drawing.querySelectorAll('[data-vertex]')].find(dot => Number(dot.dataset.vertex) === index)?.focus({ preventScroll: true });
      } else {
        const group = target.closest('[data-wall]');
        if (!group) return;
        const hadVertex = selectedVertex !== null && selectedVertex !== undefined;
        selectedVertex = null;
        selectWall(group.dataset.wall, tool === 'delete');
        if (hadVertex) render();
      }
    }
    if (!output) {
      drawing.addEventListener('click', event => selectCanvas(event.target));
      drawing.addEventListener('keydown', event => {
        if (!['Enter', ' '].includes(event.key) || !event.target.closest('[data-wall], [data-vertex]')) return;
        event.preventDefault();
        selectCanvas(event.target);
      });
      const resize = new ResizeObserver(render);
      resize.observe(viewport);
      window.addEventListener('pagehide', () => resize.disconnect(), { once: true });
    }

    return {
      update(state, nextDraft, nextSelected, invalidWalls) {
        if (selected !== nextSelected && !state.room.vertices.some(vertex => vertex.id === selectedVertex)) selectedVertex = null;
        snapshot = state; draft = nextDraft; selected = nextSelected; invalid = invalidWalls; render();
      },
      setInteractive(active) { interactive = active; if (!active) selectedVertex = null; render(); },
      setReference(next, url) {
        const changed = url !== referenceUrl || referenceOpacity !== undefined ||
          referencePaintKeys.some(key => reference?.[key] !== next?.[key]);
        reference = next;
        referenceOpacity = undefined;
        if (!changed) return;
        if (url !== referenceUrl) {
          if (url) referenceImage.setAttribute('href', url);
          else referenceImage.removeAttribute('href');
        }
        referenceUrl = url;
        render();
      },
      referencePreview(next) { referencePreview = next; paintReference(); },
      referenceOpacity(value) { referenceOpacity = value; paintReference(); },
      fitReference() {
        if (!reference || !interactive || !reference.visible) return;
        automatic = false;
        camera = fitCamera(roomReference.referenceBounds(reference), size, null, 1);
        render();
      },
      sketch(next) { overlay = next; renderSketch(); },
      selectElement(id) { architecturalSelection = id; render(); },
      elementPreview(next) {
        architecturalPreview = next;
        elements?.paintDraft(svg, camera && (world => project(world, size, camera)), architecturalPreview);
      },
      screen(world) { return camera && project(world, size, camera); },
      world(pixel) { return camera && unproject(pixel, size, camera); },
      get gridStepMm() { return gridStepMm; },
      pointer: event => pointer(svg, event),
      translate(dx, dy) {
        if (!camera) return;
        automatic = false;
        camera = { ...camera, x: camera.x - dx / camera.scale, y: camera.y + dy / camera.scale };
        render();
      },
      fit() { automatic = true; render(); },
      zoom(factor, pixel) {
        if (!camera) return;
        automatic = false;
        camera = zoomCamera(camera, size, factor, pixel);
        render();
      },
      pan(direction) {
        if (!camera) return;
        automatic = false;
        camera = moveCamera(camera, direction);
        render();
      },
      get automatic() { return automatic; },
    };
  }

  const api = { fitCamera, project, unproject, zoomCamera, annotation, moveCamera, createView, layoutCaptions, pointer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.roomPlanView = api;
})(globalThis);
