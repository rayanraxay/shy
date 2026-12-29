const api = window.bobSettings;
const $ = (id) => document.getElementById(id);

const PRESETS = [
  { id: 'gemini', name: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai/', model: 'gemini-3.5-flash-lite' },
  { id: 'gemini-live', name: 'Google Gemini Live', url: 'https://generativelanguage.googleapis.com/v1beta/openai/', model: 'gemini-4-live' },
  { id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', model: 'gpt-4.1' },
  { id: 'anthropic', name: 'Anthropic (Claude)', url: 'https://api.anthropic.com/v1/', model: 'claude-sonnet-5-5' },
  { id: 'openrouter', name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4.1' },
  { id: 'groq', name: 'Groq', url: 'https://api.groq.com/openai/v1', model: 'meta-llama/llama-4-scout-17b-16e-instruct' },
  { id: 'mistral', name: 'Mistral', url: 'https://api.mistral.ai/v1', model: 'mistral-medium-latest' },
  { id: 'together', name: 'Together AI', url: 'https://api.together.xyz/v1', model: 'Qwen/Qwen2.5-VL-72B-Instruct' },
  { id: 'xai', name: 'xAI Grok', url: 'https://api.x.ai/v1', model: 'grok-4' },
  { id: 'cerebras', name: 'Cerebras', url: 'https://api.cerebras.ai/v1', model: 'gpt-oss-120b' },
  { id: 'fireworks', name: 'Fireworks AI', url: 'https://api.fireworks.ai/inference/v1', model: 'accounts/fireworks/models/kimi-k2p6' },
  { id: 'deepseek', name: 'DeepSeek', url: 'https://api.deepseek.com/v1', model: 'deepseek-v4-flash' },
  { id: 'ollama', name: 'Ollama (local)', url: 'http://localhost:11434/v1', model: 'qwen3-vl:8b-instruct' },
  { id: 'lmstudio', name: 'LM Studio (local)', url: 'http://localhost:1234/v1', model: 'local-model' },
  { id: 'custom', name: 'Custom endpoint', url: '', model: '' },
];

let saved = null;

function setStatus(el, text, error = false) {
  if (typeof el === 'string') el = $(el);
  el.textContent = text || '';
  el.classList.toggle('error', Boolean(error));
}

function baseOf(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    let p = u.pathname.replace(/\/+$/, '');
    if (p.endsWith('/chat/completions')) p = p.slice(0, -'/chat/completions'.length);
    return `${u.origin}${p}`;
  } catch { return ''; }
}

function presetFor(savedProfile) {
  if (!savedProfile) return null;
  const base = baseOf(savedProfile.url);
  if (savedProfile.providerId === 'gemini-live') {
    return PRESETS.find(preset => preset.id === 'gemini-live');
  }
  return PRESETS.find((p) => p.url && baseOf(p.url) === base) || null;
}

function fillOptions(select, options, placeholder) {
  select.replaceChildren();
  if (placeholder) select.append(new Option(placeholder, ''));
  for (const [label, value] of options) select.append(new Option(label, value));
}

function updateKeyState() {
  const pill = $('keyPill');
  const hasSavedKey = Boolean(saved?.hasKey);
  const same = hasSavedKey && baseOf(saved.url) === baseOf($('url').value);
  if (hasSavedKey && same) {
    pill.textContent = 'saved key will be kept';
    pill.classList.remove('off');
    $('apiKey').placeholder = 'Saved key — leave blank to keep it';
  } else if (hasSavedKey) {
    pill.textContent = 'saved key is for another endpoint';
    pill.classList.add('off');
    $('apiKey').placeholder = 'Paste the API key for this provider';
  } else {
    pill.textContent = 'no key saved';
    pill.classList.add('off');
    $('apiKey').placeholder = 'Paste the API key (if the provider needs one)';
  }
  $('clearKeyRow').hidden = !hasSavedKey;
}

function applyPreset(id, keepValues = false) {
  const preset = PRESETS.find((p) => p.id === id) || PRESETS[PRESETS.length - 1];
  if (!keepValues) {
    if (id !== 'custom') { $('providerName').value = preset.name; $('url').value = preset.url; $('model').value = preset.model; }
    else { $('providerName').value = 'Custom endpoint'; if (!saved) { $('url').value = ''; $('model').value = ''; } }
  }
  fillModels(null);
  updateKeyState();
}

async function loadProviderState(keepModels = false) {
  const data = await api.read();
  saved = data.profile || null;
  const host = $('provider');
  if (!host.options.length) fillOptions(host, PRESETS.map((p) => [p.name, p.id]));
  const preset = presetFor(saved);
  if (saved) {
    host.value = preset ? preset.id : 'custom';
    $('providerName').value = saved.name || (preset ? preset.name : 'Custom endpoint');
    $('url').value = saved.url;
    $('model').value = saved.model;
    if (keepModels) updateModelPickerText();
    else fillModels(null);
  } else {
    host.value = 'gemini';
    applyPreset('gemini');
  }
  $('apiKey').value = '';
  $('clearKey').checked = false;
  updateKeyState();
  renderBrainChoices(data);
  return data;
}

let fetchedModels = null;
const modelPopup = $('modelPopup');
const modelFilter = $('modelFilter');
const modelResults = $('modelResults');
const modelPicker = $('modelSelect');

function updateModelPickerText() {
  const model = $('model').value.trim();
  $('modelSelectText').textContent = fetchedModels?.includes(model) ? model
    : fetchedModels?.length ? 'Choose from fetched models…' : fetchedModels ? 'No models returned' : 'Fetch models first…';
}

function fillModels(models) {
  if (modelPopup.matches(':popover-open')) modelPopup.hidePopover();
  fetchedModels = models;
  modelPicker.disabled = !models?.length;
  updateModelPickerText();
}

function positionModelPopup() {
  positionPickerPopup(modelPopup, modelPicker);
}

function positionPickerPopup(popup, picker, opening = false) {
  if (!opening && !popup.matches(':popover-open')) return;
  const anchor = picker.getBoundingClientRect();
  const gap = 5;
  const below = innerHeight - anchor.bottom - gap - 12;
  const above = anchor.top - gap - 12;
  const opensUp = below < 240 && above > below;
  const width = Math.min(innerWidth - 24, Math.max(300, anchor.width));
  popup.style.width = `${width}px`;
  popup.style.maxHeight = `${Math.max(0, Math.min(330, innerHeight * .55, opensUp ? above : below))}px`;
  popup.style.left = `${Math.max(12, Math.min(anchor.left, innerWidth - width - 12))}px`;
  popup.style.top = opensUp ? 'auto' : `${anchor.bottom + gap}px`;
  popup.style.bottom = opensUp ? `${innerHeight - anchor.top + gap}px` : 'auto';
}

function pickModel(id) {
  $('model').value = id;
  updateModelPickerText();
  modelPopup.hidePopover();
  modelPicker.focus();
}

function renderModelResults() {
  const query = modelFilter.value.trim().toLowerCase();
  const matches = (fetchedModels ?? []).filter(id => id.toLowerCase().includes(query));
  const selected = $('model').value.trim();
  modelResults.replaceChildren(...matches.map(id => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = id;
    if (id === selected) button.setAttribute('aria-current', 'true');
    button.addEventListener('click', () => pickModel(id));
    return button;
  }));
  if (!matches.length) {
    const empty = document.createElement('p');
    empty.setAttribute('role', 'status');
    empty.textContent = 'No matching models.';
    modelResults.append(empty);
  }
  modelResults.scrollTop = 0;
  positionModelPopup();
}

modelPopup.addEventListener('beforetoggle', event => {
  if (event.newState !== 'open') return;
  modelFilter.value = '';
  renderModelResults();
  positionPickerPopup(modelPopup, modelPicker, true);
});
modelPopup.addEventListener('toggle', event => {
  if (event.newState === 'open') modelFilter.focus({ preventScroll: true });
});
modelFilter.addEventListener('input', renderModelResults);
modelPopup.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    modelPopup.hidePopover();
    modelPicker.focus();
    return;
  }
  const buttons = Array.from(modelResults.querySelectorAll('button'));
  if (event.target === modelFilter && event.key === 'Enter' && buttons.length) {
    event.preventDefault();
    pickModel(buttons[0].textContent);
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const current = buttons.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? buttons[Math.min(buttons.length - 1, current + 1)] : buttons[current - 1];
    (next ?? modelFilter).focus();
  }
});
addEventListener('resize', positionModelPopup);
document.querySelector('main').addEventListener('scroll', positionModelPopup);

// ---- left sidebar tabs ----
for (const status of document.querySelectorAll('.status')) status.setAttribute('role', 'status');
const tabs = Array.from(document.querySelectorAll('.nav button'));
for (const button of tabs) {
  const panel = $(`tab-${button.dataset.tab}`);
  button.id = `nav-${button.dataset.tab}`;
  button.setAttribute('aria-controls', panel.id);
  button.setAttribute('role', 'tab');
  panel.setAttribute('role', 'tabpanel');
  panel.setAttribute('aria-labelledby', button.id);
  button.setAttribute('aria-selected', String(button.classList.contains('active')));
  button.tabIndex = button.classList.contains('active') ? 0 : -1;
  button.addEventListener('keydown', (event) => {
    const direction = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    const next = tabs[(tabs.indexOf(button) + direction + tabs.length) % tabs.length];
    next.focus();
    next.click();
  });
  button.addEventListener('click', () => {
    for (const popup of document.querySelectorAll('[popover]:popover-open')) popup.hidePopover();
    for (const b of tabs) {
      b.classList.toggle('active', b === button);
      b.setAttribute('aria-selected', String(b === button));
      b.tabIndex = b === button ? 0 : -1;
    }
    for (const section of document.querySelectorAll('.tab')) section.classList.toggle('active', section.id === `tab-${button.dataset.tab}`);
    const content = document.querySelector('.content');
    if (content) content.scrollTop = 0;
    if (button.dataset.tab === 'voice') loadMics(false);
    else if (micRaf) { stopMicTest(); setStatus('micStatus', ''); }
    if (button.dataset.tab === 'speech') { loadSpeechProvider(); refreshAsr(); }
    else cancelSpeakTest();
    if (button.dataset.tab === 'models' && !acpDetected) detectAgents();
    if (button.dataset.tab === 'models') refreshLocalModel();
  });
}

