(() => {
  const ink = window.shyInk;
  const right = rect => rect.x + rect.w;
  const bottom = rect => rect.y + rect.h;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const gap = 10;

  function extent(boxes) {
    const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y));
    return { x, y, w: Math.max(1, Math.max(...boxes.map(right)) - x), h: Math.max(1, Math.max(...boxes.map(bottom)) - y) };
  }

  function overlap(a, b) {
    return Math.max(0, Math.min(right(a), right(b) + gap) - Math.max(a.x, b.x - gap))
      * Math.max(0, Math.min(bottom(a), bottom(b) + gap) - Math.max(a.y, b.y - gap));
  }

  function inside(a, b, inset = gap) {
    return a.x >= b.x + inset && a.y >= b.y + inset && right(a) <= right(b) - inset && bottom(a) <= bottom(b) - inset;
  }

  const maps = new WeakMap();
  async function screenMap(snapshot) {
    if (!snapshot?.image) return () => ({ detail: 0, light: undefined });
    if (maps.has(snapshot)) return maps.get(snapshot);
    const image = new Image();
    image.src = snapshot.image;
    try { await image.decode(); } catch { return () => ({ detail: 0, light: undefined }); }
    const canvas = document.createElement('canvas');
    // Keep fine lettering visible in the sample, then average local edges when scoring a region.
    const width = canvas.width = image.naturalWidth;
    const height = canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const light = new Float32Array(width * height);
    const edges = new Float32Array(width * height);
    const channelLight = Array.from({length:256}, (_,n) => n <= 10 ? n / 3294.6 : ((n / 255 + .055) / 1.055) ** 2.4);
    for (let i = 0; i < light.length; i++) {
      const p = i * 4;
      light[i] = .2126 * channelLight[pixels[p]] + .7152 * channelLight[pixels[p + 1]] + .0722 * channelLight[pixels[p + 2]];
      // Even edges with similar luminance can be part of a busy background.
      const diff = from => Math.max(Math.abs(pixels[p]-pixels[from]), Math.abs(pixels[p+1]-pixels[from+1]),
        Math.abs(pixels[p+2]-pixels[from+2])) / 255;
      edges[i] = Math.max(i % width ? diff(p - 4) : 0, i >= width ? diff(p - width * 4) : 0);
    }
    const sample = rect => {
      const x0 = clamp(Math.floor(rect.x / innerWidth * width), 0, width - 1);
      const x1 = clamp(Math.ceil(right(rect) / innerWidth * width), x0 + 1, width);
      const y0 = clamp(Math.floor(rect.y / innerHeight * height), 0, height - 1);
      const y1 = clamp(Math.ceil(bottom(rect) / innerHeight * height), y0 + 1, height);
      let brightness = 0, detail = 0, count = 0;
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const i = y * width + x;
          brightness += light[i];
          detail += edges[i] + (edges[i] > .16 ? .35 : 0);
          count++;
        }
      }
      return { detail: detail / count, light: brightness / count };
    };
    maps.set(snapshot,sample);
    return sample;
  }

  function availableArea(area) {
    const margin = Math.max(14, Math.round(Math.min(innerWidth, innerHeight) * .025));
    const rect = { x: margin, y: margin, w: innerWidth - margin * 2, h: innerHeight - margin * 2 };
    if (/left|right/.test(area)) {
      rect.w = innerWidth / 2 - margin * 1.5;
      if (area.includes('right')) rect.x = innerWidth / 2 + margin / 2;
    }
    if (/top|bottom/.test(area)) {
      rect.h = innerHeight / 2 - margin * 1.5;
      if (area.includes('bottom')) rect.y = innerHeight / 2 + margin / 2;
    }
    return rect;
  }

  function positionArea(room, w, h, preferred, sample, occupied) {
    w = Math.min(w, room.w);
    h = Math.min(h, room.h);
    const make = (x, y) => ({ x, y, w, h });
    const center = make(clamp(preferred.x, room.x, right(room) - w), clamp(preferred.y, room.y, bottom(room) - h));
    const candidates = [center];
    const columns = Math.min(9, Math.ceil((room.w - w) / 48));
    const rows = Math.min(7, Math.ceil((room.h - h) / 42));
    for (let col = 0; col <= columns; col++) {
      for (let row = 0; row <= rows; row++) {
        candidates.push(make(room.x + (room.w - w) * col / (columns || 1), room.y + (room.h - h) * row / (rows || 1)));
      }
    }
    let winner = center, best = Infinity, bestCollision = Infinity;
    for (const candidate of candidates) {
      const collision = occupied.reduce((sum, box) => sum + overlap(candidate, box), 0);
      const distance = Math.hypot(candidate.x - center.x, candidate.y - center.y) / Math.hypot(innerWidth, innerHeight);
      const score = collision / Math.max(w * h, 1) * 20 + sample(candidate).detail * 3 + distance * .16;
      // A clean gap always beats covering an existing note on a quieter background.
      if ((collision === 0 && bestCollision > 0) || ((collision === 0) === (bestCollision === 0) && score < best)) {
        winner = candidate; best = score; bestCollision = collision;
      }
    }
    return { ...winner, score: best };
  }

  function canvasMark(mark, width, height) {
    if (mark.squareCanvas === true) width = height = Math.min(width,height);
    const px = (n, length) => Number.isFinite(n) ? clamp(n, 0, 100) * length / 100 : undefined;
    const geom = {
      x: px(mark.x, width), y: px(mark.y, height), w: px(mark.w, width), h: px(mark.h, height),
      x2: px(mark.x2, width), y2: px(mark.y2, height), size: mark.size, stroke: mark.stroke,
    };
    if (Array.isArray(mark.points)) geom.points = mark.points.slice(0, 256).map(([x,y]) => [px(x,width),px(y,height)]);
    return { ...mark, geom };
  }

  function linesOf(mark) {
    const kind = ink.shapeOf(mark);
    const {x,y,x2,y2} = ink.geometry(mark);
    const points = mark.geom.points ?? (['line','arrow','underline'].includes(kind) ? [[x,y],[x2,y2]] : null);
    if (!points) return [ink.bounds(mark)];
    const segments = [];
    for (let i = 1; i < points.length; i++) {
      const [x0,y0] = points[i - 1], [x1,y1] = points[i];
      const count = Math.max(1, Math.ceil(Math.hypot(x1-x0,y1-y0) / 35));
      for (let part = 0; part < count; part++) {
        const dx = (x1-x0)/count, dy = (y1-y0)/count;
        segments.push({x:x0+part*dx+Math.min(0,dx), y:y0+part*dy+Math.min(0,dy), w:Math.abs(dx)+3, h:Math.abs(dy)+3});
      }
    }
    return segments;
  }

  async function arrange(svg, marks, placement, snapshot) {
    if (!marks.length) return [];
    const area = availableArea(placement?.area ?? 'auto');
    const sample = await screenMap(snapshot);
    const occupied = Array.from(svg.querySelectorAll('[data-bounds]'), item => JSON.parse(item.dataset.bounds));
    const draft = marks.filter(mark => mark && typeof mark === 'object')
      .map(mark => canvasMark(mark, Math.min(area.w, 1040), Math.min(area.h, 660)));
    const body = [], notes = [];
    for (const mark of draft) (ink.isText(ink.shapeOf(mark)) ? notes : body).push(mark);
    const textOnly = !body.length;
    let noteWidth = Math.min(area.w, textOnly ? 640 : 520);
    const point = placement?.nearPointer ? snapshot?.point : null;
    const prefer = (w, h) => ({
      x: point ? point.x + 14 : area.x + (area.w - w) / 2,
      y: point ? point.y + 16 : area.y + (area.h - h) * .32,
    });
    let chosen;
    if (textOnly && notes.length) {
      const full = noteWidth;
      for (const ratio of [1, .84, .72]) {
        const width = Math.min(full, Math.max(300, Math.round(full * ratio)));
        const blocks = notes.map(note => ink.textLayout({ ...note, geom:{ ...note.geom, w:width } }, width, area.h - gap));
        const w = Math.max(...blocks.map(block => block.width));
        const h = blocks.reduce((sum,block) => sum + block.height, gap * (blocks.length - 1));
        const candidate = positionArea(area,w,h,prefer(w,h),sample,occupied);
        const cost = candidate.score + (1 - width / full) * .025;
        if (!chosen || cost < chosen.cost) chosen = { candidate, cost, width };
      }
      noteWidth = chosen.width;
    }
    let nextY = 0;
    for (const note of notes) {
      if (textOnly) {
        note.geom.x = 0;
        note.geom.y = nextY;
        note.geom.w = noteWidth;
      }
      note.layout = ink.textLayout(note, noteWidth, area.h - gap);
      nextY += note.layout.height + gap;
    }
    const boxes = [...body, ...notes].map(mark => ink.bounds(mark, mark.layout));
    if (!boxes.length) return [];
    const composition = extent(boxes);
    const scale = Math.min(1, area.w / composition.w, area.h / composition.h);
    const w = composition.w * scale, h = composition.h * scale;
    const region = chosen?.candidate ?? positionArea(area, w, h, prefer(w,h), sample, occupied);
    const mapX = x => region.x + (x - composition.x) * scale;
    const mapY = y => region.y + (y - composition.y) * scale;
    for (const mark of draft) {
      const g = ink.geometry(mark);
      Object.assign(mark.geom, {
        x: mapX(g.x), y: mapY(g.y), w: g.w * scale, h: g.h * scale, x2: mapX(g.x2), y2: mapY(g.y2),
      });
      if (mark.geom.points) mark.geom.points = mark.geom.points.map(([x,y]) => [mapX(x),mapY(y)]);
    }
    const strokes = body.flatMap(mark => linesOf(mark).map(box => ({box, mark})));
    const textBoxes = [...occupied];
    let baseline = region.y;
    for (const note of notes) {
      note.layout = ink.textLayout(note, noteWidth, area.h - gap);
      const desired = ink.bounds(note, note.layout);
      if (textOnly) desired.y = baseline;
      // Keep a short label inside a shape when the author left room for it on all sides.
      const blocking = strokes.filter(({box,mark}) =>
        !(['box','rectangle','circle','ellipse'].includes(ink.shapeOf(mark)) && inside(desired,box))
      ).map(({box}) => box);
      const wanted = { ...desired, x:clamp(desired.x,area.x,right(area)-desired.w), y:clamp(desired.y,area.y,bottom(area)-desired.h) };
      const reserved = [...textBoxes, ...blocking];
      const score = sample(wanted).detail;
      const placed = reserved.every(box => !overlap(wanted,box)) && score < .09
        ? wanted : positionArea(area, wanted.w, wanted.h, wanted, sample, reserved);
      Object.assign(note.geom, {x:placed.x, y:placed.y});
      textBoxes.push(placed);
      if (textOnly) baseline = bottom(placed) + gap;
    }
    return [...body, ...notes].map((mark, i) => {
      const background = sample(ink.bounds(mark,mark.layout));
      return { ...mark, backgroundLight: background.light, backgroundDetail: background.detail, delay: Math.min(440, i * 65) };
    });
  }

  async function alignAnnotation(svg, mark, snapshot) {
    const sample = await screenMap(snapshot);
    if (!ink.isText(ink.shapeOf(mark))) {
      const background = sample(ink.bounds(mark));
      return { ...mark, backgroundLight: background.light, backgroundDetail: background.detail };
    }
    const available = availableArea('auto');
    const layout = ink.textLayout(mark, Math.min(640, available.w), available.h);
    const target = ink.bounds(mark, layout);
    const wanted = {
      ...target, x:clamp(target.x,available.x,right(available)-target.w),
      y:clamp(target.y,available.y,bottom(available)-target.h),
    };
    const occupied = Array.from(svg.querySelectorAll('[data-bounds]'), item => ({
      kind:item.dataset.kind, box:JSON.parse(item.dataset.bounds),
    })).filter(({kind,box}) => !(['box','rect','rectangle'].includes(kind) && inside(wanted,box)))
      .map(({box}) => box);
    const nearby = {
      x: Math.max(available.x, wanted.x - 120), y: Math.max(available.y, wanted.y - 100),
      w: Math.min(available.w, target.w + 240), h: Math.min(available.h, target.h + 200),
    };
    nearby.x = Math.min(nearby.x, right(available) - nearby.w);
    nearby.y = Math.min(nearby.y, bottom(available) - nearby.h);
    let placed = positionArea(nearby, target.w, target.h, wanted, sample, occupied);
    if (occupied.some(box => overlap(placed,box))) {
      const wider = positionArea(available, target.w, target.h, wanted, sample, occupied);
      if (wider.score < placed.score || occupied.every(box => !overlap(wider,box))) placed = wider;
    }
    const background = sample(placed);
    return { ...mark, layout, backgroundLight: background.light, backgroundDetail: background.detail, geom:{ ...(mark.geom || mark), x:placed.x, y:placed.y } };
  }

  window.shyInkLayout = { arrange, alignAnnotation };
})();
