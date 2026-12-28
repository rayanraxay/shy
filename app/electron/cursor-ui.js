const pointer = document.getElementById('pointer');
const ring = document.getElementById('ring');
const clickRing = document.getElementById('click-ring');
const label = document.getElementById('label');
const caption = document.getElementById('caption');
const annos = document.getElementById('annos');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let captionTimer;
let textColor = '';
let size = 25;
let position;
let activity = '';
let sceneQueue = Promise.resolve();
let sceneVersion = 0;
let lastSample, sampledAt = 0;
let nextMark = 0, nextScene = 0;

function placePointer(x, y) {
  const tip = size * 3 / 32;
  pointer.style.transform = `translate3d(${x - tip}px, ${y - tip}px, 0)`;
  if (label.style.opacity !== '1') return;
  const offset = size + 5;
  const left = Math.max(8, Math.min(x + offset, innerWidth - label.offsetWidth - 10));
  const top = y + offset + label.offsetHeight > innerHeight - 8 ? Math.max(8, y - label.offsetHeight - 14) : y + offset;
  label.style.transform = `translate(${left}px,${top}px)`;
}

function hidePointer() {
  ring.getAnimations().forEach(a => a.cancel());
  ring.style.opacity = label.style.opacity = pointer.style.opacity = '0';
}

function pulse(x, y) {
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  ring.getAnimations().forEach(a => a.cancel());
  ring.animate(reduced.matches ? [{opacity:1},{opacity:0}] : [
    {transform:'scale(.45)', opacity:1},
    {transform:'scale(1.65)', opacity:0},
  ], {duration:300, easing:'ease-out'});
}

function addMark(mark, scene, event) {
  if (!mark || typeof mark !== 'object') return;
  const text = window.shyInk.isText(window.shyInk.shapeOf(mark));
  const group = window.shyInk.draw(annos, { ...mark, color:mark.color || (text ? textColor : '') });
  group.dataset.markId = `assistant-${++nextMark}`;
  if (scene) group.dataset.scene = scene;
  if (event.drawing) group.dataset.drawing = event.drawing;
  if (event.temporary) group.dataset.temporary = 'true';
}

function reportMarks() {
  window.bobCursor.reportMarks?.(window.shyInk.describe(annos));
}

function queueDrawing(event) {
  const version = sceneVersion;
  sceneQueue = sceneQueue.then(async () => {
    if (version !== sceneVersion) return;
    if (performance.now() - sampledAt > 500 || !lastSample) {
      let sample;
      try { sample = await window.bobCursor.sampleScreen?.(); } catch { /* draw without a background sample */ }
      if (version !== sceneVersion) return;
      lastSample = sample;
      sampledAt = performance.now();
    }
    const layout = window.shyInkLayout;
    const marks = event.op === 'scene'
      ? await layout.arrange(annos, event.marks.slice(0,48), event.placement, lastSample)
      : [await layout.alignAnnotation(annos, event, lastSample)];
    if (version !== sceneVersion) return;
    const diagram = event.op === 'scene' && marks.length > 1 && marks.some(mark => !window.shyInk.isText(window.shyInk.shapeOf(mark)));
    const scene = diagram ? `diagram-${++nextScene}` : undefined;
    marks.forEach(mark => addMark(mark,scene,event));
    reportMarks();
  }).catch(error => console.warn('Could not lay out an overlay drawing:', error.message));
}

