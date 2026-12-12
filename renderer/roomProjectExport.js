'use strict';
/* global pup, roomPlanView, roomElements, roomWallpaperCost */

((root) => {
  const width = 960, height = 640;
  const ns = 'http://www.w3.org/2000/svg';
  const drawingCSS = `
    text { font-family: "Segoe UI", sans-serif; }
    .floor-fill { fill: #ecf3fc; }
    #planGrid path { fill: none; stroke: #dce5ef; }
    .wall-line { fill: none; stroke: #253d5d; stroke-width: 3; stroke-linecap: round; }
    .wall-hit, .opening-hit { stroke: transparent !important; }
    .dimension, .element-caption, .elevation-caption, .elevation-orientation {
      text-anchor: middle; font-size: 12px; font-weight: 600; fill: #243d5e;
      stroke: white; stroke-width: 3; stroke-linejoin: round; paint-order: stroke;
    }
    .architectural-symbol { color: #365778; }
    .architectural-symbol :is(line, path, polygon, polyline) { stroke: currentColor; stroke-width: 1.6; fill: none; stroke-linejoin: round; }
    .architectural-symbol polygon { fill: #e2eefa; }
    .architectural-symbol :is(.opening-marker,.door-arc) { stroke-dasharray: 4 2; }
    .architectural-symbol:is(.beam,.spanning-beam) polygon, .architectural-symbol.niche polyline { stroke-dasharray: 6 3; fill: none; }
    .architectural-symbol.invalid, .architectural-symbol.coverage-unresolved { color: #a82939; }
    .plan-wall.invalid .wall-line, .plan-wall.coverage-unresolved .wall-line { stroke: #a82939; }
    .plan-wall.coverage-included .wall-line { stroke: #127357; stroke-width: 4; }
    .plan-wall.coverage-excluded .wall-line { stroke: #738397; stroke-dasharray: 7 4; }
    .architectural-symbol.coverage-included { color: #127357; }
    .architectural-symbol.coverage-excluded { color: #738397; }
    .elevation-wall, .elevation-shape { stroke: #253d5d; stroke-width: 1.6; fill: #ecf3fc; }
    .elevation-wall { stroke-width: 2.4; } .elevation-shape { fill: #dae8f7; }
    .elevation-symbol.opening .elevation-shape, .elevation-symbol.niche .elevation-shape { fill: #fff; }
    .elevation-symbol:is(.beam,.spanning-beam,.niche) .elevation-shape { stroke-dasharray: 6 3; }
    .elevation-symbol.unresolved .elevation-shape, .elevation-wall.unresolved { stroke: #a82939; stroke-dasharray: 5 3; }
    .window-mullion,.section-mark,.inset-line,.elevation-dimension-line { fill: none; stroke: #547190; stroke-width: 1.1; }
    .section-mark,.inset-line { stroke-dasharray: 4 3; }
    .elevation-orientation { text-anchor: start; fill: #127357; }
    .elevation-orientation.end { text-anchor: end; fill: #547190; }
    .export-heading { font-weight: 700; fill: #223a5a; font-size: 17px; }
    .export-key { fill: #3a526e; font-size: 11px; }
  `;

  function svgNode(name, attributes, content) {
    const node = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (content) node.textContent = content;
    return node;
  }

  function prepare(svg, name, coverage) {
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    for (const attribute of [...svg.attributes]) {
      if (!['xmlns', 'width', 'height', 'viewBox'].includes(attribute.name)) svg.removeAttribute(attribute.name);
    }
    for (const child of svg.querySelectorAll('[tabindex], [role], [aria-pressed]')) {
      for (const attribute of ['tabindex', 'role', 'aria-pressed']) child.removeAttribute(attribute);
    }
    svg.prepend(svgNode('style', {}, drawingCSS), svgNode('rect', { width, height, fill: '#fff' }));
    if (name) svg.append(svgNode('text', { x: 20, y: 28, class: 'export-heading' }, name.length > 80 ? name.slice(0, 79) + '…' : name));
    if (coverage) svg.append(svgNode('text', { x: 20, y: height - 18, class: 'export-key' },
      'Coverage · Green: included · Dashed grey: excluded wall · Red: unresolved'));
    return new XMLSerializer().serializeToString(svg);
  }

  async function read(action, payload) {
    const response = await pup.roomPlanner(action, payload);
    if (!response.ok) throw new Error(response.errors.map(issue => issue.message).join(' '));
    return response.data;
  }

  async function dataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('The reference image could not be prepared for export.'));
      reader.readAsDataURL(blob);
    });
  }

  async function referenceData(snapshot) {
    const asset = await read('reference-asset', { id: snapshot.reference.id });
    return dataURL(new Blob([asset.bytes], { type: asset.mime }));
  }

  async function referenceFigure(snapshot) {
    const svg = svgNode('svg', { viewBox: '0 0 ' + width + ' ' + height });
    svg.append(svgNode('image', { href: await referenceData(snapshot), x: 20, y: 20, width: width - 40, height: height - 40,
      preserveAspectRatio: 'xMidYMid meet' }));
    return prepare(svg);
  }

  async function floorPlan(snapshot, options, source) {
    const svg = source.cloneNode(true);
    for (const layer of svg.querySelectorAll('g[id]')) layer.replaceChildren();
    const input = { width, height, ...options };
    const view = roomPlanView.createView(svg, null, options.elements ? roomElements : null, input);
    if (options.reference && snapshot.reference) {
      view.setReference({ ...snapshot.reference, visible: true }, await referenceData(snapshot));
    } else svg.querySelector('#planReferenceImage').removeAttribute('href');
    const issues = snapshot.validation.errors.flatMap(issue => [issue.wallId, ...(issue.wallIds ?? [])]);
    view.update(snapshot, null, null, new Set(issues.filter(Boolean)));
    if (!options.grid) svg.querySelector('.grid-background').remove();
    if (options.reference && snapshot.reference) {
      svg.querySelector('.floor-fill')?.setAttribute('opacity', '.14');
    }
    return prepare(svg, options.report ? null : 'Floor plan', options.coverage);
  }

  function elevation(snapshot, wall, workspace, report = false) {
    return prepare(workspace.exportDrawing(snapshot, wall.id, width, height), report ? null : wall.label + ' · ' + wall.name);
  }

  async function png(svg) {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = width * 2.5;
      canvas.height = height * 2.5;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('The image export canvas could not be created.');
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('The PNG could not be encoded.');
      return new Uint8Array(await blob.arrayBuffer());
    } finally { URL.revokeObjectURL(url); }
  }

  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
  const figure = (title, svg) => '<figure><figcaption>' + escape(title) + '</figcaption>' + svg + '</figure>';
  const section = (title, content, compact = false) => '<section' + (compact ? ' class="compact-report"' : '') +
    '><h2>' + escape(title) + '</h2>' + content + '</section>';
  const table = (heads, rows) => '<table><thead><tr>' + heads.map(head => '<th>' + escape(head) + '</th>').join('') +
    '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map(cell => '<td>' + escape(cell) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';

  function pdfReport(snapshot, project, options, figures) {
    const net = snapshot.netSurfaces;
    const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
    const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
    const lengthUnit = snapshot.room.measurementUnit === 'ft-in' ? 'ft' : snapshot.room.measurementUnit;
    const feet = snapshot.surfaceUnits.ft;
    const length = value => Number.isFinite(value) ? number.format(value / snapshot.surfaceUnits[lengthUnit]) + ' ' + lengthUnit : '—';
    const area = value => Number.isFinite(value) ? number.format(value / feet ** 2) + ' sq ft' : '—';
    const { minX, maxX, minY, maxY } = snapshot.bounds;
    const facts = [
      ['Room', snapshot.room.name], ['Plan extents', length(maxX - minX) + ' × ' + length(maxY - minY)],
      ['Default wall height', snapshot.defaultHeight], ['Perimeter', snapshot.totals.perimeter],
      ['Floor area', snapshot.totals.floor ?? 'Awaiting valid closure'], ['Gross wall area', snapshot.totals.gross],
      [net.status === 'complete' ? 'Net selected wallpaper coverage' : 'Current coverage (unverified)', area(net.finalSelectedMm2 ?? net.selectedMm2)],
    ];
    if (options.wallpaperCost) {
      const cost = roomWallpaperCost.estimateWallpaperCost(net, project.price, feet);
      facts.push(['Wallpaper rate', project.price ? money.format(Number(project.price)) + '/sq ft' : 'No rate entered'],
        ['Estimated wallpaper material cost', cost.status === 'estimated' ? money.format(cost.total) :
          net.status !== 'complete' ? 'Pending complete coverage' : cost.status === 'empty-price' ? 'No rate entered' : 'Unavailable']);
    }
    const warnings = [...net.issues, ...net.warnings].map(issue => issue.message);
    const warningsHTML = net.status === 'complete' && !warnings.length ? '' :
      '<div class="callout"><strong>' + (net.status === 'complete' ? 'Calculation notes' :
        net.status === 'unresolved' ? 'Unresolved surface calculations' : 'Provisional surface calculations') + '</strong>' +
        (net.status !== 'complete' ? '<p>Coverage shown is a working amount. Final coverage and material cost await verification.</p>' : '') +
        (warnings.length ? '<ul>' + [...new Set(warnings)].map(message => '<li>' + escape(message) + '</li>').join('') + '</ul>' : '') + '</div>';
    const wallById = new Map(snapshot.walls.map(wall => [wall.id, wall]));
    const groundCoverage = options.surfaceBreakdown ? section('Wallpaper coverage breakdown', table(['Surface calculation', 'Area'], [
      ['Door openings', area(net.categoriesMm2.door)], ['Window openings', area(net.categoriesMm2.window)],
      ['Niche openings', area(net.categoriesMm2.niche)], ['Concealed original wall', area(net.categoriesMm2.concealed)],
      ['Unique deductions', area(net.uniqueDeductionMm2)], ['Exposed original wall', area(net.exposedWallMm2)],
      ['Exposed architectural faces', area(net.exposedArchitecturalMm2)], ['Excluded by settings', area(net.excludedMm2)],
    ]) + '<p class="report-note">The unique total counts overlapping deductions once.</p>', true) : '';
    const rows = net.walls.map(wall => {
      const view = wallById.get(wall.id);
      return [view.label + ' · ' + wall.name, view.length, view.height, area(wall.grossMm2), area(wall.uniqueDeductionMm2),
        area(wall.exposedMm2), area(wall.selectedMm2)];
    });
    const wallReport = options.surfaceBreakdown ? section('Wall surface breakdown', rows.length ?
      table(['Wall', 'Length', 'Height', 'Gross', 'Deductions', 'Exposed', 'Selected'], rows) : '<p>No walls added.</p>', rows.length <= 8) : '';
    const elementById = new Map(net.elements.map(element => [element.id, element]));
    const elementRows = snapshot.elements.map(element => {
      const report = elementById.get(element.id);
      const attached = report?.wallIds.map(id => wallById.get(id)?.label).filter(Boolean).join(', ');
      return [element.name, element.label, attached || '—', [element.widthMm, element.depthMm,
        Number.isFinite(element.topMm) && Number.isFinite(element.bottomMm) ? element.topMm - element.bottomMm : element.heightMm]
        .filter(value => Number.isFinite(value) && value > 0).map(length).join(' × '),
        report?.valid === false ? 'Unresolved' : area(report?.selectedMm2)];
    });
    const elementReport = options.elementList ? section('Architectural elements', elementRows.length ?
      table(['Element', 'Type', 'Walls', 'Dimensions', 'Selected area'], elementRows) : '<p>No elements added.</p>', elementRows.length <= 8) : '';
    const faceRows = options.surfaceBreakdown && options.elementList ? net.elements.flatMap(item => item.faces.map(face =>
      [item.name, face.name, face.state, area(face.exposedMm2), area(face.selectedMm2)])) : [];
    const faceReport = faceRows.length ? section('Architectural surface details',
      table(['Element', 'Surface', 'State', 'Exposed', 'Selected'], faceRows)) : '';
    const notes = options.notes && project.notes ? section('Project notes', '<p class="notes">' + escape(project.notes) + '</p>') : '';
    const currentDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(new Date());
    return '<main><header><span>DeskPup / Room Planner</span><h1>' + escape(project.name) + '</h1><p>Room assessment · ' +
      escape(currentDate) + '</p></header>' + section('Room measurements', table(['Measurement', 'Value'], facts)) +
      warningsHTML + notes + (figures.plan ? figure('Scaled floor plan', figures.plan) : '') +
      (figures.reference ? figure('Reference image', figures.reference) : '') + groundCoverage + wallReport + elementReport + faceReport +
      figures.elevations.map(entry => figure(entry.name, entry.svg)).join('') + '</main>';
  }

  async function exportProject(snapshot, project, options, { plan, elevation: workspace, selectedWall }) {
    if (options.format === 'plan') {
      const bytes = await png(await floorPlan(snapshot, options, plan));
      return read('project-export', { format: 'plan', bytes });
    }
    if (options.format === 'elevations') {
      const walls = options.elevationScope === 'all' ? snapshot.walls :
        options.elevationScope === 'selected' ? snapshot.walls.filter(wall => options.walls.includes(wall.id)) :
          [snapshot.walls.find(wall => wall.id === selectedWall) ?? snapshot.walls[0]].filter(Boolean);
      if (!walls.length) throw new Error('Add or select a wall elevation first.');
      const batch = await read('project-export-elevations', { walls: walls.map(wall => wall.id) });
      if (!batch) return null;
      let saved = 0;
      try {
        for (const wall of walls) {
          const bytes = await png(elevation(snapshot, wall, workspace));
          await read('project-export-elevation', { token: batch.token, wallId: wall.id, bytes });
          saved++;
        }
      } catch (error) {
        throw new Error(saved ? error.message + ' ' + saved + ' elevation images were saved.' : error.message);
      } finally {
        await read('project-export-finish', { token: batch.token });
      }
      return { saved: 'Saved ' + saved + (saved === 1 ? ' wall elevation to ' : ' wall elevations to ') + batch.folder };
    }
    const figures = { elevations: [] };
    if (options.floorPlan) figures.plan = await floorPlan(snapshot,
      { dimensions: true, identifiers: true, elements: true, grid: true, reference: options.reference, report: true }, plan);
    else if (options.reference && snapshot.reference) figures.reference = await referenceFigure(snapshot);
    if (options.wallElevations) {
      for (const wall of snapshot.walls) {
        figures.elevations.push({ name: wall.name + ' · ' + wall.label, svg: elevation(snapshot, wall, workspace, true) });
      }
    }
    return read('project-export', { format: 'pdf', landscape: options.orientation === 'landscape',
      html: pdfReport(snapshot, project, options, figures) });
  }

  root.roomProjectExport = { exportProject };
})(globalThis);