// ---- provider ----
$('provider').addEventListener('change', () => applyPreset($('provider').value));
$('url').addEventListener('input', () => { fillModels(null); updateKeyState(); });
$('model').addEventListener('input', updateModelPickerText);

$('fetchModels').addEventListener('click', async () => {
  const button = $('fetchModels');
  button.disabled = true;
  const request = { providerId: $('provider').value, url: $('url').value, apiKey: $('apiKey').value };
  setStatus('providerStatus', 'Fetching models…');
  try {
    const result = await api.models(request);
    if (request.providerId !== $('provider').value || request.url !== $('url').value) {
      setStatus('providerStatus', 'The provider changed. Fetch models for the new endpoint.');
      return;
    }
    if (result?.error) return setStatus('providerStatus', result.error, true);
    fillModels(result?.models || []);
    setStatus('providerStatus', `Found ${result?.models?.length || 0} models. Pick one from the list.`);
  } catch (error) { setStatus('providerStatus', String(error), true); }
  finally { button.disabled = false; }
});

$('testModel').addEventListener('click', async () => {
  const button = $('testModel');
  const model = $('model').value.trim();
  if (!model) return setStatus('providerStatus', 'Choose or type a model ID first.', true);
  $('model').value = model;
  button.disabled = true;
  setStatus('providerStatus', `Testing ${model}…`);
  try {
    const result = await api.testModel({ providerId: $('provider').value, url: $('url').value, model, apiKey: $('apiKey').value });
    if (result?.error) return setStatus('providerStatus', result.error, true);
    setStatus('providerStatus', `Model replied in ${(result.ms / 1000).toFixed(1)}s: ${result.reply}`);
  } catch (error) { setStatus('providerStatus', String(error), true); }
  finally { button.disabled = false; }
});

$('saveProvider').addEventListener('click', async () => {
  const url = $('url').value.trim();
  const model = $('model').value.trim();
  if (!url) return setStatus('saveStatus', 'Enter the endpoint URL.', true);
  if (!model) return setStatus('saveStatus', 'Enter or pick a model ID.', true);
  const button = $('saveProvider');
  button.disabled = true;
  setStatus('saveStatus', 'Saving…');
  try {
    const profile = {
      name: $('providerName').value.trim() || 'Provider', providerId: $('provider').value, url, model,
      apiKey: $('apiKey').value, clearKey: $('clearKey').checked,
      desktopOnly: true,
    };
    const result = await api.saveProvider(profile);
    if (result?.error) return setStatus('saveStatus', result.error, true);
    await loadProviderState(true);
    setStatus('saveStatus', result?.notice || 'Provider saved. Choose its role under Shy’s brain.');
  } catch (error) { setStatus('saveStatus', String(error), true); }
  finally { button.disabled = false; }
});

let savedAgent = null;
let acpDetected = false;
let acpBusy = false;
const agentPicker = $('acpAgent');
const acpModel = $('acpModel');
let agentExecutable = '';

function renderBrainChoices(data) {
  savedAgent = data.agent;
  const primary = $('primaryBrain');
  const fallback = $('fallbackBrain');
  const options = [];
  if (savedAgent) options.push([`${savedAgent.name} · Installed agent`, 'acp']);
  if (data.profile) options.push([`${data.profile.name} · API provider`, 'custom']);
  if (data.localInstalled) options.push(['Qwen3-VL 2B · Local model', 'local']);
  if (data.diveVisionInstalled) options.push(['Dive-Vision 0.8B · Local model', 'dive']);
  const existing = { claude: 'Claude', gemini: 'Gemini', local: 'Local API' }[data.provider];
  if (existing && !options.some(([, id]) => id === data.provider)) options.push([existing, data.provider]);
  fillOptions(primary, options, 'Choose the primary brain');
  primary.value = options.some(([, id]) => id === data.provider) ? data.provider : '';
  primary.disabled = false;
  function filterFallback(value) {
    const choices = options.filter(([, id]) => id !== primary.value && ['custom', 'acp', 'dive'].includes(id));
    fillOptions(fallback, [['None', 'none'], ...choices]);
    fallback.value = choices.some(([, id]) => id === value) ? value : 'none';
    fallback.disabled = choices.length === 0;
  }
  filterFallback(data.fallbackProvider);
  primary.onchange = () => filterFallback(fallback.value);
  $('saveBrainChoices').disabled = false;
  const role = data.provider === 'acp' ? 'Primary' : data.fallbackProvider === 'acp' ? 'Fallback' : 'Saved';
  $('acpActive').textContent = savedAgent ? `${savedAgent.name} · ${role}` : '';
}

let modelPoll;
let localModelInstalled = false;
async function refreshLocalModel(install = false) {
  clearTimeout(modelPoll);
  try {
    const state = await api.localModels(install);
    if (!state.model) throw new Error(state.error);
    const size = bytes => `${(bytes / 1e9).toFixed(1)} GB`;
    $('localModelFolder').value = state.folder;
    $('localModelCapacity').textContent = `${size(state.ram)} RAM (${size(state.freeRam)} available) · ${size(state.disk)} storage free on this drive`;
    $('getOllama').hidden = state.runtime;
    const button = $('installLocalModel');
    button.disabled = state.installing || state.installed || !state.runtime || state.ram < state.minimumRam || state.disk < state.minimumDisk;
    button.textContent = state.installed ? 'Installed' : state.installing ? 'Installing…' : 'Install model';
    setStatus('localModelStatus', state.error || state.progress || (state.installed ? 'Choose Qwen3-VL 2B under Primary brain.' : ''), Boolean(state.error));
    if (state.installed && !localModelInstalled) renderBrainChoices(await api.read());
    localModelInstalled = state.installed;
    if (state.installing) modelPoll = setTimeout(refreshLocalModel, 800);
  } catch (error) { setStatus('localModelStatus', error.message, true); }
}
$('installLocalModel').addEventListener('click', () => refreshLocalModel(true));
$('getOllama').addEventListener('click', () => api.openUrl('https://ollama.com/download'));
$('chooseLocalStorage').addEventListener('click', async () => {
  const result = await api.dataFolder();
  if (result?.error) setStatus('localModelStatus', result.error, true);
});

let diveVisionPoll;
let diveVisionBusy = false;
let diveVisionInstalled;
async function refreshDiveVision(action) {
  if (diveVisionBusy) return;
  diveVisionBusy = true;
  clearTimeout(diveVisionPoll);
  const choose = $('chooseDiveVisionFolder');
  const install = $('installDiveVision');
  const enable = $('enableDiveVision');
  choose.disabled = install.disabled = enable.disabled = true;
  try {
    const state = await api.diveVision(action);
    $('diveVisionSection').hidden = !state.supported;
    if (!state.supported) return;
    $('diveVisionFolder').value = state.folder ?? '';
    choose.disabled = state.installing;
    install.disabled = state.installing || state.installed || !state.folder;
    install.textContent = state.installed ? 'Installed' : state.installing ? 'Downloading…' : 'Download model';
    enable.disabled = !state.installed || state.installing;
    enable.checked = state.enabled;
    const free = Number.isFinite(state.free) ? `${(state.free / 1e9).toFixed(1)} GB free` : '';
    const installed = state.installed ? 'Model and llama.cpp installed' : '';
    setStatus('diveVisionStatus', state.error || (state.installing ? state.status : installed) || free, Boolean(state.error));
    if (diveVisionInstalled !== undefined && diveVisionInstalled !== state.installed) renderBrainChoices(await api.read());
    diveVisionInstalled = state.installed;
    if (state.installing) diveVisionPoll = setTimeout(refreshDiveVision, 800);
  } catch (error) {
    setStatus('diveVisionStatus', error.message, true);
    choose.disabled = false;
  } finally {
    diveVisionBusy = false;
  }
}
$('chooseDiveVisionFolder').addEventListener('click', () => refreshDiveVision('choose'));
$('installDiveVision').addEventListener('click', () => refreshDiveVision('install'));
$('enableDiveVision').addEventListener('change', event => refreshDiveVision(event.target.checked ? 'enable' : 'disable'));
void refreshDiveVision();

$('saveBrainChoices').addEventListener('click', async () => {
  const button = $('saveBrainChoices');
  button.disabled = true;
  try {
    const result = await api.saveBrainChoices({ primary: $('primaryBrain').value, fallback: $('fallbackBrain').value });
    if (result.error) throw new Error(result.error);
    const data = await api.read();
    renderBrainChoices(data);
    setStatus('brainChoicesStatus', result.active ? 'Brain choices applied.' : 'Saved; waiting for Shy’s model service.');
  } catch (error) { setStatus('brainChoicesStatus', error.message, true); }
  finally { button.disabled = false; }
});
function resetAgentModels() {
  agentExecutable = savedAgent?.agentId === agentPicker.value ? savedAgent.executable ?? '' : '';
  const savedModel = savedAgent?.agentId === agentPicker.value ? savedAgent.model : '';
  fillOptions(acpModel, savedModel ? [[savedModel, savedModel]] : [], 'Agent default');
  acpModel.value = savedModel;
}

function renderAgentModel() {
  $('acpModelPickerText').textContent = acpModel.selectedOptions[0]?.textContent ?? 'Agent default';
  $('acpModelAutomatic').firstElementChild.textContent = acpModel.options[0].textContent;
}

