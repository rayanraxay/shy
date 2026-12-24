(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  let preference = 'system';
  try { preference = localStorage.getItem('shy-theme') || 'system'; } catch {}
  if (!['light', 'dark', 'system'].includes(preference)) preference = 'system';
  function update() {
    const dark = preference === 'system' ? system.matches : preference === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelectorAll('picture source').forEach(source => {
      source.media = dark ? 'all' : 'not all';
    });
    const picker = document.querySelector('.theme');
    if (picker) picker.title = `Theme: ${preference}`;
  }
  update();
  system.addEventListener('change', update);
  document.addEventListener('DOMContentLoaded', () => {
    const picker = document.querySelector('.theme select');
    picker.value = preference;
    picker.parentElement.hidden = false;
    picker.addEventListener('change', () => {
      preference = picker.value;
      try { localStorage.setItem('shy-theme', preference); } catch {}
      update();
    });
    update();
  });
})();
