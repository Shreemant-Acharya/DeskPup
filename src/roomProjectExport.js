'use strict';

const { BrowserWindow } = require('electron');
const { promises: fs } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { ProjectError, writeAtomic } = require('./core/roomProject');
const { safeFilename } = require('./roomProjectManager');

const MAX_PNG = 16 * 1024 * 1024;
const MAX_REPORT_HTML = 45 * 1024 * 1024;
const MAX_PDF = 96 * 1024 * 1024;
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const printCSS = `
  * { box-sizing: border-box; }
  html { color-scheme: light; }
  body { color: #1e3651; background: white; font: 10pt/1.42 "Segoe UI", Arial, sans-serif; margin: 0; }
  header { padding: 0 0 12px; border-bottom: 2px solid #245d87; break-inside: avoid; }
  header span { color: #245d87; font-size: 9pt; font-weight: 800; letter-spacing: .09em; text-transform: uppercase; }
  h1 { margin: 3px 0; font-size: 26pt; line-height: 1.2; }
  h2, figcaption { margin: 0 0 5px; font-size: 13pt; font-weight: 700; break-after: avoid; }
  section { margin: 16px 0; }
  p { margin: 0 0 4px; }
  table { width: 100%; border-collapse: collapse; table-layout: auto; font-size: 9pt; }
  th, td { padding: 5px 7px; border-bottom: 1px solid #d9e3ed; vertical-align: top; text-align: left; }
  th { color: #203f60; background: #ecf3f9; }
  thead { display: table-header-group; }
  tr, figure, .compact-report { break-inside: avoid; }
  .report-note { margin-top: 6px; font-size: 9pt; color: #435e77; }
  figure { margin: 12px 0; border: 1px solid #d9e3ed; padding: 10px; }
  figure svg { display: block; width: 100%; height: auto; max-height: 136mm; }
  .callout { padding: 8px 10px; background: #fff6e6; border-left: 3px solid #a05b08; }
  .callout p, .callout ul { margin: 5px 0 0; }
  .notes { white-space: pre-wrap; }
  h1, h2, p, td, th, li, figcaption { overflow-wrap: anywhere; }
`;

function validatePNG(input) {
  if (!(input instanceof Uint8Array) || input.byteLength < 33 || input.byteLength > MAX_PNG) {
    throw new ProjectError('The generated PNG exceeds the supported size or is missing.');
  }
  const buffer = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (!buffer.subarray(0, 8).equals(signature) || buffer.toString('ascii', 12, 16) !== 'IHDR' ||
      buffer.readUInt32BE(16) !== 2400 || buffer.readUInt32BE(20) !== 1600 ||
      buffer.toString('ascii', buffer.length - 8, buffer.length - 4) !== 'IEND') {
    throw new ProjectError('The generated PNG is invalid.');
  }
  return buffer;
}

async function printPDF(html, landscape, tempDirectory) {
  const directory = await fs.mkdtemp(path.join(tempDirectory, 'deskpup-report-'));
  const document = path.join(directory, 'report.html');
  let worker;
  try {
    const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
    await fs.writeFile(document, '<!doctype html><html lang="en"><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
      '<title>DeskPup Room Report</title><style>' + printCSS + '</style><body>' + html + '</body></html>', { flag: 'wx', mode: 0o600 });
    worker = new BrowserWindow({ show: false, webPreferences: {
      sandbox: true, nodeIntegration: false, contextIsolation: true, javascript: false,
    } });
    worker.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    worker.webContents.on('will-navigate', event => event.preventDefault());
    await worker.loadFile(document);
    return await worker.webContents.printToPDF({
      pageSize: 'A4', landscape, printBackground: true, displayHeaderFooter: true,
      margins: { top: 0.45, bottom: 0.55, left: 0.5, right: 0.5 },
      headerTemplate: '<span></span>',
      footerTemplate: '<div style="width:100%;padding:0 13mm;color:#516985;font:9px Arial;">DeskPup Room Planner' +
        '<span style="float:right">Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>',
    });
  } finally {
    if (worker && !worker.isDestroyed()) worker.destroy();
    await fs.unlink(document).catch(() => {});
    await fs.rmdir(directory).catch(() => {});
  }
}