window.bobCursor.onEvent(event => {
  if (!event || typeof event !== 'object') return;
  if (event.op === 'connection') {
    const connection = document.getElementById('connection');
    connection.hidden = !event.connected;
    connection.dataset.connected = String(event.connected);
    document.getElementById('connectionText').textContent = 'Desktop connected';
    return;
  }
  if (event.op === 'activity') {
    activity = String(event.text || '').slice(0, 160);
    document.getElementById('stage').textContent = activity;
    if (position && pointer.style.opacity === '1' && activity) {
      label.textContent = activity;
      label.style.opacity = '1';
      placePointer(position.x, position.y);
    } else if (!activity) label.style.opacity = '0';
    return;
  }
  if (event.op === 'hideClickEffect') {
    for (const node of [ring, clickRing]) node.getAnimations().forEach(animation => animation.cancel());
    return;
  }
  if (event.op === 'clickEffect') {
    if (!Number.isFinite(event.x) || !Number.isFinite(event.y)) return;
    clickRing.style.left = `${event.x}px`;
    clickRing.style.top = `${event.y}px`;
    clickRing.getAnimations().forEach(animation => animation.cancel());
    clickRing.animate(reduced.matches ? [{ opacity: 1 }, { opacity: 0 }]
      : [{ transform: 'scale(.7)', opacity: 1 }, { transform: 'scale(1.9)', opacity: 0 }],
    { duration: 470, easing: 'ease-out' });
    return;
  }
  if (event.op === 'size') {
    if (!Number.isInteger(event.size) || event.size < 16 || event.size > 36) return;
    size = event.size;
    pointer.style.height = `${size}px`;
    ring.style.setProperty('--ring-size', `${Math.round(size * .75)}px`);
    pointer.classList.remove('glide');
    if (position) placePointer(position.x, position.y);
    return;
  }
  if (event.op === 'hidePointer') return hidePointer();
  if (event.op === 'hide' || event.op === 'clearOverlay') {
    if (event.op === 'hide') hidePointer();
    annos.replaceChildren();
    sceneVersion++;
    lastSample = null;
    clearTimeout(captionTimer);
    caption.classList.remove('on');
    label.style.opacity = '0';
    reportMarks();
    return;
  }
  if (event.op === 'removeMarks' && Array.isArray(event.ids)) {
    const ids = new Set(event.ids);
    for (const mark of Array.from(annos.children)) {
      if (ids.has(mark.dataset.markId)) mark.remove();
    }
    reportMarks();
    return;
  }
  if (event.op === 'clearGuides') {
    const version = sceneVersion;
    // Run after pending draws so even a guide still being laid out gets removed.
    sceneQueue = sceneQueue.then(() => {
      if (version !== sceneVersion) return;
      for (const mark of Array.from(annos.children)) {
        if (mark.dataset.temporary === 'true' && mark.dataset.drawing === event.drawing) mark.remove();
      }
      reportMarks();
    });
    return;
  }
  if (event.op === 'style') {
    if (event.color) {
      textColor = window.shyInk.safeColor(event.color, '#fff');
      for (const mark of annos.children) {
        if (!window.shyInk.isText(mark.dataset.kind)) continue;
        window.shyInk.styleText(mark,textColor);
        mark.dataset.tone = 'custom';
      }
      reportMarks();
    }
    caption.style.color = label.style.color = textColor || '#fff';
    if (event.background) caption.style.backgroundColor = window.shyInk.safeColor(event.background,'transparent');
    return;
  }
  if (event.op === 'say') {
    caption.textContent = String(event.text || '').slice(0, 800);
    caption.classList.add('on');
    if (!reduced.matches) caption.animate([{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0)'}], {duration:280});
    clearTimeout(captionTimer);
    captionTimer = setTimeout(() => caption.classList.remove('on'), 6500);
    return;
  }
  if (event.op === 'annotate' || (event.op === 'scene' && Array.isArray(event.marks))) return queueDrawing(event);
  const x = Number(event.x), y = Number(event.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  pointer.classList.toggle('glide', ['point', 'follow'].includes(event.op) && pointer.style.opacity === '1');
  position = { x, y };
  pointer.style.opacity = '1';
  label.style.opacity = '0';
  const pointerLabel = event.label || (event.activity ?? activity);
  if (pointerLabel) {
    label.textContent = String(pointerLabel).slice(0,160);
    label.style.opacity = '1';
  }
  if (event.clickEffect === true && (event.op === 'pulse' || (event.op === 'point' && event.label))) pulse(x, y);
  placePointer(x, y);
});
