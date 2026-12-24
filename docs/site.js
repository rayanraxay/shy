const demo = document.querySelector('.demo');
async function setDownload() {
  const hints = navigator.userAgentData;
  const ua = navigator.userAgent;
  const platform = hints?.platform || navigator.platform || ua;
  if (hints?.mobile || /Android|CrOS|iPhone|iPad|iPod|Windows Phone/i.test(ua)) return;

  const download = document.querySelector('.actions .button');
  const label = download.querySelector('span');
  const installer = suffix => document.querySelector(`.downloads a[href$="${suffix}"]`).href;
  if (/Windows|^Win/i.test(platform)) {
    label.textContent = 'Download for Windows';
    download.querySelector('use').setAttribute('href', '#windows');
    download.href = installer('.exe');
  } else if (/Mac/i.test(platform) && navigator.maxTouchPoints < 2) {
    label.textContent = 'Download for Mac';
    download.href = '#mac';
    demo.querySelector('.keys kbd').textContent = 'Cmd';
    demo.setAttribute('aria-label', demo.getAttribute('aria-label').replace('Ctrl', 'Command'));
    // Both Intel and Apple Silicon Macs can report "MacIntel".
    if (!hints?.getHighEntropyValues) return;
    try {
      const {architecture} = await hints.getHighEntropyValues(['architecture']);
      if (architecture === 'arm') download.href = installer('arm64.dmg');
      if (architecture === 'x86') download.href = installer('x64.dmg');
    } catch { /* Keep the two Mac choices when the browser withholds the chip. */ }
  } else if (/Linux/i.test(platform)) {
    label.textContent = 'Download for Linux';
    if (/x86_64|amd64/i.test(navigator.platform || ua)) download.href = installer('.deb');
  }
}
setDownload();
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
