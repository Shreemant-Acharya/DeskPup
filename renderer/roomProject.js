'use strict';
/* global pup */

((root) => {
  function createProjectControls({ getSnapshot, getSelectedWall, isBusy, setBusy, onLoad, notice, makeExport }) {
    const $ = id => document.getElementById(id);
    const menu = $('projectMenu'), panel = $('projectPanel'), form = $('projectForm');
    const price = $('wallpaperPrice');
    let project, priceWrites = Promise.resolve();

    function sync(details, replacePrice = false) {
      if (!details) return;
      project = details;
      $('projectTitle').textContent = project.name;
      $('projectTitle').title = project.file ?? project.name;
      $('projectState').textContent = project.dirty ? 'Unsaved changes' : project.file ? 'Saved' : 'New project';
      document.title = 'DeskPup Room Planner · ' + project.name + (project.dirty ? ' *' : '');
      if (replacePrice) price.value = project.price;
    }

    async function request(action, payload) {
      const response = await pup.roomPlanner(action, payload);
      if (!response.ok) throw new Error(response.errors.map(issue => issue.message).join(' '));
      return response.data;
    }

    price.addEventListener('input', () => {
      const value = price.value.trim();
      if (value && (!/^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || !Number.isFinite(Number(value)))) return;
      priceWrites = priceWrites.then(async () => {
        if (!project) return;
        const result = await request('project-price', { price: value });
        sync(result.project);
      }).catch(error => notice(error.message, true));
    });

    async function perform(action, payload) {
      if (!project || isBusy()) return;
      setBusy(true);
      menu.open = false;
      notice();
      try {
        await priceWrites;
        const result = await request(action, payload);
        if (result?.snapshot) onLoad(result.snapshot);
        else if (result?.project) sync(result.project);
        if (result?.saved) notice(result.saved);
      } catch (error) { notice(error.message, true); }
      finally { setBusy(false); }
    }

    function recentList() {
      const list = $('projectRecentList');
      list.replaceChildren();
      $('emptyProjectRecent').hidden = project.recent.length > 0;
      for (const entry of project.recent) {
        const row = document.createElement('li');
        const open = document.createElement('button');
        open.type = 'button';
        open.textContent = entry.name;
        open.addEventListener('click', () => { panel.close(); void perform('project-open-recent', { file: entry.file }); });
        const detail = document.createElement('small');
        detail.textContent = entry.file + ' · ' + new Date(entry.openedAt).toLocaleString();
        const forget = document.createElement('button');
        forget.type = 'button';
        forget.textContent = 'Remove from list';
        forget.addEventListener('click', async () => { await perform('project-forget', { file: entry.file }); recentList(); });
        row.append(open, detail, forget);
        list.append(row);
      }
    }

    function exportFields() {
      const format = $('projectExportFormat').value;
      const snapshot = getSnapshot();
      document.querySelectorAll('[data-export-for]').forEach(node => {
        node.hidden = !node.dataset.exportFor.split(' ').includes(format);
      });
      const select = $('projectExportWalls');
      const ids = new Set([...select.selectedOptions].map(option => option.value));
      if (!ids.size && format === 'elevations') ids.add(getSelectedWall() ?? snapshot.walls[0]?.id);
      select.replaceChildren(...snapshot.walls.map(wall => new Option(wall.name + ' · ' + wall.label, wall.id, false, ids.has(wall.id))));
      $('projectExportSubmit').disabled = format !== 'pdf' && !snapshot.walls.length && !snapshot.reference;
    }

    function showPanel(mode) {
      menu.open = false;
      panel.dataset.mode = mode;
      $('projectPanelTitle').textContent = { details: 'Rename project', recent: 'Recent projects', export: 'Export project' }[mode];
      $('projectDetailsFields').hidden = mode !== 'details';
      $('projectRecentFields').hidden = mode !== 'recent';
      $('projectExportFields').hidden = mode !== 'export';
      $('projectDetailsSubmit').hidden = mode !== 'details';
      $('projectExportSubmit').hidden = mode !== 'export';
      if (mode === 'details') {
        $('projectNameInput').value = project.name;
        $('projectNotes').value = project.notes;
      } else if (mode === 'recent') recentList();
      else exportFields();
      panel.showModal();
      if (mode === 'details') $('projectNameInput').focus();
    }

    menu.addEventListener('click', event => {
      const action = event.target.closest('button')?.dataset.projectAction;
      if (!action || !project || isBusy()) return;
      if (['details', 'recent', 'export'].includes(action)) showPanel(action);
      else void perform('project-' + action);
    });

    document.addEventListener('pointerdown', event => {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    });
    menu.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !menu.open) return;
      event.preventDefault();
      menu.open = false;
      menu.querySelector('summary').focus();
    });

    $('projectExportFormat').addEventListener('change', exportFields);
    $('projectPanelCancel').addEventListener('click', () => panel.close());
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (isBusy()) return;
      const mode = panel.dataset.mode;
      if (mode === 'details') {
        panel.close();
        await perform('project-details', { name: $('projectNameInput').value, notes: $('projectNotes').value });
      } else if (mode === 'export') {
        const options = Object.fromEntries([...form.querySelectorAll('[data-export-option]')].map(item =>
          [item.dataset.exportOption, item.type === 'checkbox' ? item.checked : item.value]));
        options.walls = [...$('projectExportWalls').selectedOptions].map(option => option.value);
        if (options.format === 'elevations' && options.elevationScope === 'selected' && !options.walls.length) {
          $('projectExportStatus').textContent = 'Select one or more wall elevations.';
          return;
        }
        $('projectExportStatus').textContent = '';
        panel.close();
        setBusy(true);
        notice('Preparing export…');
        try {
          await priceWrites;
          const result = await makeExport(getSnapshot(), project, options);
          notice(result?.saved ?? '');
        } catch (error) { notice(error.message, true); }
        finally { setBusy(false); }
      }
    });

    document.addEventListener('keydown', event => {
      if (!project || isBusy() || event.isComposing || event.defaultPrevented || event.repeat ||
          document.querySelector('dialog[open]') || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const action = { n: 'new', o: 'open', s: event.shiftKey ? 'save-as' : 'save' }[event.key.toLowerCase()];
      if (!action || (event.shiftKey && action !== 'save-as')) return;
      event.preventDefault();
      void perform('project-' + action);
    });
    pup.onRoomRecoveryError(message => notice(message, true));

    function command(effect) {
      if (effect.type === 'export') {
        $('projectExportFormat').value = effect.format;
        form.querySelector('[data-export-option="elevationScope"]').value = effect.all ? 'all' : effect.wall ? 'selected' : 'current';
        showPanel('export');
        if (effect.wall) [...$('projectExportWalls').options].forEach(option => { option.selected = option.value === effect.wall; });
        return;
      }
      if (effect.operation === 'recent') { showPanel('recent'); return; }
      return perform('project-' + effect.operation, effect.name ? { name: effect.name } : undefined);
    }

    return { sync, command };
  }

  root.roomProject = { createProjectControls };
})(globalThis);
