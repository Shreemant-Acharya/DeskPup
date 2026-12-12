'use strict';

// Verifies a source or packaged app in an empty profile. The debug socket exists
// only for the spawned test instance and listens on loopback.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

async function until(action, description) {
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    const result = await action();
    if (result) return result;
    await delay(100);
  }
  throw new Error('Timed out waiting for ' + description);
}

async function evaluate(target, expression) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Renderer stopped responding')), 8000);
      socket.addEventListener('message', event => {
        const message = JSON.parse(event.data);
        if (message.id !== 1) return;
        clearTimeout(timer);
        if (message.error || message.result.exceptionDetails) {
          reject(new Error(message.error?.message || message.result.exceptionDetails.exception?.description || 'Renderer check failed'));
        } else resolve(message.result.result.value);
      });
      socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate',
        params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    return result;
  } finally { socket.close(); }
}

async function main() {
  const [executable, source] = process.argv.slice(2);
  if (!executable) throw new Error('Usage: node tools/smokeDesktop.js <app-executable> [source-directory]');
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'deskpup-desktop-smoke-'));
  const app = spawn(path.resolve(executable), [...(source ? [path.resolve(source)] : []),
    '--user-data-dir=' + profile, '--remote-debugging-port=0'], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let logs = '', spawnError, port;
  app.stderr.on('data', chunk => { logs = (logs + chunk).slice(-4000); });
  app.on('error', error => { spawnError = error; });

  try {
    port = await until(async () => {
      if (spawnError || app.exitCode !== null) throw spawnError ?? new Error('DeskPup exited before startup: ' + logs);
      const info = await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
      return Number(info.split(/\r?\n/)[0]);
    }, 'desktop debugging endpoint');
    const page = name => until(async () => {
      const response = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(2000) });
      return (await response.json()).find(target => target.type === 'page' && target.url.startsWith('file:') &&
        new URL(target.url).pathname.endsWith('/renderer/' + name));
    }, name);
    const pet = await page('pet.html');
    await until(() => evaluate(pet, "Boolean(window.pup && document.getElementById('pet'))"), 'pet renderer');
    assert.equal(await evaluate(pet, "pup.solve('5 feet to mm').then(answer => answer.main.text)"), '1524 mm');
    await evaluate(pet, 'pup.openRoomPlanner()');
    const planner = await page('roomPlanner.html');
    await until(() => evaluate(planner, "document.getElementById('workspace')?.getAttribute('aria-busy') === 'false'"), 'Room Planner initialization');
    assert.equal(await evaluate(planner, "pup.roomPlanner('snapshot').then(answer => answer.ok && answer.data.walls.length)"), 0);
    console.log('DeskPup started, converted a measurement, and opened Room Planner.');
  } finally {
    if (app.pid && app.exitCode === null && app.signalCode === null) {
      const exited = once(app, 'exit');
      try {
        if (port) {
          const response = await fetch('http://127.0.0.1:' + port + '/json/version', { signal: AbortSignal.timeout(1000) });
          const browser = new WebSocket((await response.json()).webSocketDebuggerUrl);
          browser.addEventListener('open', () => {
            browser.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
          }, { once: true });
          try { await Promise.race([exited, delay(2000)]); }
          finally { browser.close(); }
        }
      } catch { /* Fall back to terminating this isolated test process. */ }
      if (app.exitCode === null && app.signalCode === null) {
        console.warn('Browser.close timed out. Terminating isolated test process.');
        app.kill();
        await Promise.race([exited, delay(3000)]);
        assert.ok(app.exitCode !== null || app.signalCode !== null, 'Test process still running');
      } else {
        assert.equal(app.exitCode, 0, 'Unexpected desktop exit status');
        console.log('Desktop exited cleanly with status 0.');
      }
    }
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
