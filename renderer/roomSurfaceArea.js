'use strict';

((root) => {
  const areaNumber = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 2 });
  const dimensionNumber = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 3 });
  const categoryNames = { door: 'Door opening', window: 'Window opening', concealed: 'Concealed wall', niche: 'Recess opening' };
  const elementGroups = [
    ['Doors', ['door']], ['Windows', ['window']], ['Pillars', ['corner-pillar', 'wall-pillar']],
    ['Beams', ['beam', 'spanning-beam']], ['Niches and recesses', ['niche']], ['Projections', ['projection']],
    ['Standalone elements', ['standalone-pillar']],
  ];

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function metrics(rows) {
    const list = node('dl', undefined, 'totals surface-metrics');
    for (const [name, value] of rows) {
      const row = node('div');
      row.append(node('dt', name), node('dd', value));
      list.append(row);
    }
    return list;
  }

  function createReport({ onWall }) {
    const $ = id => document.getElementById(id);
    const unitPicker = $('surfaceAreaUnit');
    const wallRows = $('surfaceWallRows'), elementRows = $('surfaceElementRows');
    let snapshot, verified;

    function units() {
      const roomUnit = snapshot.room.measurementUnit;
      const length = roomUnit === 'ft-in' ? 'ft' : roomUnit;
      const area = unitPicker.value === 'auto' ? length : unitPicker.value;
      const factor = snapshot.surfaceUnits;
      return {
        area: value => Number.isFinite(value) ? areaNumber.format(value / factor[area] ** 2) + ' sq ' + area : '—',
        length: value => Number.isFinite(value) ? dimensionNumber.format(value / factor[length]) + ' ' + length : '—',
      };
    }

    function group(key, label, open) {
      const details = node('details', undefined, 'surface-breakdown');
      details.dataset.reportKey = key;
      details.open = open.has(key);
      details.append(node('summary', label));
      return details;
    }

    function deductionsList(records, { area, length }) {
      const list = node('ul', undefined, 'surface-report-list');
      for (const record of records) {
        const { left, right, bottom, top } = record.region;
        list.append(node('li', record.name + ' · ' + categoryNames[record.category] + ' · ' +
          length(right - left) + ' × ' + length(top - bottom) + ' = ' + area(record.areaMm2)));
      }
      return list;
    }

    function walls(report, open, format) {
      const { area, length } = format;
      return report.walls.map(wall => {
        const detail = group('wall:' + wall.id, wall.name + ' · ' + area(wall.selectedMm2), open);
        const openWall = node('button', 'View elevation');
        openWall.type = 'button';
        openWall.dataset.reportWall = wall.id;
        openWall.addEventListener('click', () => onWall(wall.id));
        const heights = length(wall.startHeightMm) + (wall.startHeightMm !== wall.endHeightMm ? ' → ' + length(wall.endHeightMm) : '');
        detail.append(metrics([
          ['Length', length(wall.lengthMm)], ['Height', heights], ['Gross', area(wall.grossMm2)],
          ['Unique deductions', area(wall.uniqueDeductionMm2)], ['Remaining wall', area(wall.exposedMm2)],
          ['Coverage', wall.surface.state === 'unresolved' ? 'Unresolved' : wall.included ? 'Included' : 'Excluded'],
          ['Selected original wall', area(wall.selectedMm2)],
        ]));
        if (wall.deductions.length) detail.append(deductionsList(wall.deductions, format));
        if (wall.elementIds.length) {
          const names = report.elements.filter(item => wall.elementIds.includes(item.id));
          detail.append(node('p', 'Element references · ' + names.map(item => item.name +
            (item.wallIds.length > 1 ? ' (shared)' : '')).join(', '), 'hint'));
        }
        detail.append(openWall);
        return detail;
      });
    }

    function elements(report, open, format) {
      const { area, length } = format;
      return elementGroups.flatMap(([label, types]) => {
        const items = report.elements.filter(item => types.includes(item.type));
        if (!items.length) return [];
        const details = group('group:' + label, label + ' (' + items.length + ')', open);
        for (const item of items) {
          const card = group('item:' + item.id, item.name + ' · ' + area(item.selectedMm2), open);
          card.append(metrics([
            ['Removed original wall', area(item.removedWallMm2)], ['Exposed face area', area(item.exposedMm2)],
            ['Selected face area', area(item.selectedMm2)],
          ]));
          if (item.deductions.length) card.append(deductionsList(item.deductions, format));
          const list = node('ul', undefined, 'surface-report-list');
          for (const face of item.faces) {
            const row = node('li');
            row.dataset.reportSurface = face.id;
            const state = face.state === 'exposed' ? face.included ? 'Included' : 'Excluded' :
              { concealed: 'Concealed', opening: 'Opening', unresolved: 'Unresolved', unmodeled: 'Depth unspecified' }[face.state];
            const formula = face.dimensionsMm?.every(Number.isFinite) ?
              face.dimensionsMm.map(length).join(' × ') + ' = ' + area(face.grossMm2) : 'Dimensions unavailable';
            row.append(node('strong', face.name + ' · ' + state), node('div', formula, 'hint'));
            if (Number.isFinite(face.concealedMm2) && face.concealedMm2 > 0 && face.state !== 'opening') {
              row.append(node('div', 'Concealed ' + area(face.concealedMm2) + ' · Exposed ' + area(face.exposedMm2), 'hint'));
            }
            list.append(row);
          }
          for (const issue of [...item.errors, ...item.warnings]) list.append(node('li', issue.message, 'hint'));
          card.append(list);
          details.append(card);
        }
        return [details];
      });
    }

    function render(next = snapshot) {
      if (!next) return;
      if (snapshot?.room.id !== next.room.id) verified = undefined;
      snapshot = next;
      const report = snapshot.netSurfaces;
      if (report.status === 'complete') verified = report.finalSelectedMm2;
      const format = units(), { area } = format;
      $('netSurfacePanel').dataset.calculationStatus = report.status;
      $('netSelectedArea').textContent = area(report.selectedMm2);
      $('netAreaState').textContent = report.status === 'complete' ?
        'Selected net area · ' + report.includedSurfaceCount + ' surfaces' : report.status === 'provisional' ?
          'Provisional selected area · ' + (next.validation.validClosed ? 'Recess depth needs verification' : 'Room is open') :
          'Partial selected area · Unresolved geometry';
      const reference = $('previousNetArea');
      reference.hidden = report.status === 'complete' || verified === undefined;
      reference.textContent = reference.hidden ? '' : 'Last complete calculation · ' + area(verified);
      const categories = report.categoriesMm2;
      $('surfaceSummary').replaceChildren(...metrics([
        ['Gross original walls', area(report.grossWallMm2)], ['Door openings', area(categories.door)],
        ['Window openings', area(categories.window)], ['Concealed wall', area(categories.concealed)],
        ['Niche and recess openings', area(categories.niche)], ['Unique deductions', area(report.uniqueDeductionMm2)],
        ['Exposed original walls', area(report.exposedWallMm2)], ['Exposed architectural faces', area(report.exposedArchitecturalMm2)],
        ['Excluded by coverage settings', area(report.excludedMm2)], ['Selected net area', area(report.selectedMm2)],
      ]).children);
      $('surfaceUnionNote').textContent = 'Deduction categories show their individual areas. The unique total counts shared regions once.';
      $('surfaceCalculationIssues').replaceChildren(...[...report.issues, ...report.warnings].map(issue =>
        node('li', (issue.name ? issue.name + ' · ' : '') + issue.message, issue.severity)));
      const open = new Set([...document.querySelectorAll('#netSurfacePanel [data-report-key][open]')].map(el => el.dataset.reportKey));
      const focused = document.activeElement?.dataset.reportWall;
      wallRows.replaceChildren(...walls(report, open, format));
      elementRows.replaceChildren(...elements(report, open, format));
      if (!wallRows.childElementCount) wallRows.append(node('p', 'Add walls to see their areas.', 'hint'));
      if (!elementRows.childElementCount) elementRows.append(node('p', 'Add architectural elements to see their faces.', 'hint'));
      if (focused) [...wallRows.querySelectorAll('[data-report-wall]')].find(button => button.dataset.reportWall === focused)?.focus({ preventScroll: true });
    }

    unitPicker.addEventListener('change', () => render());
    return { render };
  }

  root.roomSurfaceArea = { createReport };
})(globalThis);
