const demo = document.querySelector('.demo');
const mac = /Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2;
const linux = /Linux x86_64/.test(navigator.platform) && !/Android|CrOS/.test(navigator.userAgent);
if (mac || linux) {
  const download = document.querySelector('.actions .button');
  download.querySelector('use').setAttribute('href', '#download-icon');
  download.lastChild.textContent = mac ? 'Choose your Mac' : 'Download Linux DEB';
  download.href = mac ? '#mac' : document.querySelector('.downloads a[href$=".deb"]').href;
  if (mac) {
    demo.querySelector('.keys kbd').textContent = 'Cmd';
    demo.setAttribute('aria-label', demo.getAttribute('aria-label').replace('Ctrl', 'Command'));
  }
}
const player = demo.querySelector('.player');
const face = new ShyFace(document.getElementById('face'));
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const steps = [['keys', 1350], ['talk', 2600], ['done', 2100]];
let index = -1, timer, deadline, remaining, paused = false;

function button(icon, label) {
  player.querySelector('use').setAttribute('href', '#' + icon);
  player.querySelector('span').textContent = label;
}
function setMotion() {
  document.documentElement.classList.toggle('paused', paused);
  face.set({
    enabled: !paused && !reduced.matches, blink: true, blinkEvery: 3.5, blinkMs: 200,
    idle: true, idleEvery: 5, tilt: true, nod: true, glance: true, bounce: true,
  });
}
function schedule(ms) {
  deadline = performance.now() + ms;
  timer = setTimeout(next, ms);
  button('pause', 'Pause demo');
}
function next() {
  if (++index === steps.length) {
    delete demo.dataset.step;
    index = -1;
    button('replay', 'Replay demo');
    return;
  }
  const [phase, duration] = steps[index];
  demo.dataset.step = phase;
  if (phase === 'done') face.play('nod');
  schedule(duration);
}
player.addEventListener('click', () => {
  if (index === -1) return next();
  paused = !paused;
  setMotion();
  if (paused) {
    clearTimeout(timer);
    remaining = Math.max(0, deadline - performance.now());
    button('play', 'Resume demo');
  } else schedule(remaining);
});
reduced.addEventListener('change', () => {
  clearTimeout(timer);
  delete demo.dataset.step;
  index = -1;
  paused = false;
  button('play', 'Play demo');
  setMotion();
});
player.hidden = false;
setMotion();
if (!reduced.matches && !location.hash) next();

const features = document.querySelectorAll('.features button');
function showShot(current) {
  for (const button of features) {
    const selected = button === current;
    button.setAttribute('aria-expanded', String(selected));
    button.closest('section').querySelector('p').hidden = !selected;
    document.getElementById(button.getAttribute('aria-controls')).hidden = !selected;
  }
}
for (const button of features) button.addEventListener('click', () => showShot(button));
showShot(features[0]);
