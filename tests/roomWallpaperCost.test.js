'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlannerSession } = require('../src/core/roomPlanner');
const { parseLengthMm } = require('../src/core/solver');
const { estimateWallpaperCost } = require('../renderer/roomWallpaperCost');

const mmPerFoot = parseLengthMm(1, 'ft');
const coverage = (squareFeet, status = 'complete') => ({
  status,
  selectedMm2: squareFeet * mmPerFoot ** 2,
  finalSelectedMm2: status === 'complete' ? squareFeet * mmPerFoot ** 2 : null,
});
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, actual + ' ≠ ' + expected);

test('wallpaper material cost matches all four INR reference estimates', () => {
  for (const [area, rate, total] of [[520, '100', 52000], [479, '75', 35925], [552, '85', 46920], [120.5, '80.50', 9700.25]]) {
    const result = estimateWallpaperCost(coverage(area), rate, mmPerFoot);
    assert.equal(result.status, 'estimated');
    close(result.areaSqFt, area);
    close(result.total, total);
  }
});

test('metric coverage converts to square feet before multiplication and retains full precision', () => {
  const mm2 = 1123456.789;
  const report = { status: 'complete', finalSelectedMm2: mm2 };
  const result = estimateWallpaperCost(report, '80.509', mmPerFoot);
  const area = mm2 / mmPerFoot ** 2;
  close(result.areaSqFt, area);
  close(result.total, area * 80.509);
  assert.notEqual(result.total, Number(area.toFixed(2)) * 80.509);
});

test('zero, decimal prices, and zero selected coverage are valid', () => {
  assert.equal(estimateWallpaperCost(coverage(520), '0', mmPerFoot).total, 0);
  assert.equal(estimateWallpaperCost(coverage(0), '80.50', mmPerFoot).total, 0);
  close(estimateWallpaperCost(coverage(10), ' .75 ', mmPerFoot).total, 7.5);
  close(estimateWallpaperCost(coverage(10), '+8.5', mmPerFoot).total, 85);
});

test('negative and invalid prices leave the estimated cost unavailable', () => {
  for (const rate of ['-1', '-0.005', 'NaN', '1e2', '85/sq ft', '85.2.1', '₹85', '1,000', 'Infinity', '.', '+']) {
    const result = estimateWallpaperCost(coverage(520), rate, mmPerFoot);
    assert.equal(result.status, 'invalid-price', rate);
    assert.equal(result.total, undefined);
  }
  assert.equal(estimateWallpaperCost(coverage(520), ' ', mmPerFoot).status, 'empty-price');
  assert.equal(estimateWallpaperCost(coverage(520), '9'.repeat(400), mmPerFoot).status, 'invalid-price');
});

test('provisional, unresolved and missing final coverage do not produce a cost', () => {
  for (const report of [coverage(552, 'provisional'), coverage(400, 'unresolved'), { status: 'complete', selectedMm2: 900 }, null]) {
    const result = estimateWallpaperCost(report, '85', mmPerFoot);
    assert.equal(result.status, 'incomplete-area');
    assert.equal(result.total, undefined);
  }
});

test('committed geometry, coverage edits and undo/redo recalculate from the shared report', () => {
  const session = createPlannerSession();
  const read = () => {
    const snapshot = session.snapshot();
    return estimateWallpaperCost(snapshot.netSurfaces, '100', snapshot.surfaceUnits.ft);
  };
  assert.equal(read().status, 'incomplete-area');
  session.dispatch('properties', { height: '10 ft' });
  for (const [length, angle] of [['14 ft', 0], ['12 ft', 270], ['14 ft', 180], ['12 ft', 90]]) {
    session.dispatch('add', { length, angle });
  }
  close(read().total, 52000);
  const wall = session.snapshot().walls[0];
  session.dispatch('edit', { id: wall.id, height: '11 ft' });
  close(read().total, 53400);
  session.dispatch('undo');
  close(read().total, 52000);
  session.dispatch('redo');
  close(read().total, 53400);
  session.dispatch('edit', { id: wall.id, included: false });
  close(read().total, 38000);
  session.dispatch('unit', { unit: 'ft' });
  close(read().total, 38000);
  session.dispatch('undo');
  session.dispatch('undo');
  close(read().total, 53400);
  session.dispatch('redo');
  close(read().total, 38000);
});
