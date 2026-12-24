const svg = document.getElementById('marks');
let model = { annotations:[], origin:{x:0,y:0} };
let lastId = 0;
function render() {
  const { origin, annotations, first, prompt } = model;
  document.body.classList.toggle('picking', Boolean(prompt));
  document.getElementById('prompt').textContent = prompt || '';
  svg.replaceChildren();
  for (const mark of annotations) {
    const {from,to} = mark;
    const x = from.x - origin.x, y = from.y - origin.y;
    if (!to && (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight)) continue;
    const geom = {x,y};
    if (to) Object.assign(geom,{w:to.x-from.x,h:to.y-from.y,x2:to.x-origin.x,y2:to.y-origin.y});
    const group = window.shyInk.draw(svg,{...mark,geom},mark.id > lastId);
    if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight) group.dataset.markId = `manual-${mark.id}`;
    lastId = Math.max(lastId, mark.id);
  }
  if (first) window.shyInk.draw(svg, {shape:'circle',x:first.x-origin.x-5,y:first.y-origin.y-5,w:10,h:10},false);
  window.desktopOverlay.reportMarks?.(window.shyInk.describe(svg).filter(mark => mark.id));
}
window.desktopOverlay.update(next => { model = next; render(); });
addEventListener('resize',render);
addEventListener('pointerup',event => {
  if (!model.prompt) return;
  if (event.button === 0) window.desktopOverlay.point(event.clientX,event.clientY);
  else if (event.button === 2) window.desktopOverlay.cancel();
});
addEventListener('keydown',event => { if (event.key === 'Escape') window.desktopOverlay.cancel(); });
addEventListener('contextmenu',event => event.preventDefault());