function refreshAgentButtons() {
  const noAgent = !agentPicker.value;
  $('acpBrowse').disabled = acpBusy || noAgent;
  $('acpResetPath').disabled = acpBusy || !agentExecutable;
  $('acpPath').textContent = agentExecutable || 'Using the executable on PATH.';
  $('acpDetect').disabled = acpBusy;
  agentPicker.disabled = acpBusy || !Array.from(agentPicker.options).some(option => option.value && !option.disabled);
  $('acpModelPicker').disabled = acpBusy || noAgent || acpModel.options.length < 2;
  renderAgentModel();
  for (const id of ['acpLoad', 'acpTest', 'acpTestVision', 'acpUse']) $(id).disabled = acpBusy || noAgent;
}

async function agentAction(message, run) {
  if (acpBusy) return;
  acpBusy = true;
  refreshAgentButtons();
  setStatus('acpStatus', message);
  try { await run({ agentId: agentPicker.value, model: acpModel.value, executable: agentExecutable }); }
  catch (error) { setStatus('acpStatus', error.message, true); }
  finally { acpBusy = false; refreshAgentButtons(); }
}

function detectAgents() {
  return agentAction('Checking installed agents…', async ({ agentId }) => {
    const result = await api.acpAgents(true);
    if (result.error) throw new Error(result.error);
    const available = result.agents.filter(agent => agent.available);
    fillOptions(agentPicker, available.map(agent => [agent.version ? `${agent.name} · ${agent.version}` : agent.name, agent.id]),
      available.length ? 'Choose an agent' : 'No working agents found');
    for (const agent of result.agents.filter(agent => !agent.available)) {
      const option = new Option(`${agent.name} · could not start`, agent.id);
      option.disabled = false;
      agentPicker.append(option);
    }
    agentPicker.value = [agentId, savedAgent?.agentId, available[0]?.id, result.agents[0]?.id]
      .find(id => result.agents.some(agent => agent.id === id)) ?? '';
    if (agentId !== agentPicker.value || !acpDetected) resetAgentModels();
    acpDetected = true;
    setStatus('acpStatus', available.length ? '' : 'Install an ACP-compatible CLI, then detect agents again.');
  });
}

agentPicker.addEventListener('change', () => {
  resetAgentModels();
  refreshAgentButtons();
  setStatus('acpStatus', '');
});
acpModel.addEventListener('change', renderAgentModel);
$('acpDetect').addEventListener('click', detectAgents);
$('acpBrowse').addEventListener('click', () => agentAction('Choose the agent executable…', async () => {
  const { executable } = await api.acpExecutable();
  if (executable) {
    agentExecutable = executable;
    fillOptions(acpModel, [], 'Agent default');
  }
  setStatus('acpStatus', executable ? 'Load models to check this executable, then save the agent.' : '');
}));
$('acpResetPath').addEventListener('click', () => {
  agentExecutable = '';
  fillOptions(acpModel, [], 'Agent default');
  refreshAgentButtons();
  setStatus('acpStatus', 'Save the agent to use the executable on PATH.');
});
$('acpLoad').addEventListener('click', () => agentAction('Loading models…', async request => {
  const result = await api.acpModels(request);
  if (result.error) throw new Error(result.error);
  const label = result.current ? `Agent default (${result.current})` : 'Agent default';
  fillOptions(acpModel, result.models.map(model => [model.name, model.value]), label);
  acpModel.value = result.models.some(model => model.value === request.model) ? request.model : '';
  setStatus('acpStatus', result.models.length ? `Found ${result.models.length} models.` : 'This agent uses its default model.');
}));
$('acpTest').addEventListener('click', () => agentAction('Testing the agent…', async request => {
  const result = await api.acpTest(request);
  if (result.error) throw new Error(result.error);
  setStatus('acpStatus', `Agent replied in ${(result.ms / 1000).toFixed(1)}s: ${result.reply}`);
}));
$('acpTestVision').addEventListener('click', () => agentAction('Testing the model with a sample image…', async request => {
  const result = await api.acpTest({ ...request, vision: true });
  if (result.error) throw new Error(result.error);
  setStatus('acpStatus', 'Vision test passed. This model read the sample image.');
}));
$('acpUse').addEventListener('click', () => agentAction('Saving…', async request => {
  const result = await api.acpSave({ ...request, profileOnly: true });
  if (result.error) throw new Error(result.error);
  renderBrainChoices(await api.read());
  setStatus('acpStatus', `${result.profile.name} saved. Choose its role under Shy’s brain.`);
}));

// ---- voice transcription models (Whisper, like Handy) ----
let asrStateCache = null;
let asrDownload = null;

function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v >= 1073741824) return `${(v / 1073741824).toFixed(2)} GB`;
  if (v >= 1048576) return `${(v / 1048576).toFixed(1)} MB`;
  if (v >= 1024) return `${Math.round(v / 1024)} KB`;
  return `${v} B`;
}

function fmtSpeed(bytesPerSec) {
  const v = Number(bytesPerSec) || 0;
  if (v <= 0) return '0 MB/s';
  if (v >= 1048576) return `${(v / 1048576).toFixed(1)} MB/s`;
  return `${Math.max(1, Math.round(v / 1024))} KB/s`;
}

function modelMetaText(model) {
  const dl = model.downloading;
  if (dl) {
    const total = Number(dl.total) || 0;
    const pct = total > 0 ? Math.min(100, Math.round((dl.received / total) * 100)) : 0;
    return `${fmtBytes(dl.received)} / ${total ? fmtBytes(total) : model.size} downloaded - ${fmtSpeed(dl.speed)} - ${pct}%`;
  }
  const parts = [model.installed ? (model.installedBytes ? fmtBytes(model.installedBytes) : model.size) : model.size];
  if (model.speed) parts.push(`Speed: ${model.speed}`);
  if (model.lang) parts.push(model.lang);
  if (model.installed) parts.push('Downloaded');
  else if (model.partialBytes > 0) parts.push(`${fmtBytes(model.partialBytes)} downloaded - paused`);
  else parts.push('Not downloaded');
  return parts.join(' - ');
}

function applyAsrProgress(progress) {
  if (!asrDownload || progress.id !== asrDownload.id) return;
  asrDownload.received = progress.received;
  asrDownload.total = progress.total;
  if (typeof progress.speed === 'number') asrDownload.speed = progress.speed;
  const total = Number(progress.total) || 0;
  const pct = total > 0 ? Math.min(100, Math.round((progress.received / total) * 100)) : 0;
  asrDownload.pct = pct;
  if (asrDownload.bar && asrDownload.bar.isConnected) asrDownload.bar.style.width = `${Math.max(2, pct)}%`;
  if (asrDownload.meta && asrDownload.meta.isConnected) {
    asrDownload.meta.textContent = `${fmtBytes(progress.received)} / ${total ? fmtBytes(total) : asrDownload.model.size} downloaded - ${fmtSpeed(asrDownload.speed)} - ${pct}%`;
  }
  if (asrDownload.button && asrDownload.button.isConnected) asrDownload.button.textContent = `Downloading ${pct}%`;
  setStatus('asrStatus', `Downloading ${asrDownload.model.name} - ${fmtBytes(progress.received)} / ${total ? fmtBytes(total) : asrDownload.model.size} (${pct}%) - ${fmtSpeed(asrDownload.speed)}`);
}

api.onAsrProgress(applyAsrProgress);

