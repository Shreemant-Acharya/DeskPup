'use strict';

const { parseLengthMm } = require('./solver');
const { formatLength } = require('./furniture');
const { TYPES } = require('./roomElements');
const { estimateWallpaperCost } = require('../../renderer/roomWallpaperCost');
const { RoomGeometryError } = require('./roomGeometry');
const { parseCommands, normalized, measurements, elementParameters, wallParameters, dimension, number } = require('./roomCommandParser');

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2,
  trailingZeroDisplay: 'stripIfInteger' });
const numberFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const directionName = { 0: 'right', 90: 'up', 180: 'left', 270: 'down' };
const key = value => String(value ?? '').trim().toLowerCase();
const mm = value => value + ' mm';
const action = (name, payload) => ({ action: name, payload });
const requirePositive = (value, unit, field, allowZero = false) => {
  const length = parseLengthMm(value, unit === 'ft-in' ? 'ft' : unit);
  if (!Number.isFinite(length) || (allowZero ? length < 0 : length <= 0)) throw new Error('Enter a valid ' + field + ' with units such as feet or millimetres.');
  return length;
};
const area = (value, snapshot) => Number.isFinite(value) ?
  numberFormat.format(value / snapshot.surfaceUnits.ft ** 2) + ' sq ft' : 'Unavailable';

class Clarification extends Error {
  constructor(message, field, state) {
    super(message);
    this.field = field;
    this.state = state;
  }
}

function selectTarget(list, reference, selection, type) {
  const ref = key(reference).replace(/^the /, '').replace(/^element /, '');
  const matches = ['it', 'its', 'that', 'selected', 'selected element', 'selected wall'].includes(ref) ?
    list.filter(item => item.id === selection) :
    list.filter(item => key(item.name) === ref || key(item.label) === ref && type === 'wall' ||
      key(item.id) === ref || (type === 'element' && (item.type === ref || key(item.label) === ref ||
        ref === 'pillar' && item.type.endsWith('pillar') || ref === 'beam' && item.type.endsWith('beam'))));
  if (matches.length > 1) throw new Clarification('More than one ' + type + ' matches. Choose ' +
    matches.map(item => type === 'wall' ? 'wall ' + item.label + ' (' + item.name + ')' : item.name).join(', ') + '.', 'target', type);
  if (!matches.length) throw new Clarification('Which ' + type + '? Use its label or name from Room Planner.', 'target', type);
  return matches[0];
}

