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
    const toggle = document.querySelector('.theme-toggle');
    if (toggle) toggle.setAttribute('aria-label', `Website theme: ${preference}`);
    for (const option of document.querySelectorAll('#theme-menu button')) {
      option.setAttribute('aria-checked', String(option.dataset.value === preference));
    }
  }
  update();
  system.addEventListener('change', update);
  document.addEventListener('DOMContentLoaded', () => {
    const picker = document.querySelector('.theme');
    const toggle = picker.querySelector('.theme-toggle');
    const menu = picker.querySelector('#theme-menu');
    const items = [...menu.querySelectorAll('button')];
    function setOpen(open, item) {
      menu.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      if (open) (item || menu.querySelector('[aria-checked=true]')).focus({preventScroll:true});
    }
    toggle.addEventListener('click', () => setOpen(menu.hidden));
    toggle.addEventListener('keydown', event => {
      if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      setOpen(true, event.key === 'ArrowDown' ? items[0] : items.at(-1));
    });
    for (const item of items) {
      item.addEventListener('click', () => {
        preference = item.dataset.value;
        try { localStorage.setItem('shy-theme', preference); } catch {}
        update();
        setOpen(false);
        toggle.focus({preventScroll:true});
      });
    }
    menu.addEventListener('keydown', event => {
      const i = items.indexOf(event.target);
      const next = {ArrowDown:i+1, ArrowUp:i-1, Home:0, End:items.length-1}[event.key];
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        toggle.focus();
      } else if (Number.isInteger(next)) {
        event.preventDefault();
        items[(next + items.length) % items.length].focus();
      }
    });
    for (const type of ['pointerdown','focusin']) {
      document.addEventListener(type, event => {
        if (!menu.hidden && !picker.contains(event.target)) setOpen(false);
      });
    }
    // Tab leaves the group; pointer clicks inside it must work even on Safari, which
    // can blur the current option without focusing the one being clicked.
    picker.addEventListener('keydown', event => {
      if (event.key === 'Tab') setOpen(false);
    });
    picker.hidden = false;
    update();
  });
})();
