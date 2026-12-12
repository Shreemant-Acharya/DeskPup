'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');
const project = require('../package.json');

const archive = process.argv[2];
if (!archive) throw new Error('Usage: node tools/verifyPackagedAssets.js <app.asar>');
const entries = asar.listPackage(archive).map(file => file.replaceAll('\\', '/').replace(/^\/+/, ''));
const roots = new Set(['main.js', 'preload.js', 'src', 'renderer', 'assets', 'node_modules', 'package.json']);
assert.ok(entries.length > 0);
for (const entry of entries) assert.ok(roots.has(entry.split('/')[0]), 'Unexpected packaged path: ' + entry);
for (const name of ['assets/icon.ico', 'assets/icon.icns', 'node_modules/next', 'node_modules/react', 'node_modules/typescript']) {
  assert.ok(!entries.some(entry => entry === name || entry.startsWith(name + '/')), 'Build-only file or package: ' + name);
}
const read = entry => asar.extractFile(archive, path.normalize(entry));
assert.equal(JSON.parse(read('package.json')).version, project.version);
for (const name of [
  'main.js', 'preload.js', 'src/desktopPlatform.js', 'renderer/roomPlanner.html', 'renderer/roomPlanner.js',
  'src/core/roomProject.js', 'renderer/roomProjectExport.js', 'renderer/library.html', 'assets/icon.png', 'assets/tray.png',
  'assets/models/vosk-model-small-en-in-0.4.tar.gz', 'node_modules/vosk-browser/dist/vosk.js',
]) assert.ok(read(name).equals(fs.readFileSync(path.join(__dirname, '..', name))), 'Missing or different resource: ' + name);
assert.ok(entries.some(entry => entry.startsWith('node_modules/@tesseract.js-data/eng/') && entry.endsWith('.traineddata.gz')));
console.log('App archive allowlist, version, desktop resources and offline models verified.');
