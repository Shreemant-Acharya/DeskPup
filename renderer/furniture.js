'use strict';
/* global pup */
const furnitureUI = (() => {
  const unitLabels = { mm: 'mm', cm: 'cm', m: 'm', in: 'in', ft: 'ft', 'ft-in': 'ft + in' };
  const svgNS = 'http://www.w3.org/2000/svg';

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    if (tag === 'button') node.type = 'button';
    return node;
  }

  function unitOptions(select) {
    for (const [value, label] of Object.entries(unitLabels)) select.add(new Option(label, value));
    select.addEventListener('change', () => pup.furnitureUnit(select.value));
    pup.onFurnitureUnit(unit => { select.value = unit; });
    void pup.furnitureUnit().then(unit => { select.value = unit; });
  }

  function drawing(item, view = 'Plan') {
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 300 170');
    svg.setAttribute('class', 'furniture-drawing');
    svg.setAttribute('role', 'img');
    const title = document.createElementNS(svgNS, 'title');
    title.textContent = item.name + ' · ' + view;
    svg.append(title);
    function add(tag, attributes, text) {
      const node = document.createElementNS(svgNS, tag);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
      if (text) node.textContent = text;
      svg.append(node);
    }
    const plan = view === 'Plan';
    const side = view === 'Side elevation';
    const width = item.dimensions[0];
    const depth = item.dimensions.find(dim => dim.axis === 'depth') || width;
    const height = item.dimensions.find(dim => dim.axis === 'height');
    const horizontal = side ? depth : width;
    const vertical = plan ? depth : height;
    const ratio = horizontal.max / (vertical?.max || horizontal.max);
    const w = Math.min(154, 91 * ratio);
    const h = Math.min(91, 154 / ratio);
    const x = (244 - w) / 2, y = 26 + (91 - h) / 2;
    const line = (x1,y1,x2,y2,cls = 'outline') => add('line',{x1,y1,x2,y2,class:cls});
    const rect = (a,b,c,d,r = 0) => add('rect',{x:x+a*w,y:y+b*h,width:c*w,height:d*h,rx:r,class:'outline'});
    const ellipse = (a,b,c,d) => add('ellipse',{cx:x+a*w,cy:y+b*h,rx:c*w,ry:d*h,class:'outline'});
    const path = (points, cls = 'outline') => add('polyline',{
      points:points.map(([a,b]) => [x+a*w,y+b*h].join(',')).join(' '),class:cls,
    });
    const type = item.drawing;
    const draftingChair = type === 'diningChair' || type === 'officeChair';

    if (plan) {
      if (type === 'round') {
        ellipse(.5,.5,.5,.5);
        ellipse(.5,.5,.06,.06);
      } else if (type === 'sectional') {
        path([[0,0],[1,0],[1,1],[.68,1],[.68,.48],[0,.48],[0,0]]);
        path([[.06,.08],[.94,.08],[.94,.92],[.74,.92],[.74,.4],[.06,.4],[.06,.08]]);
        for (let i=1; i<item.seats-1; i++) path([[.68*i/(item.seats-1),.08],[.68*i/(item.seats-1),.4]]);
      } else if (type === 'toilet') {
        rect(.12,0,.76,.28,3);
        ellipse(.5,.62,.38,.37);
        ellipse(.5,.62,.24,.26);
      } else if (draftingChair) {
        rect(.09,.23,.82,.74,4);
        rect(.02,0,.96,.23,3);
        if (type === 'officeChair') {
          path([[0,.38],[0,.77],[.1,.77]]);
          path([[1,.38],[1,.77],[.9,.77]]);
        }
      } else {
        rect(0,0,1,1,['basin','tub','chair','ottoman','sofa'].includes(type) ? 5 : 0);
        if (type === 'sofa' || type === 'chair') {
          const seats = item.seats || 1;
          rect(.12,.23,.76,.68,3);
          path([[0,.23],[1,.23]]);
          for (let i=1; i<seats; i++) path([[.12+.76*i/seats,.23],[.12+.76*i/seats,.91]]);
        }
        if (type === 'mattress' || type === 'bunk') {
          const pillows = item.dimensions[0].max > 1200 ? 2 : 1;
          for (let i=0; i<pillows; i++) rect((i+.22)/pillows,.07,.56/pillows,.17,4);
          path([[0,.33],[1,.33]]);
          if (type === 'bunk') rect(.79,.48,.21,.45);
        }
        if (['basin','basinCabinet','tub'].includes(type)) {
          ellipse(.5,.55,.36,.33);
          ellipse(.5,.48,.035,.04);
        }
        if (type === 'shower') {
          ellipse(.75,.66,.035,.035);
          path([[0,.3],[.7,.3],[.95,0]]);
          path([[0,1],[1,0]], 'dimension');
        }
        if (type === 'sliding' || type === 'display') path([[0,.89],[1,.89]]);
        if (type === 'reception') path([[0,.28],[1,.28]]);
        if (type === 'desk') rect(.62,.14,.26,.17);
      }
    } else if (['table','round','desk','stool','counter'].includes(type)) {
      rect(0,0,1,.09);
      if (type === 'round') {
        rect(.47,.09,.06,.85);
        rect(.2,.94,.6,.06);
      } else {
        rect(.07,.09,.06,.91);
        rect(.87,.09,.06,.91);
        if (type === 'desk') rect(.7,.09,.23,.52);
        if (type === 'stool') path([[.13,.64],[.87,.64]]);
      }
    } else if (draftingChair) {
      rect(side ? .02 : .1,0,side ? .13 : .8,.53,4);
      rect(0,.5,1,.09,3);
      if (type === 'officeChair') {
        rect(.44,.59,.12,.27);
        path([[.09,.9],[.5,.84],[.91,.9]]);
        ellipse(.09,.95,.06,.05); ellipse(.91,.95,.06,.05);
      } else {
        rect(.05,.59,.07,.41);
        rect(.88,.59,.07,.41);
      }
    } else if (['chair','sofa','sectional','ottoman'].includes(type)) {
      if (type !== 'ottoman') rect(side ? 0 : .05,0,side ? .16 : .9,.69,3);
      rect(0,.54,1,.34,3);
      rect(.06,.88,.06,.12);
      rect(.88,.88,.06,.12);
      if (!side && item.seats) {
        for (let i=1; i<item.seats; i++) path([[i/item.seats,.54],[i/item.seats,.88]]);
      }
    } else if (type === 'bunk') {
      rect(.04,0,.06,1); rect(.9,0,.06,1); rect(.1,.29,.8,.09); rect(.1,.78,.8,.09);
      rect(.71,.12,.14,.88);
      for(let i=1;i<5;i++) path([[.71,.18*i],[.85,.18*i]]);
    } else if (type === 'toilet') {
      rect(0,0,side ? .28 : 1,.49,3);
      path([[0,.48],[1,.48],[.89,.69],[.65,.78],[.62,1],[.2,1],[.22,.78],[0,.48]]);
    } else if (type === 'tub' || type === 'basin') {
      path([[0,0],[1,0],[.9,.76],[.8,1],[.2,1],[.1,.76],[0,0]]);
    } else {
      rect(0,0,1,1);
      if (!side) {
        if (['shelves','drawers','display'].includes(type)) {
          for (let i=1;i<4;i++) path([[0,i/4],[1,i/4]]);
        }
        if (['cabinet','display','shower','sliding','basinCabinet'].includes(type)) path([[.5,0],[.5,1]]);
        if (['cabinet','drawers','sliding','basinCabinet','display'].includes(type)) path([[.42,.45],[.58,.45]]);
        if (type === 'vanity') rect(.17,.03,.66,.58,3);
        if (type === 'reception' || type === 'basinCabinet') path([[0,.12],[1,.12]]);
      }
    }

    const yDim = y+h+13, xDim = x+w+12;
    line(x,y+h,x,yDim+4,'dimension');
    line(x+w,y+h,x+w,yDim+4,'dimension');
    line(x,yDim,x+w,yDim,'dimension');
    for (const [edge,sign] of [[x,1],[x+w,-1]]) {
      line(edge,yDim,edge+5*sign,yDim-2,'dimension');
      line(edge,yDim,edge+5*sign,yDim+2,'dimension');
    }
    add('text',{x:x+w/2,y:yDim+13,'text-anchor':'middle'},horizontal.text);
    if (vertical && (type !== 'round' || !plan)) {
      line(x+w,y,xDim+4,y,'dimension'); line(x+w,y+h,xDim+4,y+h,'dimension');
      line(xDim,y,xDim,y+h,'dimension');
      for (const [edge,sign] of [[y,1],[y+h,-1]]) {
        line(xDim,edge,xDim-2,edge+5*sign,'dimension');
        line(xDim,edge,xDim+2,edge+5*sign,'dimension');
      }
      add('text',{x:xDim+12,y:y+h/2,transform:`rotate(-90 ${xDim+12} ${y+h/2})`,'text-anchor':'middle'},vertical.text);
    }
    add('text',{x:14,y:16,class:'view-label'},view);
    return svg;
  }

  function measurements(item) {
    const list = element('dl', '', 'measurements');
    for (const dim of item.dimensions) list.append(element('dt',dim.label),element('dd',dim.text));
    return list;
  }

  function copyButton(item) {
    const button = element('button', 'Copy dimensions');
    button.addEventListener('click', () => {
      pup.copy([item.name,...item.dimensions.map(dim => dim.label + ': ' + dim.text)].join('\n'));
      button.textContent = 'Copied';
      setTimeout(() => { button.textContent = 'Copy dimensions'; }, 1200);
    });
    return button;
  }

  function card(item, open) {
    const article = element('article','','furniture-card');
    if (open) {
      const button = element('button','','card-open');
      button.append(element('h2',item.name),drawing(item));
      button.addEventListener('click',() => open(item.id));
      article.append(button);
    } else {
      article.append(element('h2',item.name),drawing(item));
    }
    article.append(element('p',item.measurementType,'measurement-type'),measurements(item),copyButton(item));
    return article;
  }

  return { element, unitOptions, drawing, measurements, copyButton, card };
})();
