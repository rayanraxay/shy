// Shared by the click-through assistant overlay and the manual desktop picker.
(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const number = (n, fallback) => Number.isFinite(Number(n)) ? clamp(Number(n), -50000, 50000) : fallback;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const node = (tag, attrs) => {
    const el = document.createElementNS(NS, tag);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    return el;
  };
  const safeColor = (value, fallback = '#63b7ff') =>
    typeof value === 'string' && /^(?:#[a-f0-9]{3,8}|[a-z]{3,24}|(?:rgb|hsl)a?\([0-9,.\s%/]+\))$/i.test(value)
      && !/^(?:transparent|currentcolor|inherit|initial|unset|revert)$/i.test(value)
      && CSS.supports('color', value) ? value : fallback;
  const measure = document.createElement('canvas').getContext('2d');
  const isText = kind => ['text', 'label', 'list', 'heading'].includes(kind);
  const shapeOf = mark => String(mark.shape || 'box').toLowerCase();
  let revealId = 0;

  function textLayout(mark, widthLimit = innerWidth - 24, heightLimit = innerHeight - 24) {
    const g = mark.geom || mark;
    const kind = shapeOf(mark);
    const title = kind === 'heading';
    const small = kind === 'label';
    const fontSize = clamp(number(g.size ?? g.fontSize, title ? 24 : small ? 15 : 17), 13, 60);
    const font = `${title ? 650 : small ? 550 : 450} ${fontSize}px "Segoe UI Variable Text", "Segoe UI", sans-serif`;
    const step = Math.ceil(fontSize * (title || small ? 1.35 : 1.52));
    const source = String(mark.text || '').slice(0, 2200).replace(/\\n/g, '\n').trim();
    const prose = !small && !title && (kind === 'list' || source.length > 76);
    const room = Math.max(fontSize * 3, widthLimit);
    const preferred = number(g.w ?? g.width, prose ? Math.min(640, innerWidth * .46) : 260);
    // A short model-supplied width must not force body text into a skinny column.
    const width = clamp(preferred, Math.min(room, prose ? fontSize * 18 : fontSize * 7), room);
    measure.font = font;
    const rows = [];
    for (const paragraph of source.split(/\r?\n/)) {
      const text = paragraph.trim();
      if (!text) { rows.push(''); continue; }
      const bullet = kind === 'list' && !/^(?:[-•*]\s|\d+[.)]\s)/.test(text);
      let line = bullet ? '•' : '';
      for (const word of text.split(/\s+/)) {
        const joined = line ? `${line} ${word}` : word;
        if (measure.measureText(joined).width <= width) { line = joined; continue; }
        if (line && line !== '•') { rows.push(line); line = ''; }
        const token = line ? `${line} ${word}` : word;
        line = '';
        for (const character of token) {
          if (line && measure.measureText(line + character).width > width) { rows.push(line); line = ''; }
          line += character;
        }
      }
      if (line) rows.push(line);
    }
    const maxRows = Math.max(1, Math.floor(heightLimit / step));
    const visible = rows.slice(0, maxRows);
    if (rows.length > maxRows) {
      let last = visible[maxRows - 1];
      while (last && measure.measureText(`${last}…`).width > width) last = last.slice(0, -1);
      visible[maxRows - 1] = `${last.trimEnd()}…`;
    }
    return {
      font, fontSize, step, rows: visible,
      width: Math.ceil(Math.max(1, ...visible.map(line => measure.measureText(line).width))),
      height: Math.max(step, visible.length * step),
    };
  }

  function geometry(mark) {
    const g = mark.geom || mark;
    const kind = shapeOf(mark);
    const x = number(g.x, 24), y = number(g.y, 64);
    const w = number(g.w ?? g.width, 112), h = number(g.h ?? g.height, kind === 'circle' ? w : 56);
    return { x, y, w, h, x2: number(g.x2, x + w), y2: number(g.y2, y + (g.h ?? g.height ? h : 0)) };
  }

  function bounds(mark, layout) {
    const kind = shapeOf(mark);
    const {x,y,w,h,x2,y2} = geometry(mark);
    if (isText(kind)) {
      const text = layout ?? textLayout(mark);
      return {x,y,w:text.width,h:text.height};
    }
    const points = (mark.geom || mark).points;
    if (Array.isArray(points) && points.length > 1) {
      const xs = points.map(p => number(p?.[0] ?? p?.x, x)), ys = points.map(p => number(p?.[1] ?? p?.y, y));
      return {x:Math.min(...xs),y:Math.min(...ys),w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)};
    }
    const line = ['line','arrow','underline'].includes(kind);
    const right = line ? x2 : x + w, bottom = line ? y2 : y + h;
    return {x:Math.min(x,right),y:Math.min(y,bottom),w:Math.abs(right-x),h:Math.abs(bottom-y)};
  }

  function luminance(color) {
    measure.fillStyle = '#ffffff';
    measure.fillStyle = color;
    const value = measure.fillStyle;
    const rgb = /^#[a-f0-9]{6}$/i.test(value) ? value.slice(1).match(/../g).map(pair => parseInt(pair, 16))
      : (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    if (rgb.length !== 3) return .5;
    const linear = rgb.map(channel => channel <= 10 ? channel / 3294.6 : ((channel / 255 + .055) / 1.055) ** 2.4);
    return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
  }
  const outlineFor = color => luminance(color) > .36 ? '#111923' : '#f9fbff';
  // Light backgrounds use ink colors; dark ones use softer, lighter versions of the same accents.
  const palette = {
    neutral: ['#222f35', '#eef3ef'],
    teal: ['#21685e', '#99d5c9'],
    blue: ['#365f80', '#a9cbed'],
    sage: ['#546b45', '#bbd3a8'],
    lilac: ['#655780', '#d0c2e8'],
    amber: ['#80562c', '#e8c798'],
    rose: ['#894f61', '#e9b4bf'],
  };
  const contrast = (a, b) => (Math.max(a,b) + .05) / (Math.min(a,b) + .05);
  function inkColor(mark, kind) {
    const text = isText(kind);
    const tone = Object.hasOwn(palette, mark.tone) ? mark.tone
      : text ? 'neutral' : kind === 'highlight' ? 'sage' : kind === 'arrow' ? 'teal' : 'blue';
    const [dark, light] = palette[tone];
    const background = Number.isFinite(mark.backgroundLight) ? mark.backgroundLight : 0;
    const darkContrast = contrast(luminance(dark),background);
    const lightContrast = contrast(luminance(light),background);
    let auto = darkContrast >= lightContrast ? dark : light;
    if (text && Math.max(darkContrast,lightContrast) < 4.5) {
      auto = contrast(.006, background) >= contrast(.98, background) ? '#101923' : '#fcfdfb';
    }
    return {color:safeColor(mark.color,auto), tone:mark.color && safeColor(mark.color,'') ? 'custom' : tone};
  }

  function styleText(group, color) {
    const background = Number(group.dataset.backgroundLight);
    const detail = Number(group.dataset.backgroundDetail);
    const needsEdge = contrast(luminance(color), background) < 4.5 || detail > .13;
    group.setAttribute('fill',color);
    group.setAttribute('stroke', needsEdge ? outlineFor(color) : 'none');
    group.setAttribute('stroke-width', needsEdge ? '1.2' : '0');
    group.setAttribute('paint-order','stroke fill');
    group.style.strokeOpacity = '.83';
    group.dataset.color = color;
  }

  function draw(svg, mark, animated = true) {
    const g = mark.geom || mark;
    const kind = shapeOf(mark);
    const {color,tone} = inkColor(mark, kind);
    const outline = outlineFor(color);
    const pen = clamp(number(g.stroke, 2.2), 1, 12);
    const {x,y,w,h,x2,y2} = geometry(mark);
    const group = node('g', { fill: 'none', stroke: color, 'stroke-width': pen, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    group.dataset.kind = kind;
    group.dataset.color = color;
    group.dataset.tone = tone;
    group.dataset.backgroundLight = mark.backgroundLight ?? 0;
    group.dataset.backgroundDetail = mark.backgroundDetail ?? 0;
    if (!isText(kind) && (mark.backgroundDetail > .14 || contrast(luminance(color), mark.backgroundLight ?? 0) < 3)) {
      group.style.filter = `drop-shadow(0 0 .65px ${outline})`;
    }
    svg.append(group);
    while (svg.children.length > 100) svg.firstElementChild.remove();
    const animate = animated && !motion.matches;
    const startDelay = number(mark.delay, 0);
    const stroke = (tag, attrs, lag = 0) => {
      const shape = node(tag, attrs);
      group.append(shape);
      if (!animate) return 0;
      const length = shape.getTotalLength();
      if (length <= 0) return 0;
      const delay = startDelay + lag;
      const duration = clamp(length * .9, 210, 850);
      shape.style.strokeDasharray = `${length} ${length+1}`;
      shape.animate([{strokeDashoffset: `${length}px`}, {strokeDashoffset: '0px'}], {duration, delay, easing:'ease-out', fill:'backwards'});
      if (kind === 'highlight') shape.animate([{fillOpacity:0},{fillOpacity:.15}], {duration, delay, fill:'backwards'});
      return duration;
    };
    if (isText(kind)) {
      const layout = mark.layout ?? textLayout(mark);
      const {font,fontSize,step,rows} = layout;
      const left = clamp(x, 8, innerWidth - layout.width - 10);
      const top = clamp(y, 8, innerHeight - layout.height - 8);
      styleText(group,color);
      group.dataset.text = rows.join('\n');
      group.dataset.fontSize = fontSize;
      group.dataset.bounds = JSON.stringify({x:left,y:top,w:layout.width,h:layout.height});
      rows.forEach((line, i) => {
        if (!line) return;
        const rowTop = top + i*step;
        const label = node('text',{x:left,y:rowTop + fontSize});
        label.style.font = font;
        label.textContent = line;
        group.append(label);
        const rtl = /\p{Script=Arabic}/u.test(line.match(/\p{L}/u)?.[0] ?? '');
        if (rtl) {
          label.setAttribute('direction','rtl');
          label.setAttribute('text-anchor','end');
        }
        if (!animate) return;
        const id = `shy-reveal-${++revealId}`;
        const clip = node('clipPath',{id, clipPathUnits:'userSpaceOnUse'});
        const wipe = node('rect',{x:left-3,y:rowTop-3,width:0,height:step+6});
        const cue = node('animate',{attributeName:'width',from:0,to:label.getComputedTextLength()+8,
          dur:`${clamp(line.length*12,230,760)}ms`,begin:'indefinite',fill:'freeze'});
        wipe.append(cue);
        clip.append(wipe);
        group.append(clip);
        label.setAttribute('clip-path',`url(#${id})`);
        cue.beginElementAt((startDelay + i * Math.min(175, 950 / rows.length)) / 1000);
      });
    } else if (['circle','ellipse','oval'].includes(kind)) {
      stroke('ellipse',{cx:x+w/2,cy:y+h/2,rx:Math.max(2,Math.abs(w/2)),ry:Math.max(2,Math.abs(h/2))});
    } else if (['box','rect','rectangle','highlight','cover'].includes(kind)) {
      stroke('rect',{x:Math.min(x,x+w),y:Math.min(y,y+h),width:Math.abs(w),height:Math.abs(h),rx:kind==='cover'?0:5,
        fill:kind==='cover'?'#111214':kind==='highlight'?color:'none',
        'fill-opacity':kind==='cover'?1:.15,'stroke-width':kind==='cover'?0:kind==='highlight'?1:pen});
    } else if (['arrow','line','underline'].includes(kind)) {
      const delay=stroke('line',{x1:x,y1:y,x2,y2});
      if (kind==='arrow') {
        const a=Math.atan2(y2-y,x2-x), len=Math.min(14,Math.hypot(x2-x,y2-y)*.3);
        const tip = angle => `${x2-len*Math.cos(angle)},${y2-len*Math.sin(angle)}`;
        stroke('polyline',{points:`${tip(a-.5)} ${x2},${y2} ${tip(a+.5)}`},delay);
      }
    } else if (Array.isArray(g.points)) {
      const points = g.points.slice(0,256).filter(p=>p && typeof p==='object')
        .map(p=>`${number(p[0]??p.x,0)},${number(p[1]??p.y,0)}`);
      if (points.length>1) stroke(kind==='polygon'?'polygon':'polyline',{points:points.join(' ')});
    }
    if (!group.dataset.bounds) group.dataset.bounds = JSON.stringify(bounds(mark));
    return group;
  }
  function describe(svg) {
    return Array.from(svg.querySelectorAll('g[data-bounds]'), group => ({
      id:group.dataset.markId, scene:group.dataset.scene,
      drawing:group.dataset.drawing, temporary:group.dataset.temporary === 'true',
      shape:group.dataset.kind, color:group.dataset.color, tone:group.dataset.tone,
      text:group.dataset.text, size:group.dataset.fontSize ? Number(group.dataset.fontSize) : undefined,
      bounds:JSON.parse(group.dataset.bounds),
    }));
  }

  window.shyInk = { draw, safeColor, isText, shapeOf, textLayout, geometry, bounds, styleText, describe };
})();