function unitFor(text) {
  const value = key(text);
  if (/(?:mm|millimet(?:er|re)s?)$/.test(value)) return 'mm';
  if (/(?:cm|centimet(?:er|re)s?)$/.test(value)) return 'cm';
  if (/(?:feet|foot|ft|')$/.test(value)) return 'ft';
  if (/(?:inches|inch|in|")$/.test(value)) return /\b(?:ft|feet|foot)\b|'/i.test(value) ? 'ft' : 'in';
  if (/(?:m|met(?:er|re)s?)$/.test(value)) return 'm';
  return null;
}

function confirmGeometry(before, after) {
  if (after.validation.errors.length) throw new RoomGeometryError(after.validation.errors);
  const previous = new Set(before.elements.flatMap(item => item.validation.errors.map(issue => item.id + ':' + issue.code)));
  const conflicts = after.elements.flatMap(item => item.validation.errors.filter(issue => !previous.has(item.id + ':' + issue.code))
    .map(issue => item.name + ' · ' + issue.message));
  if (conflicts.length) throw new Error(conflicts.join(' '));
}

function roomMessage(command, snapshot, selection, tracked, manager) {
  const { type, target, parameters: p } = command;
  const unit = snapshot.room.measurementUnit;
  const referenceSelection = (name, kind) => key(name).startsWith('selected') ?
    selection[kind] ?? tracked[kind] : tracked[kind] ?? selection[kind];
  const wall = name => selectTarget(snapshot.walls, name, referenceSelection(name, 'wall'), 'wall');
  const element = name => selectTarget(snapshot.elements, name, referenceSelection(name, 'element'), 'element');
  const change = (steps, message, label = type, result = {}) => ({ steps, message, label, ...result });
  const effect = (name, message, values = {}) => ({ effect: { type: name, ...values }, message });
  const reply = message => ({ message });
  const missing = (message, field, state) => { throw new Clarification(message, field, state); };
  const foundWall = (id, name) => id ? snapshot.walls.find(item => item.id === id) : wall(name);
  const namedElement = () => {
    let item;
    try { item = element(target); }
    catch (error) {
      if (!(error instanceof Clarification)) throw error;
      if (p.wall) {
        const parent = wall(p.wall);
        item = selectTarget(snapshot.elements.filter(entry => entry.wallId === parent.id), target, selection.element ?? tracked.element, 'element');
      } else throw error;
    }
    if (p.wall && item.wallId !== wall(p.wall).id) throw new Error(item.name + ' is attached to another wall. Change the attachment using the element editor.');
    return item;
  };

  if (type === 'invalid-sequence') throw new Error('Each step must be a wall command. Separate them with “then” or semicolons.');
  if (type === 'rectangle') {
    if (snapshot.walls.length || snapshot.elements.length) throw new Error('This project already contains a room. Say “Create a new project” before creating another room.');
    if (!p.width || !p.depth) missing('What are the room width and length? For example, “14 by 12 feet”.', 'room');
    const display = unitFor(p.unit) ?? unitFor(p.width) ?? unit;
    const width = requirePositive(p.width, display, 'room width'), depth = requirePositive(p.depth, display, 'room length');
    const height = p.height ? requirePositive(p.height, display, 'room height') : snapshot.room.defaultHeightMm;
    const origin = snapshot.room.vertices[0];
    return change([
      action('unit', { unit: display }),
      action('properties', { name: p.name, height: mm(height) }),
      action('draw', { kind: 'rectangle', start: origin, end: { x: origin.x + width, y: origin.y - depth }, width: mm(width), depth: mm(depth) }),
    ], 'Created a ' + formatLength(width, display) + ' by ' + formatLength(depth, display) + ' room, ' +
      formatLength(height, display) + ' high.');
  }
  if (type === 'wall-add') {
    if (p.conflict) missing('I found more than one length or direction. Say one exact length and one direction.', 'wall');
    if (!p.length || p.angle === undefined) missing('What is the exact wall length and direction? For example, “14 feet right”.', 'wall');
    const length = requirePositive(p.length, unit, 'wall length');
    if (!Number.isFinite(p.angle) || p.angle < 0 || p.angle > 360) throw new Error('Use an angle from 0 to 360 degrees.');
    if (snapshot.validation.closed) throw new Error('The room is closed. Edit or undo a wall to reopen it.');
    return change([action('add', { length: mm(length), angle: p.angle })], 'Added a ' + formatLength(length, unit) +
      ' wall ' + (directionName[p.angle] ?? 'at ' + p.angle + '°') + '.', type, { lastWall: true });
  }
  if (type === 'close') {
    if (!snapshot.suggestion) throw new Error('Add at least two walls with distinct endpoints before closing the room.');
    return change([action('close')], 'Closed the room with a ' + snapshot.suggestion.length + ' wall at ' +
      snapshot.suggestion.angle + '°.', type, { lastWall: true });
  }
  if (type === 'room-height') {
    const height = requirePositive(p.height, unit, 'room height');
    return change([action('properties', { height: mm(height) })], 'Set the room height to ' + formatLength(height, unit) + '.');
  }
  if (type === 'wall-edit' || type === 'wall-delete' || type === 'coverage-wall') {
    const item = wall(target);
    const select = { wall: item.id };
    if (type === 'wall-delete') {
      const attached = snapshot.room.architecturalElements.filter(el => el.wallId === item.id ||
        el.vertexId && [snapshot.room.walls.find(entry => entry.id === item.id)?.startVertexId,
          snapshot.room.walls.find(entry => entry.id === item.id)?.endVertexId].includes(el.vertexId));
      if (attached.length && !p.attachments) missing('Wall ' + item.label + ' has attached elements. Say “detach elements” or “delete elements”.', 'attachments');
      return change([action('remove', { id: item.id, elements: p.attachments })], 'Deleted wall ' + item.label + '.');
    }
    if (type === 'coverage-wall') {
      const surface = snapshot.netSurfaces.walls.find(entry => entry.id === item.id)?.surface;
      if (!surface?.eligible || surface.state !== 'exposed') throw new Error('That wall surface is unavailable for wallpaper.');
      const steps = item.included === p.include ? [] : [action('edit', { id: item.id, included: p.include })];
      return change(steps, (p.include ? 'Included' : 'Excluded') + ' wall ' + item.label + ' for wallpaper.', type, { select });
    }
    const fields = { id: item.id };
    if (p.name) fields.name = p.name;
    if (p.field === 'angle') {
      if (p.angle === undefined) throw new Error('Enter the wall angle in degrees.');
      fields.angle = p.angle;
    }
    for (const field of ['height', 'length']) if (p[field] !== undefined) {
      fields[field] = mm(requirePositive(p[field], unit, 'wall ' + field));
    }
    return change([action('edit', fields)], 'Updated wall ' + item.label + (p.name ? ' to “' + p.name + '”.' : '.'), type, { select });
  }
  if (type === 'coverage-walls') {
    if (!snapshot.walls.length) throw new Error('Add a wall before selecting wallpaper coverage.');
    const eligible = snapshot.netSurfaces.walls.filter(item => item.surface.eligible && item.surface.state === 'exposed');
    if (!eligible.length) throw new Error('There are no eligible original wall surfaces.');
    return change(eligible.filter(item => item.included !== p.include).map(item => action('edit', { id: item.id, included: p.include })),
      (p.include ? 'Included ' : 'Excluded ') + eligible.length + ' eligible original walls.');
  }
  if (type === 'element-add') {
    if (target === 'pillar') missing('Which type of pillar: corner, wall-attached, or standalone?', 'pillar');
    const spec = TYPES[target];
    const required = ['width', ...(spec.depth ? ['depth'] : []), ...(spec.height || target === 'projection' ? ['height'] : []),
      ...(target === 'window' || target === 'niche' ? ['base'] : [])];
    const absent = required.filter(field => p[field] === undefined);
    if (absent.length) missing('What are the ' + absent.map(field => field === 'base' ? target === 'window' ? 'sill height' : 'height above the floor' : field).join(', ') + '?', 'element');
    const values = Object.fromEntries([...required, 'height', 'base'].filter(field => p[field] !== undefined)
      .map(field => [field, mm(requirePositive(p[field], unit, field, field === 'base'))]));
    if (target === 'door') values.base ??= '0 mm';
    const anchor = {};
    if (spec.anchor === 'wall' || spec.anchor === 'corner') {
      if (!p.wall && !p.wallId && !selection.wall) missing('Which wall should the ' + spec.label.toLowerCase() + ' use?', 'wall-target');
      let parent;
      try { parent = foundWall(p.wallId ?? (!p.wall ? selection.wall : null), p.wall); }
      catch (error) {
        if (!(error instanceof Clarification)) throw error;
        missing(error.message, 'wall-target');
      }
      if (!parent) missing('Which wall should this element use?', 'wall-target');
      p.wallId = parent.id;
      if (spec.anchor === 'corner') {
        if (!p.corner) missing('Use the starting corner or the ending corner of wall ' + parent.label + '?', 'element');
        anchor.vertexId = snapshot.room.walls.find(item => item.id === parent.id)[p.corner === 'start' ? 'startVertexId' : 'endVertexId'];
      } else {
        anchor.wallId = parent.id;
        if (!p.position) missing('Where on wall ' + parent.label + '? Say “centered” or give a distance from its starting or opposite end.', 'element');
        Object.assign(values, positionValues(p.position, snapshot, parent.id, values.width, unit));
      }
    } else {
      if (p.x === undefined || p.y === undefined) missing('Enter both centre coordinates relative to the room start, for example “x 6 feet y -4 feet”.', 'element');
      values.x = p.x;
      values.y = p.y;
    }
    if (target.includes('beam')) {
      if (p.ceiling) values.ceilingGap = '0 mm';
      else if (p.base !== undefined) values.ceilingGap = '';
      else missing('Should the beam be at ceiling level, or what is its height above the floor?', 'element');
    }
    return change([action('save-element', { type: target, target: anchor, values })], spec.label + ' added' +
      (anchor.wallId ? ' to wall ' + snapshot.walls.find(item => item.id === anchor.wallId).label : '') + '.',
    'placement:' + target, { lastElement: true });
  }
  if (type === 'element-delete' || type === 'element-edit' || type === 'element-move') {
    const item = namedElement();
    const record = snapshot.room.architecturalElements.find(entry => entry.id === item.id);
    if (type === 'element-delete') return change([action('delete-element', { id: item.id })], 'Removed ' + item.name + '.');
    const values = {};
    if (p.position) {
      if (!record.wallId) throw new Error('Choose a wall-attached element to set its position on the wall.');
      Object.assign(values, positionValues(p.position, snapshot, record.wallId, mm(record.widthMm), unit));
    }
    if (p.field) {
      if (!p.value) missing('By how much, or to what exact ' + p.field + '?', 'element-value');
      const size = requirePositive(p.value, unit, p.field, p.field === 'base' && !p.relative);
      const old = p.field === 'height' ? item.topMm - item.bottomMm : record[p.field + 'Mm'];
      if (p.relative && !Number.isFinite(old)) throw new Error('Enter the final dimension instead of a relative change.');
      values[p.field] = mm(p.relative ? old + (p.decrease ? -size : size) : size);
    }
    if (type === 'element-move') {
      const distance = requirePositive(p.distance, unit, 'move distance');
      if (record.wallId) {
        const host = snapshot.walls.find(item => item.id === record.wallId);
        let sign = p.towards === 'end' ? 1 : -1;
        if (!['start', 'end'].includes(p.towards)) {
          const requested = Object.keys(directionName).find(angle => directionName[angle] === p.towards);
          const delta = (host.angle - Number(requested) + 360) % 360;
          if (delta !== 0 && delta !== 180) throw new Error('That direction is across the wall. Say “towards the start” or “towards the end”.');
          sign = delta === 0 ? 1 : -1;
        }
        values.offset = mm(record.offsetMm + sign * distance);
      } else if (Number.isFinite(record.xMm) && Number.isFinite(record.yMm) && !['start', 'end'].includes(p.towards)) {
        if (['right', 'left'].includes(p.towards)) values.x = mm(record.xMm + (p.towards === 'right' ? distance : -distance));
        else values.y = mm(record.yMm + (p.towards === 'up' ? distance : -distance));
      } else throw new Error('Choose a movable element or use the corner placement tools.');
    }
    return change([action('save-element', { id: item.id, values })], 'Updated ' + item.name + '.', type, { select: { element: item.id } });
  }
  if (type === 'coverage-faces') {
    const items = p.all ? snapshot.netSurfaces.elements.filter(item =>
      key(target).startsWith('pillar') ? item.type.endsWith('pillar') : item.type.endsWith('beam')) :
      snapshot.netSurfaces.elements.filter(item => item.id === element(target).id);
    const faceName = p.face === 'underside' ? 'bottom' : p.face?.replaceAll(' ', '-');
    const candidates = items.map(item => ({ item, faces: item.faces.filter(face => face.eligible && face.state === 'exposed' &&
      (p.all || face.face === faceName || face.id.endsWith(':' + faceName))) })).filter(entry => entry.faces.length);
    if (!candidates.length) throw new Error('That surface is unavailable for wallpaper. Choose an eligible exposed face.');
    return change(candidates.map(({ item, faces }) => action('save-element', { id: item.id,
      values: { coverage: Object.fromEntries(faces.map(face => [face.id.split(':').at(-1), p.include])) } })),
    (p.include ? 'Included ' : 'Excluded ') + candidates.reduce((sum, entry) => sum + entry.faces.length, 0) + ' exposed surfaces.');
  }
  if (type === 'history') {
    if (!(target === 'undo' ? snapshot.canUndo : snapshot.canRedo)) return reply('There is nothing to ' + target + '.');
    if (p.placement && !manager.planner.lastChange()?.startsWith('placement:')) throw new Error('The last change was not that placement. Undo the intervening changes first.');
    if (p.placement && !manager.planner.lastChange().endsWith(p.placement)) throw new Error('The last placement was a different element. Undo it first.');
    return { dispatch: action(target), message: target === 'undo' ? 'Undid the last room change.' : 'Redid the last room change.' };
  }
  if (type === 'price') {
    if (p.rate === undefined) missing('What is the wallpaper price in rupees per square foot?', 'rate');
    if (!Number.isFinite(Number(p.rate)) || Number(p.rate) < 0) throw new Error('Enter a non-negative wallpaper price per square foot.');
    return { price: p.rate, message: 'Set wallpaper price to ' + currency.format(Number(p.rate)) + ' per sq ft.' };
  }
  if (type === 'query') {
    const net = snapshot.netSurfaces, provisional = net.status === 'complete' ? '' :
      net.status === 'unresolved' ? ' Partial result; some surfaces are unresolved.' : ' Provisional result.';
    if (target === 'perimeter') return reply((snapshot.validation.validClosed ? 'Perimeter: ' : 'Wall lengths drawn so far: ') + snapshot.totals.perimeter + '.');
    if (target === 'floor') return reply(snapshot.totals.floor ? 'Floor area: ' + snapshot.totals.floor + '.' : 'Floor area requires a valid closed room.');
    if (target === 'gross') return reply('Gross wall area: ' + snapshot.totals.gross + '.' + provisional);
    if (target === 'height') {
      const item = wall(p.wall);
      return { ...reply('Wall ' + item.label + ' height: ' + item.height + '.'), remember: { wall: item.id } };
    }
    if (target === 'net') return reply('Selected wallpaper coverage: ' + area(net.finalSelectedMm2 ?? net.selectedMm2, snapshot) + '.' + provisional);
    if (target === 'deductions') return reply('Door deductions: ' + area(net.categoriesMm2.door, snapshot) +
      '. Window deductions: ' + area(net.categoriesMm2.window, snapshot) + '.' + provisional);
    if (target === 'exposed') {
      const item = element(p.element), report = net.elements.find(entry => entry.id === item.id);
      return reply(item.name + ' exposed area: ' + area(report?.exposedMm2, snapshot) + '.' + provisional);
    }
    if (target === 'cost') {
      const estimate = estimateWallpaperCost(net, snapshot.project.price, snapshot.surfaceUnits.ft);
      if (estimate.status === 'estimated') return reply('Net wallpaper coverage: ' + area(net.finalSelectedMm2, snapshot) +
        '. Estimated wallpaper material cost: ' + currency.format(estimate.total) + '.');
      return reply(estimate.status === 'empty-price' ? 'Set the wallpaper price per square foot first.' :
        'A complete coverage calculation and a valid rate are needed for a wallpaper cost estimate.');
    }
  }
  if (type === 'navigate') {
    if (['wall', 'elevation'].includes(target)) {
      const item = wall(p.wall);
      return { ...effect(target, 'Wall ' + item.label + ' ' + (target === 'elevation' ? 'elevation.' : 'selected.'), { id: item.id }), select: { wall: item.id } };
    }
    if (target === 'element') {
      const item = element(p.element);
      return { ...effect(target, 'Selected ' + item.name + '.', { id: item.id }), select: { element: item.id } };
    }
    return effect(target, { planner: 'Room Planner opened.', drawing: 'Showing the floor plan.', manual: 'Showing manual measurements.',
      'zoom-in': 'Zoomed in.', 'zoom-out': 'Zoomed out.', fit: 'Fit the room to view.', dimensions: 'Showing dimensions.',
      breakdown: 'Showing the wallpaper measurement breakdown.' }[target]);
  }
  if (type === 'reference') {
    if (!snapshot.reference) throw new Error('This project has no reference image.');
    return { ...effect(p.visible ? 'drawing' : 'planner', p.visible ? 'Reference image shown.' : 'Reference image hidden.'),
      dispatch: action('reference-appearance', { id: snapshot.reference.id, visible: p.visible }) };
  }
  if (type === 'project') return effect('project', target === 'recent' ? 'Showing recent projects.' : 'Continue in Room Planner.',
    { operation: target, name: p.name });
  if (type === 'export') {
    const item = p.wall ? wall(p.wall) : null;
    return effect('export', 'Choose export options in Room Planner.', { format: target, wall: item?.id, all: p.all === true });
  }
  throw new Error('That command is not supported.');
}

function positionValues(position, snapshot, wallId, width, unit) {
  if (position.center) {
    const length = snapshot.room.walls.find(item => item.id === wallId).lengthMm;
    return { offset: mm((length - parseLengthMm(width, unit)) / 2) };
  }
  return { offset: position.offset, fromEnd: position.fromEnd };
}

function continuation(input, pending) {
  const text = normalized(input);
  const command = structuredClone(pending.command);
  const p = command.parameters;
  const isLength = value => new RegExp('^' + dimension + '$', 'i').test(value);
  switch (pending.field) {
    case 'room': {
      const fields = measurements(text);
      if (!['width', 'depth', 'height'].some(key => fields[key] !== undefined)) return null;
      Object.assign(p, fields);
      break;
    }
    case 'wall': {
      const fields = wallParameters(text);
      if (!fields.conflict && fields.angle === undefined && !fields.length) return null;
      Object.assign(p, Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)));
      break;
    }
    case 'element': {
      const fields = elementParameters(text);
      if (!Object.keys(fields).length) return null;
      Object.assign(p, fields);
      break;
    }
    case 'pillar':
      if (!/^(?:corner|wall[- ]attached|standalone)(?: pillar)?$/.test(text)) return null;
      command.target = text.startsWith('wall') ? 'wall-pillar' : text.startsWith('corner') ? 'corner-pillar' : 'standalone-pillar';
      break;
    case 'wall-target':
      if (/^(?:what|how|convert|calculate)\b|^[+-]?\d|\b(?:plus|minus|divided)\b/.test(text)) return null;
      p.wall = text.replace(/^on (?:the )?/, '').replace(/^wall /, '');
      delete p.wallId;
      break;
    case 'target': {
      if (/^(?:what|how|convert|calculate)\b|\b(?:plus|minus|divided)\b/.test(text)) return null;
      const target = pending.state === 'wall' ? text.replace(/^(?:the )?wall /, '') : text;
      if (command.type === 'navigate' || command.type === 'query' || command.type === 'export') p[pending.state] = target;
      else command.target = target;
      break;
    }
    case 'attachments':
      if (!/^(?:detach|delete) (?:the )?elements$/.test(text)) return null;
      p.attachments = text.startsWith('detach') ? 'detach' : 'delete';
      break;
    case 'element-value': {
      const value = text.replace(/^(?:by|to) /, '');
      if (!isLength(value)) return null;
      p.value = value;
      p.relative = text.startsWith('by ') || p.adjustment && !text.startsWith('to ');
      break;
    }
    case 'rate': {
      const rate = parseCommands('wallpaper costs ' + text)?.[0];
      if (rate?.type !== 'price') return null;
      p.rate = rate.parameters.rate;
      break;
    }
    default: return null;
  }
  return command;
}

function createRoomAssistant(manager) {
  let pending, tracked = {}, previousPlanner, revision = -1;

  function active(snapshot) {
    if (previousPlanner !== manager.planner || revision !== snapshot.revision) {
      pending = null;
      if (previousPlanner !== manager.planner) tracked = {};
      revision = snapshot.revision;
      previousPlanner = manager.planner;
    }
  }

  function recognizes(input, allowFollowUp = true) {
    if (parseCommands(input)) return true;
    if (!allowFollowUp || !pending) return false;
    active(manager.snapshot());
    return !!pending && !!continuation(input, pending);
  }

  async function execute(input, selection = {}, allowFollowUp = true) {
    if (typeof input !== 'string' || input.length > 1200) return { status: 'unrecognized', message: 'Enter a Room Planner command of up to 1,200 characters.' };
    const before = manager.snapshot();
    active(before);
    const parsed = parseCommands(input);
    const follow = !parsed && pending && allowFollowUp ? continuation(input, pending) : null;
    const commands = parsed ?? (follow ? [follow] : null);
    if (!commands) {
      pending = null;
      tracked = {};
      return { status: 'unrecognized', message: 'Try “Add a 14-foot wall to the right” or “What is the room perimeter?”' };
    }
    if (parsed) pending = null;
    let command = commands[0];
    try {
      let result;
      if (commands.length > 1) {
        // Feed the staged planner the same validated operations, then commit as one history entry.
        const { createPlannerSession } = require('./roomPlanner');
        const staged = createPlannerSession({ room: before.room });
        const steps = [];
        for (command of commands) {
          const intent = roomMessage(command, staged.snapshot(), selection, tracked, manager);
          for (const step of intent.steps) {
            staged.dispatch(step.action, step.payload);
            steps.push(step);
          }
        }
        result = { steps, label: 'walls', message: 'Completed ' + commands.length + ' wall commands.', lastWall: true };
      } else result = roomMessage(command, before, selection, tracked, manager);
      let snapshot;
      if (result.steps?.length) {
        const onlyCoverage = command.type.startsWith('coverage-');
        snapshot = manager.applyCommandSteps(result.steps, result.label, after => {
          if (!onlyCoverage && command.type !== 'element-delete') confirmGeometry(before, after);
        });
      } else if (result.dispatch) snapshot = manager.dispatch(result.dispatch.action, result.dispatch.payload);
      else if (result.price !== undefined) snapshot = manager.applyAssistantPrice(result.price);
      if (snapshot) revision = snapshot.revision;
      if (result.lastWall) tracked.wall = snapshot.walls.at(-1)?.id;
      if (result.lastElement) tracked.element = snapshot.elements.at(-1)?.id;
      if (result.select || result.remember) tracked = { ...tracked, ...result.select, ...result.remember };
      pending = null;
      return { status: 'ok', message: result.message, snapshot, effect: result.effect, select: result.select };
    } catch (error) {
      if (error instanceof Clarification && commands.length === 1) {
        pending = { command, field: error.field, state: error.state };
        return { status: 'clarify', message: error.message };
      }
      pending = null;
      return { status: 'error', message: error.errors?.map(issue => issue.message).join(' ') || error.message };
    }
  }
  return { execute, recognizes, clearContext() { pending = null; tracked = {}; } };
}

module.exports = { createRoomAssistant };
