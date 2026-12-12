'use strict';

const { cleanVoice } = require('./voiceText');
const { convertNumberWords } = require('./numberWords');

const units = String.raw`(?:millimet(?:er|re)s?|centimet(?:er|re)s?|met(?:er|re)s?|inch(?:es)?|feet|foot|mm|cm|ft|in|m)\b`;
const number = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)`;
const dimension = String.raw`(?:${number}\s*(?:feet|foot|ft)\b\s*${number}\s*(?:inches|inch|in)\b|${number}\s*'\s*(?:${number}\s*")?|${number}\s*(?:${units}|")?)`;
const scan = (source, flags = 'i') => new RegExp(source, flags);
const dirs = { right: 0, up: 90, left: 180, down: 270 };
const cmd = (type, target = null, parameters = {}) => ({ type, target, parameters });
const wrapper = '(?:the |my |this )?';
const elementType = '(?:corner pillar|wall[- ]attached pillar|standalone pillar|free standing pillar|ceiling[- ]spanning beam|wall[- ]attached beam|wall projection|projection|niche|recess|pillar|door|window|beam)';
const isElementTarget = value => scan('^(?:' + elementType + '|element|it|its|selected element)\\b').test(value);
const ending = '[.!?]+$';
const voiceLetters = { 'a.': 'a', 'b.': 'b', 'c.': 'c', 'd.': 'd', 'e.': 'e', 'f.': 'f', 'g.': 'g', 'p.': 'p', 'n.': 'n' };

function normalized(input) {
  const text = String(input ?? '').trim().replace(/[’′]/g, "'").replace(/[″“”]/g, '"')
    .replace(/\bwall\s+([a-z])\.(?=\s|$)/gi, 'wall $1')
    .replace(/\bwall\s+(ay|bee|see|sea|dee)\b/gi, (_, sound) => 'wall ' +
      ({ ay: 'a', bee: 'b', see: 'c', sea: 'c', dee: 'd' })[sound.toLowerCase()])
    .replace(new RegExp('(\\d)\\s*-\\s*(' + units + ')', 'gi'), '$1 $2')
    .replace(new RegExp('(' + units + ')-(?=wide|high|long|deep|tall)', 'gi'), '$1 ')
    .replace(/,/g, ' ').replace(/[×]/g, ' x ');
  const cleaned = cleanVoice(text).split(' ').map(word => voiceLetters[word] ?? word).join(' ');
  return convertNumberWords(cleaned.replace(new RegExp(ending), '').split(' ')).join(' ').trim();
}

function measurements(text) {
  const found = {};
  const take = (key, pattern) => {
    const value = text.match(scan(pattern));
    if (value) found[key] = value[1].trim();
  };
  const pair = text.match(scan('(?<![\\w.+-])(' + dimension + ')\\s*(?:by|x)\\s*(' + dimension + ')'));
  if (pair) {
    found.width = pair[1].trim();
    found.depth = pair[2].trim();
    const suffix = found.depth.match(scan('(' + units + '|[\'"])$'));
    if (suffix && scan('^' + number + '$').test(found.width)) found.width += ' ' + suffix[1];
  }
  take('width', '(' + dimension + ')\\s+(?:wide|width)\\b');
  take('width', '\\bwidth\\s*(?:of|is|to|=)?\\s*(' + dimension + ')');
  take('depth', '(' + dimension + ')\\s+(?:deep|long)\\b');
  take('depth', '\\b(?:length|depth)\\s*(?:of|is|to|=)?\\s*(' + dimension + ')');
  take('height', '(' + dimension + ')\\s+(?:high|tall)\\b');
  take('height', '(?<!sill )\\bheight\\s*(?:of|is|to|=)?\\s*(' + dimension + ')');
  take('base', '\\b(?:sill(?: height)?|base(?: height)?)\\s*(?:of|is|to|=)?\\s*(' + dimension + ')');
  take('base', '(' + dimension + ')\\s+above (?:the )?floor\\b');
  take('x', '\\bx\\s*(?:=|at|is)?\\s*(' + dimension + ')');
  take('y', '\\by\\s*(?:=|at|is)?\\s*(' + dimension + ')');
  const offset = text.match(scan('(' + dimension + ')\\s+from\\s+(?:the\\s+)?(?:(starting|start|opposite|end)(?:\\s+(?:corner|end|of (?:the |its )?wall))?)'));
  if (offset) found.position = { offset: offset[1], fromEnd: ['opposite', 'end'].includes(offset[2]) };
  if (/\b(center(?:ed)?|centre[d]?)\b/.test(text)) found.position = { center: true };
  if (/\b(?:at )?floor level\b/.test(text)) found.base = '0 mm';
  if (/\b(?:at )?ceiling level\b/.test(text)) found.ceiling = true;
  return found;
}

function wallFrom(text) {
  return text.match(/\bwall\s+(.+?)(?=\s+(?:that|with|where|at|from|starting|ending|centered|centred|on|named|which|and)\b|\s+\d|$)/)?.[1]?.trim();
}

function elementParameters(text) {
  const fields = measurements(text);
  const wall = wallFrom(text);
  if (wall) fields.wall = wall;
  if (/\b(start|starting) (?:corner|vertex|of wall)\b/.test(text)) fields.corner = 'start';
  if (/\b(end|ending|opposite) (?:corner|vertex|of wall)\b/.test(text)) fields.corner = 'end';
  return fields;
}

function direction(text) {
  const found = [...new Set([...text.matchAll(/\b(right|left|up|down)(?:wards?)?\b/g)].map(match => match[1]))];
  const angles = [...text.matchAll(scan('(' + number + ')\\s*(?:degrees?\\b|°)', 'gi'))].map(match => Number(match[1]));
  if (new Set([...angles, ...found.map(item => dirs[item])]).size > 1) return { conflict: true };
  return { angle: angles[0] ?? dirs[found[0]] };
}

function wallParameters(text) {
  const bearing = direction(text);
  const direct = text.match(scan('\\b(?:length(?: of)?|by)\\s+(' + dimension + ')'));
  const rest = text.replace(scan(number + '\\s*(?:degrees?\\b|°)', 'gi'), '');
  const lengths = [...rest.matchAll(scan('(?<![\\w.+-])(' + dimension + ')(?![\\d.])', 'gi'))].map(match => match[1].trim());
  if (lengths.length > 1) bearing.conflict = true;
  return { ...bearing, length: direct?.[1]?.trim() ?? lengths[0] };
}

function titleAfter(input, words) {
  const value = String(input).match(scan(words + '\\s+(.+?)[.!?]?$'))?.[1]?.trim();
  return value?.replace(/^["']|["']$/g, '');
}

function parseRoomCommand(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > 1200) return null;
  const text = normalized(input).replace(/^(?:please |can you |could you )/, '');
  let match;
  if (/^(?:open|show|launch) (?:the )?room planner$/.test(text)) return cmd('navigate', 'planner');
  if (/^(?:create|start|make) (?:a )?new (?:room )?project$/.test(text)) return cmd('project', 'new');
  if (/^save(?: (?:this|the|my) project| project)$/.test(text)) return cmd('project', 'save');
  if (/^save (?:this project )?as(?: |$)/.test(text)) return cmd('project', 'save-as', { name: titleAfter(input, 'as') });
  if (/^open (?:a |an |the )?(?:room )?project$/.test(text)) return cmd('project', 'open');
  if (/^(?:show|list|open) (?:my )?recent projects$/.test(text)) return cmd('project', 'recent');
  if (/^export (?:the )?(?:(?:wallpaper )?estimate|report|room report|project)(?: as (?:a )?p\.? ?d\.? ?f\.?)?$/.test(text)) return cmd('export', 'pdf');
  if (/^export (?:the )?floor plan(?: as (?:a )?p\.? ?n\.? ?g\.?)?$/.test(text)) return cmd('export', 'plan');
  if ((match = text.match(/^export (?:the )?(?:wall )?(.+?)(?:'s)? elevation(?: as png)?$/))) return cmd('export', 'elevations', { wall: match[1] });
  if (/^export (?:all )?(?:wall )?elevations$/.test(text)) return cmd('export', 'elevations', { all: true });

  if (/^(?:create|make|draw|start) (?:me )?(?:a |an |the )?(?:(?:rectangular )?room\b|.*\brectangular room\b)/.test(text)) {
    const fields = measurements(text);
    const unit = text.match(scan('\\b(?:using|in)\\s+(' + units + ')\\s*(?:units)?$'))?.[1];
    return cmd('rectangle', null, { ...fields, unit, name: titleAfter(input, '\\b(?:named|called)') });
  }
  if (/^close (?:the |this |my )?room(?: outline)?$/.test(text)) return cmd('close');
  if (/^(?:draw|add) (?:a |the |another )?.*\bwall\b/.test(text) &&
      !scan('^(?:draw|add) .*(?:\\b'+ elementType + '\\b)').test(text) ||
      /^(?:go|continue) (?:to (?:the )?)?(?:left|right|up|down)(?:wards?)?(?:\s|$)/.test(text)) {
    return cmd('wall-add', null, wallParameters(text));
  }
  if (/^(?:draw|add) .*(?:;|\bthen\b)/.test(text)) return null;
  if ((match = text.match(/^(?:set|change) (?:the )?(?:default )?room height (?:to|at) (.+)$/))) return cmd('room-height', null, { height: match[1] });
  if ((match = text.match(/^(?:rename) (?:the )?wall (.+?) to .+$/))) return cmd('wall-edit', match[1], { name: titleAfter(input, '\\bto') });
  if ((match = text.match(/^(?:delete|remove) (?:the )?wall (.+)$/))) return cmd('wall-delete', match[1]);
  if ((match = text.match(/^(?:change|set|make) (?:(?:the )?wall (.+?)|(?:that|selected) wall)(?:(?:'s|\s+)( angle| length| height|angle|length|height))? to (.+)$/))) {
    const field = match[2]?.trim() ?? 'length';
    const value = field === 'angle' ? match[3].match(scan('^(' + number + ')\\s*(?:degrees?|°)?$'))?.[1] : match[3];
    return cmd('wall-edit', match[1] ?? (text.includes('that wall') ? 'that' : 'selected'), { [field]: value, field });
  }

  if (/^undo(?: the last(?: room planner)? (?:change|action)| last change)?$/.test(text)) return cmd('history', 'undo');
  if ((match = text.match(/^undo (?:the )?(door|window|pillar|beam|niche|projection) placement$/))) return cmd('history', 'undo', { placement: match[1] });
  if (/^redo(?: the last(?: room planner)? (?:change|action))?$/.test(text)) return cmd('history', 'redo');

  if ((match = text.match(scan('^(?:add|place|insert) (?:a |an |the )?.*?\\b(' + elementType + ')\\b')))) {
    const kind = match[1].replaceAll(' ', '-').replace(/^(free-standing-pillar)$/, 'standalone-pillar')
      .replace(/^wall-attached-pillar$/, 'wall-pillar').replace(/^wall-attached-beam$/, 'beam')
      .replace(/^ceiling-spanning-beam$/, 'spanning-beam').replace(/^wall-projection$/, 'projection').replace(/^recess$/, 'niche');
    return cmd('element-add', kind, elementParameters(text));
  }
  if ((match = text.match(/^(?:remove|delete) (?:the )?(.+)$/)) &&
      isElementTarget(match[1])) return cmd('element-delete', match[1]);
  if ((match = text.match(/^(?:center|centre) (?:the )?(.+?)(?: on (?:the )?wall\\s+(.+))?$/))) return match[2] || isElementTarget(match[1]) ? cmd('element-edit', match[1], { position: { center: true }, wall: match[2] }) : null;
  if (/^make it (?:centered|centred)$/.test(text)) return cmd('element-edit', 'it', { position: { center: true } });
  if ((match = text.match(/^(?:change|set|increase|decrease) (?:the )?(.+?)(?:'s| its)? (height|width|depth|sill(?: height)?)(?: (to|by) (.+))?$/)) &&
      isElementTarget(match[1])) {
    return cmd('element-edit', match[1] === 'its' ? 'it' : match[1], {
      field: /^sill/.test(match[2]) ? 'base' : match[2], value: match[4], relative: match[3] === 'by',
      adjustment: /^(?:increase|decrease) /.test(text), decrease: text.startsWith('decrease'),
    });
  }
  if ((match = text.match(scan('^move (?:the )?(.+?) (' + dimension + ') (?:towards? |to )?(?:the )?(start|end|right|left|up|down)(?: of (?:its|the) wall)?$')))) {
    if (isElementTarget(match[1])) return cmd('element-move', match[1], { distance: match[2], towards: match[3] });
  }
  if ((match = text.match(/^(?:move|position) (?:the )?(.+?) (?:to |at )?(?=\d|the center|the centre)(.+)$/))) {
    const fields = elementParameters(match[2]);
    if (fields.position && isElementTarget(match[1])) return cmd('element-edit', match[1], fields);
  }

  if ((match = text.match(/^(include|exclude) (?:all )?(?:eligible )?(?:(?:original )?walls?(?: surfaces)?)(?: (?:for|in) (?:wallpaper|wallpaper coverage))?$/))) return cmd('coverage-walls', null, { include: match[1] === 'include' });
  if ((match = text.match(/^(include|exclude) (?:the )?wall (.+?)$/))) return cmd('coverage-wall', match[2], { include: match[1] === 'include' });
  if ((match = text.match(/^(include|exclude) (?:all )?(?:eligible )?(?:exposed )?(pillars?|beams?) faces$/))) return cmd('coverage-faces', match[2], { include: match[1] === 'include', all: true });
  if ((match = text.match(/^(include|exclude) (?:the )?(front|back|left|right|top|bottom|underside|[a-z-]+ reveal)(?: face)? of (?:the )?(.+)$/))) return cmd('coverage-faces', match[3], { include: match[1] === 'include', face: match[2] });
  if ((match = text.match(/^(include|exclude) (?:the )?(.+?) (underside|front|back|top|bottom)$/))) return cmd('coverage-faces', match[2], { include: match[1] === 'include', face: match[3] });

  if ((match = text.match(/^(?:wallpaper costs?|set (?:the )?wallpaper (?:price|rate)(?: to)?)\s*(?:₹|rs\.?\s*)?([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?:\s+(?:rupees?|inr))?(?:\s*(?:per|\/)\s*(?:square (?:feet|foot)|sq\.?\s*ft))?$/))) return cmd('price', null, { rate: match[1] });
  if (/^set (?:the )?wallpaper (?:price|rate)(?: to)?$/.test(text)) return cmd('price');
  if (/^(?:(?:calculate|show|what is|what will be|how much is) (?:the )?(?:estimated )?wallpaper (?:material )?cost|what will (?:the )?wallpaper cost)(?: for (?:the )?(?:selected )?(?:walls|surfaces))?$/.test(text)) return cmd('query', 'cost');
  if (/^(?:show|calculate) (?:the )?net wallpaper (?:coverage|area) and (?:the )?(?:total )?cost$/.test(text)) return cmd('query', 'cost');
  if ((match = text.match(/^(?:(?:what is|give me|calculate|show) (?:the )?)?(?:room )?(perimeter|floor area|gross wall area|net wallpaper (?:area|coverage))$/))) return cmd('query', { perimeter: 'perimeter', 'floor area': 'floor', 'gross wall area': 'gross' }[match[1]] ?? 'net');
  if ((match = text.match(/^how tall is (?:the )?wall (.+)$/))) return cmd('query', 'height', { wall: match[1] });
  if (/^(?:how much wall area is deducted by (?:the )?doors and windows|show (?:door and window|opening) deductions)$/.test(text)) return cmd('query', 'deductions');
  if ((match = text.match(/^(?:what is|show) (?:the )?exposed area of (?:the )?(.+)$/))) return cmd('query', 'exposed', { element: match[1] });
  if (/^show (?:the )?(?:measurement breakdown|(?:selected )?wallpaper (?:surfaces|coverage))$/.test(text)) return cmd('navigate', 'breakdown');

  if ((match = text.match(/^(?:show|open|view) (?:the )?(?:wall )?(.+?)(?:'s)? elevation$/))) return cmd('navigate', 'elevation', { wall: match[1] });
  if ((match = text.match(/^select (?:the )?wall (.+)$/))) return cmd('navigate', 'wall', { wall: match[1] });
  if ((match = text.match(scan('^select (?:the )?(' + elementType + '\\b.*)$')))) return cmd('navigate', 'element', { element: match[1] });
  if (/^(?:show|switch to|open) (?:the )?(?:floor plan|drawing workspace)$/.test(text)) return cmd('navigate', 'drawing');
  if (/^(?:show|switch to|open) (?:the )?manual measurements$/.test(text)) return cmd('navigate', 'manual');
  if (/^zoom (in|out)$/.test(text)) return cmd('navigate', text.endsWith('in') ? 'zoom-in' : 'zoom-out');
  if (/^fit (?:the room |the plan )?to (?:the )?view$/.test(text)) return cmd('navigate', 'fit');
  if (/^show dimensions$/.test(text)) return cmd('navigate', 'dimensions');
  if ((match = text.match(/^(show|hide) (?:the )?reference image$/))) return cmd('reference', null, { visible: match[1] === 'show' });
  return null;
}

function parseCommands(input) {
  if (typeof input !== 'string' || input.length > 1200) return null;
  const parts = input.split(/\s*;\s*|\s*,?\s+\band then\b\s+|\s*,?\s+\bthen\b\s+/i);
  if (parts.length === 1) {
    const single = parseRoomCommand(input);
    return single ? [single] : null;
  }
  if (parts.length > 16) return null;
  const result = parts.map(parseRoomCommand);
  if (result.every(step => step && ['wall-add', 'close'].includes(step.type))) return result;
  return result.some(Boolean) ? [cmd('invalid-sequence')] : null;
}

module.exports = { parseCommands, normalized, measurements, elementParameters, wallParameters, dimension, number, units };
