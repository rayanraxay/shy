(() => {
  const moves = {
    tilt: ['rotate(0)', 'rotate(-12deg)', 'rotate(-12deg)', 'rotate(3deg)', 'rotate(0)'],
    nod: ['none', 'translateY(6%) scaleY(.91)', 'translateY(-2%)', 'translateY(3%) scaleY(.97)', 'none'],
    bounce: ['none', 'translateY(3%) scale(1.04,.93)', 'translateY(-7%)', 'translateY(2%) scale(1.03,.96)', 'none'],
    glance: ['none', 'translateX(-4%)', 'translateX(-4%)', 'translateX(4%)', 'translateX(4%)', 'none'],
  };

  window.ShyFace = class {
    constructor(face, idle = () => true) {
      this.face = face;
      this.idle = idle;
      this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
      this.head = document.createElement('span');
      this.head.className = 'shy-head';
      this.head.setAttribute('aria-hidden', 'true');
      this.head.innerHTML = `<svg viewBox="0 0 768 768" focusable="false">
        <g class="gaze"><g class="eyelids">
          <rect x="255" y="331" width="66" height="102" rx="33" transform="rotate(-4 288 382)"/>
          <rect x="441" y="318" width="66" height="102" rx="33" transform="rotate(-4 474 369)"/>
        </g></g>
      </svg>`;
      this.gaze = this.head.querySelector('.gaze');
      this.eyes = this.head.querySelector('.eyelids');
      this.reduced.addEventListener('change', () => this.refresh());
      document.addEventListener('visibilitychange', () => this.refresh());
    }

    set(options) {
      this.options = options;
      this.refresh();
    }

    refresh() {
      clearInterval(this.blinkTimer);
      clearTimeout(this.moveTimer);
      this.blink?.cancel();
      this.move?.cancel();
      const cfg = this.options;
      if (!cfg) return;
      const active = cfg.enabled ?? !this.reduced.matches;
      this.face.classList.toggle('shy-animated', active);
      if (!active) return this.head.remove();
      if (!this.head.isConnected) this.face.append(this.head);
      if (document.hidden) return;
      if (cfg.blink) {
        this.blinkTimer = setInterval(() => this.play('blink'), cfg.blinkEvery * 1000);
      }
      const allowed = Object.keys(moves).filter(key => cfg[key]);
      if (!cfg.idle || !allowed.length) return;
      const schedule = () => {
        this.moveTimer = setTimeout(() => {
          if (this.idle()) {
            const choices = allowed.length > 1 ? allowed.filter(key => key !== this.last) : allowed;
            this.play(choices[Math.floor(Math.random() * choices.length)]);
          }
          schedule();
        }, (cfg.idleEvery - 1 + Math.random() * 2) * 1000);
      };
      schedule();
    }

    play(kind) {
      const cfg = this.options;
      if (!this.head.isConnected || !cfg[kind]) return;
      if (kind === 'blink') {
        this.blink?.cancel();
        this.blink = this.eyes.animate([
          { transform: 'scaleY(1)' },
          { transform: 'scaleY(.1)', offset: .42 },
          { transform: 'scaleY(.1)', offset: .53 },
          { transform: 'scaleY(1)' },
        ], { duration: cfg.blinkMs, easing: 'ease-in-out' });
      } else if (cfg.idle && moves[kind]) {
        this.move?.cancel();
        this.last = kind;
        const target = kind === 'glance' ? this.gaze : this.head;
        this.move = target.animate(moves[kind].map(transform => ({ transform, easing: 'ease-in-out' })),
          { duration: { tilt: 940, nod: 760, bounce: 640, glance: 1230 }[kind] });
      }
    }
  };
})();
