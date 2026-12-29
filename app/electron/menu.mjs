// Shy's menu (menu bar icon and right-click), as plain data: main.mjs fills in what's live and the actions,
// and a test can read it without Electron. Grouped as: update, talk, quick controls, what he shows and how,
// extras, hide/quit. Rows that only matter sometimes (the update, the song) only appear then.

export const ASK = ['Open Downloads', 'Open Calculator', 'Open github.com', 'Scroll down', 'Desktop help'];
export const BRAINS = [
  ['claude', 'Claude', 'ANTHROPIC_API_KEY in Shy’s .env'],
  ['gemini', 'Gemini', 'GEMINI_API_KEY in Shy’s .env'],
  ['local', 'This Mac (private)', 'Ollama or LM Studio running'],
];
const mins = (ms) => Math.max(1, Math.round(ms / 60_000));

/**
 * s: { version, update?: {version, headline}, listening, micMuted, micFixed (no level to mute), visible, track?: {name, artist, playing},
 *      focusEnds (0 = off), prefs: {sessions, meetings, music, water, bed, health, muted, speak, awake, provider},
 *      perms: {microphone, accessibility, screen, camera} (true, false, or undefined = unknown) }
 * a: the actions, by name (see main.mjs).
 */
export function menuItems(s, a, now = Date.now()) {
  const windows = s.windows;
  const builtIn = windows || s.linux ? BRAINS.map(([id, label, info]) => [id, id === 'local' ? 'This PC (private)' : label, info]) : BRAINS;
  const brains = [...builtIn, ['custom', s.customProvider ?? 'Custom endpoint', 'OpenAI-compatible provider'],
     ['acp', s.acpAgent ?? 'Installed agent…', 'Agent Client Protocol']];
  if (s.diveVisionInstalled || s.prefs.provider === 'dive') brains.push(['dive', 'Dive-Vision 0.8B', 'Local model']);
  const p = s.prefs, perms = s.perms;
  const known = Object.values(perms).filter((v) => v !== undefined);
  const granted = known.filter(Boolean).length;
  const tick = (label, key, sublabel) => ({ label, sublabel, type: 'checkbox', checked: !!p[key], click: () => a.toggle(key) });
  const perm = (label, key, allow) => ({
    label, type: 'checkbox', checked: perms[key] === true, enabled: perms[key] !== true,
    sublabel: perms[key] === true ? undefined : perms[key] === false ? 'Not allowed yet · click to allow' : 'Checking…',
    click: allow,
  });
  const brain = brains.find(([id]) => id === p.provider) ?? brains[0];
  return [
    ...(s.update ? [{ label: `Update to v${s.update.version}`, sublabel: s.update.headline || 'Click to download', click: a.update }, { type: 'separator' }] : []),

    { label: 'Shy is listening', type: 'checkbox', checked: s.listening, accelerator: s.talkShortcut, click: a.listen },
    { label: 'Type to Shy', click: a.type },
    ...(windows ? [
      { label: 'Windows voice typing: Win+H', enabled: false },
      { label: 'Desktop controls…', click: a.desktopHelp },
      { label: 'Clear screen overlay', click: a.clearOverlay },
    ] : [
      { label: 'Settings…', click: a.settings },
      { label: 'What can Shy do?', submenu: ASK.map((t) => ({ label: `"${t}"`, click: () => a.ask(t) })) },
    ]),
    { type: 'separator' },

    ...(s.track ? [{ label: `${s.track.name} · ${s.track.artist}`, submenu: [
      { label: s.track.playing ? 'Pause' : 'Play', click: () => a.music('playpause') },
      { label: 'Next', click: () => a.music('next') },
      { label: 'Previous', click: () => a.music('previous') },
    ] }] : []),
    ...(windows || s.linux ? [] : [s.micFixed
      ? { label: 'Mute my mic', sublabel: "This mic's level can't be changed", enabled: false }
      : { label: s.micMuted ? 'Unmute my mic' : 'Mute my mic', sublabel: s.micMuted ? 'Muted for every app' : undefined, accelerator: 'Alt+Shift+M', click: a.mic }]),
    s.focusEnds > now
      ? { label: 'Stop focus session', sublabel: `${mins(s.focusEnds - now)} min left`, click: () => a.focus(false) }
      : { label: 'Start a focus session', sublabel: '25 min, then a 5 min break', click: () => a.focus(true) },
    ...(s.linux ? [] : [tick(windows ? 'Keep PC awake while AI works' : 'Keep Mac awake while AI works', 'awake')]),
    { type: 'separator' },

    ...(s.linux ? [] : [{ label: windows ? 'Show under the island' : 'Show under the notch', submenu: [
      tick('AI coding sessions', 'sessions', 'Claude Code, Codex, Cursor, OpenCode, Copilot'),
      ...(windows ? [] : [tick('Meetings', 'meetings', 'With a camera check before calls'), tick("What's playing", 'music')]),
    ] }]),
    { label: 'Nudges and alerts', submenu: [
      ...(s.linux ? [] : [tick(windows ? 'Memory and disk warnings' : 'Battery, memory and disk warnings', 'health')]),
      tick('Drink water', 'water'),
      tick('Go to bed', 'bed', 'After midnight'),
      { label: 'Sound effects', type: 'checkbox', checked: !p.muted, click: () => a.toggle('muted') },
    ] },
    { label: `Shy's brain: ${brain[1]}`, submenu: [
      ...brains.map(([id, label, sublabel]) => ({ label, sublabel, type: 'radio', checked: p.provider === id, click: () => a.brain(id) })),
      { type: 'separator' },
      { label: 'Add an API key…', click: a.keys },
      { label: 'Model settings…', click: a.settings },
    ] },
    tick('Read replies out loud', 'speak', 'His voice starts a moment after the text'),
    ...(windows ? [
      { label: 'Microphone privacy settings', click: () => a.allow('microphone') },
      { label: 'Download Microsoft speech runtime dependency', click: a.speechRuntime },
    ] : s.linux ? [] :
      [{ label: 'Permissions', sublabel: known.length ? `${granted} of ${known.length} allowed` : undefined, submenu: [
      perm('Microphone', 'microphone', () => a.allow('microphone')),
      perm('Use your Mac (Accessibility)', 'accessibility', () => a.allow('accessibility')),
      perm('See your screen', 'screen', () => a.allow('screen')),
      perm('Camera (meeting check)', 'camera', () => a.allow('camera')),
    ] }]),
    { type: 'separator' },
    ...(windows ? [{ label: 'Reset island position', click: a.resetPosition }] : []),

    { label: 'Make Shy dance', click: a.dance },
    { label: 'Help and more', submenu: [
      ...(windows ? [
        { label: 'Install Claude Code hooks', click: () => a.hooks('install') },
        { label: 'Remove Claude Code hooks', click: () => a.hooks('uninstall') },
        { type: 'separator' },
      ] : []),
      { label: 'Website', click: () => a.open('https://rayanraxay.github.io/shy/') },
      { label: 'GitHub', click: () => a.open('https://github.com/rayanraxay/shy') },
      { label: 'Report a problem', click: a.report },
      { type: 'separator' },
      { label: 'Show the log', click: a.log },
      { label: 'Open the test lab', click: a.lab },
    ] },
    { type: 'separator' },
    { label: s.visible ? 'Hide Shy' : 'Show Shy', sublabel: s.visible ? (windows ? 'Show him again from the system tray' : 'The menu bar icon brings him back') : undefined, click: a.hide },
    { label: `Quit Shy (v${s.version})`, role: 'quit' },
  ];
}