function createProjectExporter({ dialog, tempDirectory }) {
  let batch = null;

  async function chooseFile(window, name, extension) {
    const response = await dialog.showSaveDialog(window, { title: extension === 'pdf' ? 'Export Room Report' : 'Export Floor Plan',
      defaultPath: safeFilename(name) + (extension === 'png' ? '-floor-plan' : '') + '.' + extension,
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
    if (response.canceled || !response.filePath) return null;
    if (response.filePath.toLowerCase().endsWith('.' + extension)) return response.filePath;
    const target = response.filePath + '.' + extension;
    try {
      await fs.access(target);
      const choice = await dialog.showMessageBox(window, { type: 'warning', message: 'Replace the existing export?',
        detail: target, buttons: ['Replace', 'Cancel'], defaultId: 1, cancelId: 1 });
      return choice.response === 0 ? target : null;
    } catch (error) {
      if (error.code === 'ENOENT') return target;
      throw error;
    }
  }

  return async function output(action, window, payload, project, snapshot) {
    if (action === 'project-export-elevations') {
      const ids = payload?.walls;
      if (!Array.isArray(ids) || !ids.length || ids.length > 500 || new Set(ids).size !== ids.length ||
          ids.some(id => typeof id !== 'string' || !snapshot.walls.some(wall => wall.id === id))) {
        throw new ProjectError('Select valid wall elevations to export.');
      }
      const selection = await dialog.showOpenDialog(window, { title: 'Choose a Folder for Wall Elevations',
        properties: ['openDirectory', 'createDirectory'] });
      if (selection.canceled || !selection.filePaths[0]) return null;
      const folder = await fs.mkdtemp(path.join(selection.filePaths[0], safeFilename(project.name) + '-elevations-'));
      const token = randomUUID();
      batch = { token, folder, files: new Map(snapshot.walls.filter(wall => ids.includes(wall.id))
        .map(wall => [wall.id, 'wall-' + wall.label + '-' + safeFilename(wall.name) + '.png'])) };
      return { token, folder };
    }
    if (action === 'project-export-elevation' || action === 'project-export-finish') {
      if (!batch || payload?.token !== batch.token) throw new ProjectError('The export session has expired.');
      if (action === 'project-export-finish') {
        // Only paths created by this app are used. rmdir leaves exported images intact.
        const folder = batch.folder;
        batch = null;
        await fs.rmdir(folder).catch(() => {});
        return null;
      }
      const name = batch.files.get(payload.wallId);
      if (!name) throw new ProjectError('That wall is unavailable in the current export.');
      await writeAtomic(path.join(batch.folder, name), validatePNG(payload.bytes), MAX_PNG);
      batch.files.delete(payload.wallId);
      return null;
    }
    if (payload?.format === 'plan') {
      const bytes = validatePNG(payload.bytes);
      const file = await chooseFile(window, project.name, 'png');
      if (!file) return null;
      await writeAtomic(file, bytes, MAX_PNG);
      return { saved: 'Floor plan exported to ' + file };
    }
    if (payload?.format !== 'pdf' || typeof payload.html !== 'string' || typeof payload.landscape !== 'boolean' ||
        !payload.html || Buffer.byteLength(payload.html) > MAX_REPORT_HTML) {
      throw new ProjectError('The report content is invalid or exceeds the supported size.');
    }
    const file = await chooseFile(window, project.name, 'pdf');
    if (!file) return null;
    const bytes = await printPDF(payload.html, payload.landscape, tempDirectory);
    await writeAtomic(file, bytes, MAX_PDF);
    return { saved: 'PDF report exported to ' + file };
  };
}

module.exports = { createProjectExporter };