function asrMatches(model, query) {
  if (!query) return true;
  const hay = `${model.name} ${model.desc} ${model.size} ${model.speed || ''} ${model.lang || ''} ${model.badge || ''} ${model.id} ${model.bundled ? 'bundled built-in' : ''} ${model.installed ? 'downloaded installed' : 'not downloaded'}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => hay.includes(word));
}

function renderAsr(state) {
  if (!state) return;
  asrStateCache = state;
  const activeEntry = (state.models || []).find((m) => m.active);
  $('asrActive').textContent = activeEntry ? activeEntry.name : (state.active || 'none');
  $('asrCli').textContent = state.cliReady ? '' : api.platform === 'win32' ? 'Whisper engine missing from the Shy install'
    : 'For local speech, install whisper-cli from whisper.cpp and reopen Shy. You can also choose a transcription provider.';
  $('asrStore').textContent = state.modelsDir ? `Saved in ${state.modelsDir}` : '';
  const box = $('asrModels');
  box.replaceChildren();
  const all = state.models || [];
  const query = ($('asrSearch')?.value || '').trim();
  const shown = all.filter((model) => asrMatches(model, query));
  if ($('asrCount')) $('asrCount').textContent = query ? `${shown.length} of ${all.length} models` : `${all.length} models`;
  if (!shown.length) {
    const empty = document.createElement('small');
    empty.textContent = 'No models match your search. Try "large", "turbo", "english", "fast" or "quantized".';
    box.append(empty);
    return;
  }
  for (const model of shown) {
    const row = document.createElement('div');
    row.className = `asr-item${model.active ? ' active' : ''}`;
    row.dataset.id = model.id;

    const info = document.createElement('div');
    info.className = 'info';
    const name = document.createElement('div');
    name.className = 'name';
    const title = document.createElement('span');
    title.textContent = model.name;
    name.append(title);
    if (model.active) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = 'Active';
      name.append(tag);
    }
    if (model.badge) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = model.badge;
      name.append(badge);
    }
    const meta = document.createElement('small');
    meta.className = 'meta';
    meta.textContent = modelMetaText(model);
    name.append(meta);
    const desc = document.createElement('div');
    desc.className = 'desc';
    desc.textContent = model.desc;
    info.append(name, desc);
    row.append(info);

    const actions = document.createElement('div');
    actions.className = 'actions';
    let progressWrap = null;
    let progressBar = null;
    const downloadingNow = Boolean(model.downloading);
    if (model.url && !model.installed) {
      const download = document.createElement('button');
      download.type = 'button';
      download.className = 'ghost';
      if (downloadingNow) {
        const dl = model.downloading;
        const pct = dl.total > 0 ? Math.min(100, Math.round((dl.received / dl.total) * 100)) : 0;
        download.textContent = `Downloading ${pct}%`;
        download.disabled = true;
      } else {
        download.textContent = model.partialBytes > 0 ? 'Resume' : 'Download';
      }
      download.addEventListener('click', () => downloadAsr(model, row, download, meta, actions));
      actions.append(download);
      if (downloadingNow || (asrDownload && asrDownload.id === model.id)) {
        progressWrap = document.createElement('div');
        progressWrap.className = 'progress on';
        progressBar = document.createElement('i');
        const current = model.downloading || asrDownload;
        const pct = current && current.total > 0 ? Math.min(100, Math.round((current.received / current.total) * 100)) : 2;
        progressBar.style.width = `${Math.max(2, pct)}%`;
        progressWrap.append(progressBar);
      }
    }
    const note = document.createElement('div');
    note.className = 'row-note status';
    note.hidden = true;
    if (model.installed) {
      if (!model.active) {
        const use = document.createElement('button');
        use.type = 'button';
        use.className = 'primary';
        use.textContent = 'Use';
        use.addEventListener('click', () => useAsr(model.id));
        actions.append(use);
      }
      const test = document.createElement('button');
      test.type = 'button';
      test.className = 'ghost';
      test.textContent = 'Test';
      test.title = 'Record your voice and transcribe it with this model';
      test.addEventListener('click', () => toggleSpeakTest(model, row, test, note));
      actions.append(test);
      if (!model.bundled) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'ghost';
        remove.textContent = 'Remove';
        remove.addEventListener('click', () => removeAsr(model));
        actions.append(remove);
      }
    }
    row.append(actions, note);
    if (progressWrap) row.append(progressWrap);
    if (downloadingNow || (asrDownload && asrDownload.id === model.id)) {
      const existing = asrDownload && asrDownload.id === model.id ? asrDownload : null;
      const source = existing || model.downloading;
      asrDownload = {
        id: model.id, row, meta, model,
        bar: progressBar,
        button: actions.querySelector('button.ghost'),
        received: source.received || 0, total: source.total || 0, speed: source.speed || 0,
        pct: source.total > 0 ? Math.min(100, Math.round((source.received / source.total) * 100)) : 0,
      };
    }
    box.append(row);
  }
}

async function refreshAsr() {
  try {
    const state = await api.asrState();
    renderAsr(state);
    return state;
  } catch (error) { setStatus('asrStatus', String(error), true); return null; }
}

async function downloadAsr(model, row, button, meta, actions) {
  if (asrDownload) return setStatus('asrStatus', 'Wait for the current download to finish.', true);
  button.disabled = true;
  button.textContent = 'Downloading 0%';
  meta.textContent = `Starting download - ${model.size}`;
  const wrap = document.createElement('div');
  wrap.className = 'progress on';
  const bar = document.createElement('i');
  bar.style.width = '2%';
  wrap.append(bar);
  row.append(wrap);
  asrDownload = { id: model.id, row, bar, meta, button, model, received: 0, total: 0, speed: 0, pct: 0 };
  setStatus('asrStatus', `Downloading ${model.name}...`);
  try {
    const result = await api.asrDownload(model.id);
    if (!result?.ok) {
      wrap.remove();
      button.disabled = false;
      button.textContent = 'Resume';
      setStatus('asrStatus', result?.error || 'Download failed.', true);
      asrDownload = null;
      await refreshAsr();
      return;
    }
    asrDownload = null;
    setStatus('asrStatus', `Downloaded ${model.name}. Press Use to make it the active transcription model.`);
    await refreshAsr();
  } catch (error) {
    wrap.remove();
    button.disabled = false;
    button.textContent = 'Resume';
    setStatus('asrStatus', String(error), true);
    asrDownload = null;
    await refreshAsr();
  }
}

async function useAsr(id) {
  try {
    const result = await api.asrUse(id);
    if (!result?.ok) return setStatus('asrStatus', result?.error || 'Could not select that model.', true);
    renderAsr(result.state);
    setStatus('asrStatus', 'Saved. Shy will use this model whenever it transcribes locally.');
  } catch (error) { setStatus('asrStatus', String(error), true); }
}

async function removeAsr(model) {
  if (!window.confirm(`Remove ${model.name} from your models folder?`)) return;
  try {
    const result = await api.asrRemove(model.id);
    if (!result?.ok) return setStatus('asrStatus', result?.error || 'Could not remove that model.', true);
    renderAsr(result.state);
    setStatus('asrStatus', `Removed ${model.name}.`);
  } catch (error) { setStatus('asrStatus', String(error), true); }
}

$('asrSearch').addEventListener('input', () => { if (asrStateCache) renderAsr(asrStateCache); });

let savedSpeech;
let loadingSpeech = false;
let speechFetchedModels = null;
let speechFetchSignature = '';
let fetchingSpeechModels = false;
const speechModelPopup = $('speechModelPopup');
const speechModelFilter = $('speechModelFilter');
const speechModelResults = $('speechModelResults');
const speechModelPicker = $('speechModelSelect');

function updateSpeechModelPickerText() {
  const model = $('speechModel').value.trim();
  $('speechModelSelectText').textContent = speechFetchedModels?.includes(model) ? model
    : speechFetchedModels?.length ? 'Choose from fetched models…'
    : speechFetchedModels ? 'No models returned' : 'Fetch models first…';
}

function fillSpeechModels(models) {
  if (speechModelPopup.matches(':popover-open')) speechModelPopup.hidePopover();
  speechFetchedModels = models;
  speechModelPicker.disabled = !models?.length;
  updateSpeechModelPickerText();
}

function positionSpeechPopup() {
  positionPickerPopup(speechModelPopup, speechModelPicker);
}

function pickSpeechModel(id) {
  $('speechModel').value = id;
  updateSpeechModelPickerText();
  speechModelPopup.hidePopover();
  speechModelPicker.focus();
}

function renderSpeechModelResults() {
  const query = speechModelFilter.value.trim().toLowerCase();
  const matches = (speechFetchedModels ?? []).filter(id => id.toLowerCase().includes(query));
  const selected = $('speechModel').value.trim();
  speechModelResults.replaceChildren(...matches.map(id => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = id;
    if (id === selected) button.setAttribute('aria-current', 'true');
    button.addEventListener('click', () => pickSpeechModel(id));
    return button;
  }));
  if (!matches.length) {
    const empty = document.createElement('p');
    empty.setAttribute('role', 'status');
    empty.textContent = 'No matching models.';
    speechModelResults.append(empty);
  }
  speechModelResults.scrollTop = 0;
  positionSpeechPopup();
}

speechModelPopup.addEventListener('beforetoggle', event => {
  if (event.newState !== 'open') return;
  speechModelFilter.value = '';
  renderSpeechModelResults();
  positionPickerPopup(speechModelPopup, speechModelPicker, true);
});
speechModelPopup.addEventListener('toggle', event => {
  if (event.newState === 'open') speechModelFilter.focus({ preventScroll: true });
});
speechModelFilter.addEventListener('input', renderSpeechModelResults);
speechModelPopup.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    speechModelPopup.hidePopover();
    speechModelPicker.focus();
    return;
  }
  const buttons = Array.from(speechModelResults.querySelectorAll('button'));
  if (event.target === speechModelFilter && event.key === 'Enter' && buttons.length) {
    event.preventDefault();
    pickSpeechModel(buttons[0].textContent);
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const current = buttons.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? buttons[Math.min(buttons.length - 1, current + 1)] : buttons[current - 1];
    (next ?? speechModelFilter).focus();
  }
});
addEventListener('resize', positionSpeechPopup);
document.querySelector('main').addEventListener('scroll', positionSpeechPopup);
$('speechModel').addEventListener('input', updateSpeechModelPickerText);
$('speechUrl').addEventListener('input', () => {
  speechFetchSignature = '';
  fillSpeechModels(null);
  setStatus('speechStatus', '');
});

function showSpeechForm() {
  const provider = $('speechProvider').value;
  const groq = provider === 'groq';
  const openai = provider === 'openai';
  const endpoint = savedSpeech?.providers.find(entry => entry.id === provider);
  $('groqFields').hidden = provider === 'local';
  $('speechUrl').value = endpoint?.url ?? '';
  $('speechModel').value = endpoint?.model ?? '';
  const signature = `${provider}|${$('speechUrl').value.trim()}`;
  if (signature !== speechFetchSignature) {
    speechFetchSignature = signature;
    fillSpeechModels(null);
  } else updateSpeechModelPickerText();
  $('speechKey').value = '';
  $('speechKey').placeholder = endpoint?.hasKey ? 'Key saved for this URL · enter only to replace' : endpoint?.requiresKey ? 'Enter API key' : 'Optional';
  $('groqKeys').hidden = !groq;
  $('openaiKeys').hidden = !openai;
  $('forgetGroqKey').hidden = !endpoint?.hasKey;
  $('fetchSpeechModels').hidden = provider === 'local';
  $('fetchSpeechModels').disabled = provider === 'local' || fetchingSpeechModels;
  if (provider !== 'local') cancelSpeakTest();
  $('saveSpeech').textContent = provider === 'local' ? 'Use local Whisper' : 'Save provider';
}

function renderSpeechProvider(state, initial = false) {
  savedSpeech = state;
  fillOptions($('speechProvider'), [['Local Whisper · on this PC', 'local'], ...state.providers.map(entry => [entry.name, entry.id])]);
  $('speechProvider').value = state.provider;
  $('groqLanguage').value = state.language;
  const active = state.providers.find(entry => entry.id === state.provider);
  $('speechActive').textContent = active ? `In use: ${active.name} · ${active.model}` : 'In use: Local Whisper';
  showSpeechForm();
  if (initial) {
    renderCleanup(state.cleanup, state.customCleanup);
    renderVoiceExtras(state);
  }
  else showCleanupKey(state.cleanup);
}

async function loadSpeechProvider() {
  if (savedSpeech || loadingSpeech) return;
  loadingSpeech = true;
  try {
    const result = await api.speechGet();
    if (result.error) throw new Error(result.error);
    renderSpeechProvider(result, true);
    $('speechProvider').disabled = $('saveSpeech').disabled = false;
  } catch (error) { setStatus('speechStatus', error.message, true); }
  finally { loadingSpeech = false; }
}

async function saveSpeechProvider(forgetKey = false) {
  if ($('saveSpeech').disabled) return;
  const selected = $('speechProvider').value;
  const provider = forgetKey ? 'local' : selected;
  const fields = ['speechProvider', 'speechUrl', 'speechModel', 'groqLanguage', 'speechKey', 'saveSpeech', 'forgetGroqKey', 'fetchSpeechModels'].map($);
  fields.forEach(field => { field.disabled = true; });
  setStatus('speechStatus', 'Saving…');
  try {
    const result = await api.speechSave({
      provider, url: $('speechUrl').value, model: $('speechModel').value, language: $('groqLanguage').value,
      apiKey: $('speechKey').value,
      forgetKey: forgetKey ? selected : undefined,
    });
    if (result.error) throw new Error(result.error);
    renderSpeechProvider(result);
    if (provider === 'custom') renderVoiceEndpoint('customSpeech', result.customSpeech);
    setStatus('speechStatus', forgetKey ? 'Saved key removed.'
      : provider !== 'local' ? 'Saved. Shy will try this endpoint on the next voice clip.'
      : 'Saved. Shy is using local Whisper.');
  } catch (error) { setStatus('speechStatus', error.message, true); }
  finally {
    fields.forEach(field => { field.disabled = false; });
    $('fetchSpeechModels').disabled = $('speechProvider').value === 'local' || fetchingSpeechModels;
    $('fetchSpeechModels').hidden = $('speechProvider').value === 'local';
  }
}

$('fetchSpeechModels').addEventListener('click', async () => {
  const button = $('fetchSpeechModels');
  if (fetchingSpeechModels) return;
  const provider = $('speechProvider').value;
  const request = { providerId: provider, url: $('speechUrl').value.trim(), apiKey: $('speechKey').value };
  fetchingSpeechModels = true;
  button.disabled = true;
  setStatus('speechStatus', 'Fetching models…');
  try {
    const result = await api.speechModels(request);
    if (provider !== $('speechProvider').value || request.url !== $('speechUrl').value.trim()) {
      setStatus('speechStatus', 'The provider or URL changed. Fetch models again.', true);
      return;
    }
    if (result?.error) return setStatus('speechStatus', result.error, true);
    const models = Array.isArray(result?.models) ? result.models : [];
    speechFetchSignature = `${provider}|${request.url}`;
    fillSpeechModels(models);
    setStatus('speechStatus', models.length ? `Found ${models.length} transcription models. Choose one from the list.`
      : 'No transcription models were listed. Enter the model ID manually.', !models.length);
  } catch (error) { setStatus('speechStatus', String(error), true); }
  finally {
    fetchingSpeechModels = false;
    button.disabled = $('speechProvider').value === 'local';
  }
});

$('speechProvider').addEventListener('change', () => {
  showSpeechForm();
  setStatus('speechStatus', '');
});
$('speechForm').addEventListener('submit', event => { event.preventDefault(); saveSpeechProvider(); });
$('forgetGroqKey').addEventListener('click', () => saveSpeechProvider(true));
$('groqKeys').addEventListener('click', () => api.openUrl('https://console.groq.com/keys'));
$('openaiKeys').addEventListener('click', () => api.openUrl('https://platform.openai.com/api-keys'));

const cleanupFields = ['cleanupEnabled', 'cleanupProvider', 'cleanupModel', 'cleanupFallback', 'cleanupVision', 'cleanupKey',
  'customCleanupUrl', 'customCleanupModel', 'customCleanupKey', 'customCleanupClear', 'saveCleanup', 'reuseSpeechKey'].map($);

function showCleanupKey(state) {
  $('cleanupKey').placeholder = state.hasKey ? 'Key saved · enter only to replace'
    : state.canReuseKey ? 'Uses the saved speech key' : 'Paste a key or save one above';
  $('reuseSpeechKey').hidden = !state.hasKey;
  $('cleanupActive').textContent = !state.enabled ? 'Off'
    : state.provider === 'custom' ? 'On · Custom API' : state.provider === 'local' ? 'On · Local'
    : state.hasKey || state.canReuseKey ? 'On · Groq' : 'On · key needed';
  updateCleanupFields(state);
}

function updateCleanupFields(state) {
  const provider = $('cleanupProvider').value;
  const groq = provider === 'groq';
  $('groqCleanupModels').hidden = $('groqCleanupKeyRow').hidden = !groq;
  $('reuseSpeechKey').hidden = !groq || !state?.hasKey;
  $('cleanupVisionLabel').textContent = groq ? 'Vision context model' : 'Screen context';
  const vision = $('cleanupVision').options[1];
  if (vision && state) vision.textContent = groq ? state.visionModel : 'Use the chosen provider’s model';
  $('cleanupEndpointBox').hidden = provider === 'local';
  $('cleanupEndpointTitle').textContent = groq ? 'Custom cleanup fallback' : 'Custom cleanup connection';
  if (provider === 'custom') $('cleanupEndpointBox').open = true;
}

function renderCleanup(state, endpoint) {
  savedSpeech.cleanup = state;
  savedSpeech.customCleanup = endpoint;
  renderVoiceEndpoint('customCleanup', endpoint);
  $('cleanupEnabled').checked = state.enabled;
  $('cleanupProvider').value = state.provider;
  $('cleanupKey').value = '';
  for (const [id, models, value] of [
    ['cleanupModel', state.models, state.model],
    ['cleanupFallback', ['', ...state.models], state.fallback],
    ['cleanupVision', ['', state.visionModel], state.vision],
  ]) {
    const field = $(id);
    field.replaceChildren(...models.map(model => new Option(model || 'None', model)));
    field.value = value;
  }
  showCleanupKey(state);
  cleanupFields.forEach(field => { field.disabled = false; });
}

async function saveCleanup(reuseSpeechKey = false) {
  if ($('saveCleanup').disabled) return;
  const request = {
    enabled: $('cleanupEnabled').checked, provider: $('cleanupProvider').value,
    model: $('cleanupModel').value, fallback: $('cleanupFallback').value,
    vision: $('cleanupVision').value, apiKey: reuseSpeechKey || $('cleanupProvider').value !== 'groq' ? '' : $('cleanupKey').value, reuseSpeechKey,
  };
  if (!reuseSpeechKey && request.provider !== 'local') request.customCleanup = readVoiceEndpoint('customCleanup');
  cleanupFields.forEach(field => { field.disabled = true; });
  setStatus('cleanupStatus', request.enabled && request.provider === 'groq' ? 'Verifying the key and models…' : 'Saving…');
  try {
    const result = await api.cleanupSave(request);
    if (result.error) throw new Error(result.error);
    renderCleanup(result.cleanup, result.customCleanup);
    const saved = result.cleanup.enabled ? 'Saved. Text cleanup is ready.' : 'Saved. Text cleanup is off.';
    const unavailable = result.unavailable?.length ? ` Groq doesn’t list the selected ${result.unavailable.join(' or ')} for this key, so Shy left those options off.` : '';
    setStatus('cleanupStatus', saved + unavailable);
  } catch (error) { setStatus('cleanupStatus', error.message, true); }
  finally { cleanupFields.forEach(field => { field.disabled = false; }); }
}

$('cleanupForm').addEventListener('submit', event => { event.preventDefault(); saveCleanup(); });
$('reuseSpeechKey').addEventListener('click', () => saveCleanup(true));
$('cleanupProvider').addEventListener('change', () => {
  updateCleanupFields(savedSpeech?.cleanup);
});

const promptFields = ['outputLanguage', 'vocabulary', 'cleanupPrompt', 'contextPrompt'];

function renderVoiceEndpoint(field, saved) {
  $(`${field}Url`).value = saved.url;
  $(`${field}Model`).value = saved.model;
  const key = $(`${field}Key`);
  key.value = '';
  key.placeholder = saved.hasKey ? 'Key saved · enter only to replace' : 'Leave blank if not required';
  $(`${field}Clear`).checked = false;
  $(`${field}ClearRow`).hidden = !saved.hasKey;
}

function readVoiceEndpoint(field) {
  return {
    url: $(`${field}Url`).value, model: $(`${field}Model`).value,
    apiKey: $(`${field}Key`).value, clearKey: $(`${field}Clear`).checked,
  };
}

function renderVoiceExtras(state, section) {
  if (section !== 'prompts') {
    renderVoiceEndpoint('customSpeech', state.customSpeech);
    $('saveCustomVoice').disabled = false;
  }
  if (section !== 'endpoints') {
    for (const field of promptFields) $(field).value = state.prompts[field];
    $('cleanupPromptDefault').textContent = state.defaults.cleanupPrompt;
    $('contextPromptDefault').textContent = state.defaults.contextPrompt;
    $('saveVoicePrompts').disabled = false;
  }
}

async function saveVoiceExtras(event, section) {
  event.preventDefault();
  const endpoints = section === 'endpoints';
  const button = $(endpoints ? 'saveCustomVoice' : 'saveVoicePrompts');
  const status = endpoints ? 'customVoiceStatus' : 'voicePromptsStatus';
  if (button.disabled) return;
  const values = endpoints ? { customSpeech: readVoiceEndpoint('customSpeech') }
    : { prompts: Object.fromEntries(promptFields.map(field => [field, $(field).value])) };
  button.disabled = true;
  try {
    const result = await api.speechExtrasSave(values);
    if (result.error) throw new Error(result.error);
    savedSpeech = result;
    renderVoiceExtras(result, section);
    if (endpoints && result.provider === 'custom') renderSpeechProvider(result);
    else if (endpoints && $('speechProvider').value === 'custom') showSpeechForm();
    setStatus(status, endpoints ? 'Custom speech endpoint saved.' : 'Prompts saved.');
  } catch (error) { setStatus(status, error.message, true); }
  finally { button.disabled = false; }
}

$('customVoiceForm').addEventListener('submit', event => saveVoiceExtras(event, 'endpoints'));
$('voicePromptsForm').addEventListener('submit', event => saveVoiceExtras(event, 'prompts'));
$('resetVoicePrompts').addEventListener('click', () => {
  $('cleanupPrompt').value = $('contextPrompt').value = '';
  setStatus('voicePromptsStatus', 'Default prompts restored. Save to apply.');
});

// ---- voice & microphone ----
$('voiceSpeak').addEventListener('change', async () => {
  await api.voiceSet({ speak: $('voiceSpeak').checked });
  setStatus('voiceStatus', $('voiceSpeak').checked ? 'Replies will be read out loud.' : 'Reading replies out loud is off.');
});
$('voiceMuted').addEventListener('change', async () => {
  await api.voiceSet({ muted: $('voiceMuted').checked });
  setStatus('voiceStatus', $('voiceMuted').checked ? 'Notification sounds muted.' : 'Notification sounds on.');
});

// ---- voice input settings: enable/disable the mic + how long Shy waits after you stop speaking ----
let voiceCfg = { enabled: true, waitMs: 1600, micLabel: '', allowPlaybackCommands: false, replyLanguage:'auto', speakingVoice:'auto', requireWakeWord:false };
function setupSearchPicker(prefix, selectId, description, pinnedValue = 'auto') {
const voicePicker = $(`${prefix}Picker`);
const voicePopup = $(`${prefix}Popup`);
const voiceFilter = $(`${prefix}Filter`);
const voiceResults = $(`${prefix}Results`);
const speakingVoice = $(selectId);
const automaticVoice = $(`${prefix}Automatic`).querySelector('button');
const positionVoicePopup = () => positionPickerPopup(voicePopup, voicePicker);

function renderVoiceResults() {
  const words = voiceFilter.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = [];
  const groups = [...speakingVoice.querySelectorAll('optgroup')];
  for (const group of groups.length ? groups : [speakingVoice]) {
    const options = [...group.children].filter(option => option.value !== pinnedValue && words.every(word =>
      `${group.label ?? ''} ${option.textContent} ${option.value}`.toLowerCase().includes(word)));
    if (!options.length) continue;
    const title = document.createElement('div');
    title.className = 'voice-group-label';
    title.textContent = group.label;
    if (group.label) matches.push(title);
    for (const option of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.value = option.value;
      button.textContent = option.textContent;
      if (option.value === speakingVoice.value) button.setAttribute('aria-current', 'true');
      matches.push(button);
    }
  }
  if (!matches.length) {
    const empty = document.createElement('p');
    empty.textContent = `No matching ${description}.`;
    matches.push(empty);
  }
  automaticVoice.setAttribute('aria-current', String(speakingVoice.value === pinnedValue));
  voiceResults.replaceChildren(...matches);
  voiceResults.scrollTop = 0;
  positionVoicePopup();
}

voicePopup.addEventListener('beforetoggle', event => {
  if (event.newState !== 'open') return;
  voiceFilter.value = '';
  renderVoiceResults();
  positionPickerPopup(voicePopup, voicePicker, true);
});
voicePopup.addEventListener('toggle', event => {
  if (event.newState === 'open') voiceFilter.focus({ preventScroll: true });
});
voiceFilter.addEventListener('input', renderVoiceResults);
voicePopup.addEventListener('click', event => {
  const button = event.target.closest('button[data-value]');
  if (!button) return;
  speakingVoice.value = button.dataset.value;
  speakingVoice.dispatchEvent(new Event('change'));
  voicePopup.hidePopover();
  voicePicker.focus();
});
voicePopup.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    voicePopup.hidePopover();
    voicePicker.focus();
  } else if (event.target === voiceFilter && event.key === 'Enter') {
    event.preventDefault();
    (voiceResults.querySelector('button') ?? (!voiceFilter.value.trim() ? automaticVoice : null))?.click();
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const rows = [voiceFilter, automaticVoice, ...voiceResults.querySelectorAll('button')];
    const index = rows.indexOf(document.activeElement);
    rows[Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))].focus();
  }
});
addEventListener('resize', positionVoicePopup);
document.querySelector('main').addEventListener('scroll', positionVoicePopup);
}
setupSearchPicker('voice', 'speakingVoice', 'voices');
setupSearchPicker('language', 'replyLanguage', 'languages');
setupSearchPicker('acpModel', 'acpModel', 'agent models', '');

function applyMicSelection() {
  const select = $('micList');
  const label = voiceCfg.micLabel || '';
  if (!label) { if (select.options.length) select.value = ''; return; }
  const match = Array.from(select.options).find((option) => option.value && option.textContent === label);
  if (match) select.value = match.value;
}

function renderVoiceCfg() {
  $('voiceEnabled').checked = voiceCfg.enabled !== false;
  $('requireWakeWord').checked = voiceCfg.requireWakeWord === true;
  $('allowPlaybackCommands').checked = voiceCfg.allowPlaybackCommands;
  $('replyLanguage').value = voiceCfg.replyLanguage;
  $('inputLanguage').value = voiceCfg.inputLanguage ?? '';
  $('speakingVoice').value = voiceCfg.speakingVoice;
  $('voicePickerText').textContent = $('speakingVoice').selectedOptions[0]?.textContent ?? 'Automatic · male voice';
  $('languagePickerText').textContent = $('replyLanguage').selectedOptions[0]?.textContent ?? 'Auto · English fallback';
  const seconds = Math.max(0.4, Math.min(6, (Number(voiceCfg.waitMs) || 1600) / 1000));
  $('voiceWait').value = seconds.toFixed(1);
  renderVoiceWait();
  applyMicSelection();
}

async function loadVoiceCfg() {
  try {
    const config = await api.voiceConfigGet();
    const names = new Intl.DisplayNames(['en'], { type: 'language' });
    const languages = $('replyLanguage');
    const voices = $('speakingVoice');
    if (Array.isArray(config?.voices)) {
      const groups = new Map();
      for (const voice of config.voices) {
        if (!groups.has(voice.locale)) groups.set(voice.locale, []);
        groups.get(voice.locale).push(voice);
      }
      voices.replaceChildren(new Option('Automatic · male voice', 'auto'));
      for (const [locale, entries] of [...groups].sort(([a], [b]) => names.of(a).localeCompare(names.of(b)))) {
        const label = names.of(locale);
        if (!Array.from(languages.options).some(option => option.value === locale)) {
          languages.add(new Option(label, locale));
        }
        const group = document.createElement('optgroup');
        group.label = label;
        for (const voice of entries) {
          const name = voice.id.slice(locale.length + 1).replace(/Neural$/, '');
          group.append(new Option(`${name} · ${voice.gender}`, voice.id));
        }
        voices.append(group);
      }
    }
    voiceCfg = {
      enabled: config?.enabled !== false,
      waitMs: Number(config?.waitMs) || 1600,
      micLabel: typeof config?.micLabel === 'string' ? config.micLabel : '',
      allowPlaybackCommands: config?.allowPlaybackCommands === true,
      replyLanguage: config?.replyLanguage ?? 'auto',
      inputLanguage: config?.inputLanguage ?? '',
      speakingVoice: config?.speakingVoice ?? 'auto',
      requireWakeWord: config?.requireWakeWord === true,
    };
  } catch { /* defaults */ }
  renderVoiceCfg();
}

async function saveVoiceCfg(message) {
  voiceCfg = {
    enabled: $('voiceEnabled').checked,
    waitMs: Math.round(Number($('voiceWait').value) * 1000),
    micLabel: voiceCfg.micLabel || '',
    allowPlaybackCommands: $('allowPlaybackCommands').checked,
    requireWakeWord: $('requireWakeWord').checked,
    replyLanguage: $('replyLanguage').value,
    inputLanguage: $('inputLanguage').value,
    speakingVoice: $('speakingVoice').value,
  };
  renderVoiceCfg();
  try {
    const result = await api.voiceConfigSave(voiceCfg);
    if (result?.error) throw new Error(result.error);
    setStatus('voiceCfgStatus', message || 'Saved — applies to Shy right away.');
    return true;
  } catch (error) {
    setStatus('voiceCfgStatus', error.message, true);
    return false;
  }
}

$('voiceEnabled').addEventListener('change', () => saveVoiceCfg(
  $('voiceEnabled').checked ? 'Voice input enabled.' : 'Voice input disabled — Shy will not listen to the microphone.',
));
$('requireWakeWord').addEventListener('change', async () => {
  if (!await saveVoiceCfg()) await loadVoiceCfg();
});
$('allowPlaybackCommands').addEventListener('change', async () => {
  const saved = await saveVoiceCfg($('allowPlaybackCommands').checked
    ? 'Saved. Playback heard by the mic can be treated as a command.'
    : 'Saved. Shy will filter playback while listening.');
  if (!saved) await loadVoiceCfg();
});
function renderVoiceWait() {
  const input = $('voiceWait');
  const seconds = input.valueAsNumber;
  renderRangeProgress(input);
  input.setAttribute('aria-valuetext', `${seconds.toFixed(1)} seconds`);
  $('voiceWaitValue').textContent = `${seconds.toFixed(1)} s`;
}

function renderRangeProgress(input) {
  const progress = 100 * (input.valueAsNumber - Number(input.min)) / (Number(input.max) - Number(input.min));
  input.style.setProperty('--progress', `${progress}%`);
}
$('voiceWait').addEventListener('input', renderVoiceWait);
$('voiceWait').addEventListener('change', () => saveVoiceCfg(
  `Saved — Shy waits ${Number($('voiceWait').value).toFixed(1)}s of silence after you speak.`,
));
for (const field of ['inputLanguage','replyLanguage','speakingVoice']) {
  $(field).addEventListener('change', async () => {
    if (!await saveVoiceCfg('Saved for the next reply.')) await loadVoiceCfg();
  });
}

$('voiceTest').addEventListener('click', async () => {
  const button = $('voiceTest');
  button.disabled = true;
  setStatus('voiceStatus', 'Loading voice sample…');
  let url;
  try {
    const sample = await api.voicePreview();
    if (sample.error) throw new Error(sample.error);
    if (sample.audio) {
      url = URL.createObjectURL(new Blob([sample.audio], { type:sample.type }));
      const player = new Audio(url);
      await new Promise((resolve,reject) => {
        player.onended = resolve;
        player.onerror = () => reject(new Error('Could not play the voice sample.'));
        player.play().then(() => setStatus('voiceStatus','Playing the selected voice…'),reject);
      });
    } else {
      const voice = window.speechSynthesis?.getVoices().find(v => v.lang.toLowerCase().startsWith(sample.locale.slice(0,2)));
      if (!voice) throw new Error('The online voice is unavailable and Windows has no matching voice installed.');
      const utterance = new SpeechSynthesisUtterance(sample.text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      await new Promise((resolve,reject) => {
        utterance.onend = resolve;
        utterance.onerror = () => reject(new Error('Windows could not play the fallback voice.'));
        window.speechSynthesis.speak(utterance);
        setStatus('voiceStatus','Playing the Windows fallback voice…');
      });
    }
    setStatus('voiceStatus','');
  } catch (error) { setStatus('voiceStatus', error.message, true); }
  finally { if (url) URL.revokeObjectURL(url); button.disabled = false; }
});

let micStream = null;
let micCtx = null;
let micRaf = 0;

async function loadMics(requestAccess) {
  try {
    if (requestAccess) {
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
      probe.getTracks().forEach((track) => track.stop());
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs = devices.filter((d) => d.kind === 'audioinput');
    const select = $('micList');
    const current = select.value;
    select.replaceChildren(new Option('Default microphone', ''));
    inputs.forEach((device, index) => select.append(new Option(device.label || `Microphone ${index + 1}`, device.deviceId)));
    if (current && inputs.some((d) => d.deviceId === current)) select.value = current;
    else applyMicSelection();
  } catch (error) {
    if (requestAccess) setStatus('micStatus', `Microphone unavailable: ${error.message || error}`, true);
  }
}

function stopMicTest() {
  cancelAnimationFrame(micRaf);
  micRaf = 0;
  if (micStream) { micStream.getTracks().forEach((track) => track.stop()); micStream = null; }
  if (micCtx) { micCtx.close().catch(() => {}); micCtx = null; }
  $('micLevel').style.width = '0%';
  $('micTest').textContent = 'Start mic test';
}

async function startMicTest() {
  stopMicTest();
  const deviceId = $('micList').value;
  const constraints = { audio: deviceId ? { deviceId: { exact: deviceId } } : true };
  try {
    await loadMics(true);
    micStream = await navigator.mediaDevices.getUserMedia(constraints);
    micCtx = new (window.AudioContext || window.webkitAudioContext)();
    const source = micCtx.createMediaStreamSource(micStream);
    const analyser = micCtx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const data = new Float32Array(analyser.fftSize);
    $('micTest').textContent = 'Stop mic test';
    setStatus('micStatus', 'Listening — say something and watch the level.');
    const tick = () => {
      analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (const sample of data) sum += sample * sample;
      const rms = Math.sqrt(sum / data.length);
      const level = Math.min(100, Math.round(rms * 420));
      $('micLevel').style.width = `${Math.max(2, level)}%`;
      micRaf = requestAnimationFrame(tick);
    };
    tick();
  } catch (error) {
    stopMicTest();
    setStatus('micStatus', `Microphone unavailable: ${error.message || error}`, true);
  }
}

$('micTest').addEventListener('click', () => { if (micRaf) { stopMicTest(); setStatus('micStatus', 'Mic test stopped.'); } else startMicTest(); });
$('micList').addEventListener('change', () => {
  const selected = $('micList').selectedOptions[0];
  voiceCfg.micLabel = selected && selected.value ? selected.textContent : '';
  if (micRaf) startMicTest();
  saveVoiceCfg(voiceCfg.micLabel ? `Shy will only listen from “${voiceCfg.micLabel}”.` : 'Shy will listen from the default microphone.');
});

// ---- record a voice clip to test any transcription model straight from its row ----
let speakRec = null;

function downsampleTo16k(input, inputRate) {
  const ratio = inputRate / 16000;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = pos - i0;
    output[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return output;
}

function encodeWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset, str) => { for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i)); };
  writeString(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); writeString(8, 'WAVE');
  writeString(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  writeString(36, 'data'); view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}

function stopSpeakCapture(rec) {
  clearTimeout(rec.timer);
  clearTimeout(rec.autoStop);
  try { rec.processor.disconnect(); rec.source.disconnect(); } catch { /* ignore */ }
  try { rec.processor.onaudioprocess = null; } catch { /* ignore */ }
  rec.stream.getTracks().forEach((track) => track.stop());
  rec.ctx.close().catch(() => {});
}

function resetTestButton(button) {
  button.disabled = false;
  button.textContent = 'Test';
  button.classList.add('ghost');
  button.classList.remove('primary');
}

function cancelSpeakTest() {
  if (!speakRec) return;
  const rec = speakRec;
  speakRec = null;
  stopSpeakCapture(rec);
  resetTestButton(rec.button);
  rec.note.hidden = true;
  rec.note.classList.remove('error');
}

async function finishSpeakTest() {
  if (!speakRec) return;
  const rec = speakRec;
  speakRec = null;
  stopSpeakCapture(rec);
  const button = rec.button;
  const note = rec.note;
  button.disabled = true;
  button.textContent = 'Transcribing…';
  note.hidden = false;
  note.classList.remove('error');
  note.textContent = `Transcribing with ${rec.model.name}…`;
  try {
    let total = 0;
    for (const chunk of rec.chunks) total += chunk.length;
    if (total < rec.rate * 0.25) throw new Error('That was too short — press Test, speak for a second or two, then press Stop.');
    const merged = new Float32Array(total);
    let offset = 0;
    for (const chunk of rec.chunks) { merged.set(chunk, offset); offset += chunk.length; }
    const wav = encodeWav(downsampleTo16k(merged, rec.rate), 16000);
    const result = await api.asrTranscribe(wav, rec.model.id);
    if (!result?.ok) throw new Error(result?.error || 'Transcription failed.');
    note.classList.remove('error');
    if (result.text) {
      note.textContent = `Heard in ${(result.ms / 1000).toFixed(1)}s: “${result.text}” — working.`;
    } else {
      note.classList.add('error');
      note.textContent = 'It heard audio but no words — try speaking louder or closer.';
    }
  } catch (error) {
    note.classList.add('error');
    note.textContent = String(error?.message || error);
  } finally {
    resetTestButton(button);
  }
}

async function startSpeakTest(model, row, button, note) {
  cancelSpeakTest();
  try {
    const deviceId = $('micList').value;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    processor.onaudioprocess = (event) => {
      const data = event.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(data));
    };
    source.connect(processor);
    processor.connect(ctx.destination);
    const startedAt = Date.now();
    const rec = { stream, ctx, source, processor, chunks, rate: ctx.sampleRate, model, row, button, note, timer: 0, autoStop: 0 };
    speakRec = rec;
    button.classList.remove('ghost');
    button.classList.add('primary');
    button.textContent = 'Stop (0s)';
    note.hidden = false;
    note.classList.remove('error');
    note.textContent = 'Recording… speak now, then press Stop.';
    const tick = () => {
      if (speakRec !== rec) return;
      const secs = Math.floor((Date.now() - startedAt) / 1000);
      button.textContent = `Stop (${secs}s)`;
      note.textContent = `Recording… speak now, then press Stop. (${secs}s)`;
      rec.timer = setTimeout(tick, 500);
    };
    tick();
    rec.autoStop = setTimeout(() => { if (speakRec === rec) finishSpeakTest(); }, 12000);
  } catch (error) {
    note.hidden = false;
    note.classList.add('error');
    note.textContent = `Microphone unavailable: ${error.message || error}`;
    resetTestButton(button);
  }
}

function toggleSpeakTest(model, row, button, note) {
  if (speakRec && speakRec.model.id === model.id) { finishSpeakTest(); return; }
  if (speakRec) cancelSpeakTest();
  startSpeakTest(model, row, button, note);
}

// ---- behaviour ----
let savedApproval = 'risky';
const shortcutInput = $('talkShortcut');
shortcutInput.addEventListener('keydown', async event => {
  if (event.key === 'Tab' || event.key === 'Escape') return;
  event.preventDefault();
  if (event.repeat || ['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return;
  const key = event.code === 'Space' ? 'Space' : event.key.toUpperCase();
  const shortcut = [event.ctrlKey || event.metaKey ? 'CommandOrControl' : '', event.altKey ? 'Alt' : '',
    event.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+');
  try {
    const result = await api.talkShortcut(shortcut);
    if (!result?.shortcut) throw new Error(result?.error || 'Could not save the shortcut.');
    shortcutInput.value = result.shortcut.replace('CommandOrControl', /Mac/.test(navigator.platform) ? 'Cmd' : 'Ctrl');
    setStatus('talkShortcutStatus', 'Shortcut saved.');
  } catch (error) { setStatus('talkShortcutStatus', error.message, true); }
});
$('chooseDataFolder').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await api.dataFolder();
    if (result?.error) throw new Error(result.error);
    if (result?.folder) $('dataFolder').value = result.folder;
  } catch (error) { setStatus('dataFolderStatus', error.message, true); }
  finally { button.disabled = false; }
});
let savedIslandBackground = 'solid';
const islandBackground = $('islandBackground');
islandBackground.addEventListener('change', async () => {
  const value = islandBackground.value;
  islandBackground.disabled = true;
  try {
    const result = await api.islandBackground(value);
    if (!result?.ok) throw new Error(result?.error ?? 'Could not save the island background.');
    savedIslandBackground = value;
    setStatus('islandBackgroundStatus', 'Applied.');
  } catch (error) {
    islandBackground.value = savedIslandBackground;
    setStatus('islandBackgroundStatus', error.message, true);
  } finally {
    islandBackground.disabled = false;
  }
});
const preview = new ShyFace($('motionPreview'));
const motionInputs = [...$('motion').querySelectorAll('[data-motion]')];
let savedMotion;

function showTiming(input) {
  const n = input.valueAsNumber;
  const range = input.id === 'idleEvery' ? `${n - 1}–${n + 1}` : String(n);
  $(`${input.id}Value`).textContent = `${range} s`;
  input.setAttribute('aria-valuetext', `${range} seconds`);
  renderRangeProgress(input);
}

function showMotion(cfg) {
  if (!cfg) {
    setStatus('motionStatus', 'Quit Shy from the tray and reopen it to load the animation controls.', true);
    return;
  }
  savedMotion = cfg;
  const enabled = cfg.enabled ?? !preview.reduced.matches;
  for (const field of motionInputs) {
    const key = field.dataset.motion;
    field.disabled = false;
    if (field.type === 'checkbox') field.checked = key === 'enabled' ? enabled : cfg[key];
    else field.value = cfg[key];
    if (field.type === 'range') showTiming(field);
  }
  $('motionOptions').disabled = !enabled;
  $('blinkOptions').disabled = !cfg.blink;
  $('idleOptions').disabled = !cfg.idle;
  $('resetMotion').disabled = false;
  setStatus('motionStatus', enabled ? 'Changes apply immediately.' :
    cfg.enabled == null ? 'Paused by your system’s reduced motion setting.' : 'Animations are off.');
  preview.set(cfg);
}

async function saveMotion(field) {
  const key = field?.dataset.motion;
  const next = key ? { ...savedMotion, [key]: field.type === 'checkbox' ? field.checked : Number(field.value) } : {};
  try {
    const result = await api.motion(next);
    if (!result?.ok) throw new Error(result?.error || 'Could not save animations.');
    showMotion(result.motion);
    if (key) preview.play(key.startsWith('blink') ? 'blink' : key);
  } catch (error) {
    showMotion(savedMotion);
    setStatus('motionStatus', error.message, true);
  }
}
for (const field of motionInputs) {
  if (field.type === 'range') field.addEventListener('input', () => showTiming(field));
  field.addEventListener('change', () => saveMotion(field));
}
$('resetMotion').addEventListener('click', () => saveMotion());
preview.reduced.addEventListener('change', () => showMotion(savedMotion));

const nativeDesktop = ['linux','darwin'].includes(api.platform);
if (nativeDesktop) {
  $('windowsInput').hidden = true;
  $('talkShortcutStatus').textContent = 'Click the field and press your preferred key combination.';
  $('approval').querySelector('[value=auto]').textContent = 'Allow direct commands';
}
function showApproval() {
  const value = $('approval').value;
  $('approvalHint').textContent = nativeDesktop ? ({
    risky:'Review websites and new folders. Direct requests to open apps and folders run immediately.',
    every:'Review every desktop action.',
    auto:'Direct requests to open apps, folders, websites or create folders run immediately.',
  }[value] + ' Screen sharing, model actions and mouse or keyboard input always require approval. ' +
    (api.platform === 'darwin' ? 'Allow Accessibility for input and Screen Recording for visual tasks.' : 'Mouse, keyboard and visual tasks require an X11 session.')) : {
    risky: 'Review tab closures and actions flagged as risky, such as sending a message.',
    every: 'Review each desktop action before Shy carries it out.',
    auto: 'Shy can close tabs, send messages or delete files without asking. Windows and website prompts still apply.',
  }[value];
  $('approvalHint').classList.toggle('error', value === 'auto');
  $('acceptRow').hidden = value !== 'auto' || savedApproval === 'auto';
}
$('approval').addEventListener('change', () => {
  $('acceptAuto').checked = false;
  setStatus('behaviourStatus', 'Save to apply to the next task.');
  showApproval();
});
function loadBehaviour(state) {
  if (!state) return;
  shortcutInput.value = (state.talkShortcut ?? 'CommandOrControl+Shift+Space').replace('CommandOrControl', /Mac/.test(navigator.platform) ? 'Cmd' : 'Ctrl');
  $('dataFolder').value = state.dataFolder ?? '';
  savedIslandBackground = state.islandBackground ?? 'solid';
  showMotion(state.motion);
  islandBackground.value = savedIslandBackground;
  islandBackground.disabled = false;
  const os = state.opensky || {};
  $('osSteps').value = os.max_steps ?? 30;
  $('osSpeed').value = os.mouse_speed ?? 0.15;
  savedApproval = os.approval || 'risky';
  $('approval').value = savedApproval;
  showApproval();
  $('saveBehaviour').disabled = false;
  $('osMouseInterrupt').checked = os.mouse_interrupt !== false;
  $('osGrid').checked = os.grid !== false;
  $('voiceSpeak').checked = Boolean(state.voice?.speak);
  $('voiceMuted').checked = Boolean(state.voice?.muted);
}

const cursorSizeInput = $('cursorSize');
let defaultCursorSize = cursorSizeInput.valueAsNumber;
let savedCursorSize = defaultCursorSize;
let cursorPreviewRevision = 0;

function renderCursorSize() {
  const size = cursorSizeInput.valueAsNumber;
  $('cursorSizeValue').textContent = `${size} px`;
  cursorSizeInput.setAttribute('aria-valuetext', `${size} pixels`);
  $('cursorSamples').style.setProperty('--sample-size', `${size}px`);
  $('resetCursorSize').disabled = size === defaultCursorSize;
  renderRangeProgress(cursorSizeInput);
}

async function loadCursorCfg() {
  try {
    const config = await api.cursorGet();
    if (config.error) throw new Error(config.error);
    $('cursorEnabled').checked = config?.enabled !== false;
    $('cursorClickEffect').checked = config?.clickEffect === true;
    defaultCursorSize = config.defaultSize ?? defaultCursorSize;
    cursorSizeInput.value = config.size ?? defaultCursorSize;
    savedCursorSize = cursorSizeInput.valueAsNumber;
  } catch { $('cursorEnabled').checked = true; }
  cursorSizeInput.disabled = false;
  renderCursorSize();
}

async function saveCursorSize() {
  const revision = cursorPreviewRevision;
  try {
    const result = await api.cursorSave({ size: cursorSizeInput.valueAsNumber });
    if (!result?.ok) throw new Error(result?.error || 'Could not save cursor size.');
    savedCursorSize = result.size;
    if (revision === cursorPreviewRevision) setStatus('cursorSizeStatus', '');
  } catch (error) {
    if (revision !== cursorPreviewRevision) return;
    cursorSizeInput.value = savedCursorSize;
    renderCursorSize();
    api.cursorPreview(savedCursorSize);
    setStatus('cursorSizeStatus', error.message, true);
  }
}

cursorSizeInput.addEventListener('input', () => {
  cursorPreviewRevision++;
  renderCursorSize();
  api.cursorPreview(cursorSizeInput.valueAsNumber);
  setStatus('cursorSizeStatus', '');
});
cursorSizeInput.addEventListener('change', saveCursorSize);
$('resetCursorSize').addEventListener('click', () => {
  cursorPreviewRevision++;
  cursorSizeInput.value = defaultCursorSize;
  renderCursorSize();
  saveCursorSize();
  cursorSizeInput.focus();
});

$('cursorEnabled').addEventListener('change', async () => {
  const enabled = $('cursorEnabled').checked;
  $('cursorEnabled').disabled = true;
  try {
    const result = await api.cursorSave({ enabled });
    if (result?.error) throw new Error(result.error);
    setStatus('behaviourStatus', enabled ? 'Custom cursor enabled.' : 'Custom cursor hidden.');
  } catch (error) { $('cursorEnabled').checked = !enabled; setStatus('behaviourStatus', String(error), true); }
  finally { $('cursorEnabled').disabled = false; }
});
$('cursorClickEffect').addEventListener('change', async event => {
  const control = event.currentTarget;
  const clickEffect = control.checked;
  control.disabled = true;
  try {
    const result = await api.cursorSave({ clickEffect });
    if (!result?.ok) throw new Error(result?.error || 'Could not save click effect.');
    setStatus('behaviourStatus', '');
  } catch (error) {
    control.checked = !clickEffect;
    setStatus('behaviourStatus', error.message, true);
  } finally {
    control.disabled = false;
  }
});

$('saveBehaviour').addEventListener('click', async () => {
  const button = $('saveBehaviour');
  for (const field of [$('osSteps'), $('osSpeed')]) {
    field.required = true;
    if (!field.reportValidity()) return;
  }
  const approval = $('approval').value;
  if (approval === 'auto' && savedApproval !== 'auto' && !$('acceptAuto').checked) {
    $('acceptAuto').focus();
    return setStatus('behaviourStatus', 'Confirm that Shy can act without asking first.', true);
  }
  button.disabled = true;
  setStatus('behaviourStatus', 'Saving…');
  try {
    const result = await api.openskySave({
      max_steps: Number($('osSteps').value), mouse_speed: Number($('osSpeed').value),
      approval, mouse_interrupt: $('osMouseInterrupt').checked, grid: $('osGrid').checked,
    });
    if (result?.error) return setStatus('behaviourStatus', result.error, true);
    savedApproval = approval;
    showApproval();
    setStatus('behaviourStatus', 'Saved for the next task.');
  } catch (error) { setStatus('behaviourStatus', String(error), true); }
  finally { button.disabled = false; }
});

// ---- start ----
(async () => {
  try {
    const data = await loadProviderState(false);
    loadBehaviour(data);
    loadCursorCfg();
    await loadVoiceCfg();
    await loadMics(false);
  } catch (error) { setStatus('behaviourStatus', 'Could not load settings. Reopen Settings to try again.', true); }
})();
