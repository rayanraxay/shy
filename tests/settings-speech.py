"""Headless UI check for the Speech-to-text model picker. Uses a mocked settings API."""
from pathlib import Path
import os
from playwright.sync_api import expect, sync_playwright

page = Path(os.environ.get('SHY_SETTINGS_PAGE') or (Path(__file__).resolve().parents[1] / 'app/electron/settings.html')).resolve()
page_url = page.as_uri()
INIT = r"""
(() => {
  const models = ['gpt-4o-mini-transcribe', 'whisper-large-v3', 'whisper-large-v3-turbo'];
  let state = {
    provider: 'groq', language: '', hasKey: true, models: [],
    providers: [
      {id:'groq', name:'Groq', url:'https://api.groq.com/openai/v1', model:'whisper-large-v3', hasKey:true, requiresKey:true},
      {id:'custom', name:'Custom speech API', url:'', model:'', hasKey:false, requiresKey:false},
      {id:'local', name:'Local', url:'', model:'', hasKey:false, requiresKey:false},
    ],
    customSpeech: {url:'',model:'',hasKey:false}, customCleanup:{url:'',model:'',hasKey:false},
    defaults: {cleanupPrompt:'', contextPrompt:''}, prompts: {vocabulary:'',outputLanguage:'',cleanupPrompt:'',contextPrompt:''},
    cleanup: {enabled:false, model:'openai/gpt-oss-20b', fallback:'', vision:'', provider:'groq', hasKey:true, canReuseKey:true, models:[], visionModel:''},
  };
  window.__speechRequests = [];
  window.__speechSave = null;
  window.__speechFail = false;
  window.bobSettings = {
    platform: 'win32', onAsrProgress() {},
    read: async () => ({profile:null}),
    cursorGet: async () => ({enabled:true,size:25,defaultSize:25,clickEffect:false}),
    voiceConfigGet: async () => ({enabled:true,waitMs:1600,micLabel:'',allowPlaybackCommands:false,replyLanguage:'auto',speakingVoice:'auto',requireWakeWord:false,voices:[]}),
    asrState: async () => ({active:'',models:[],modelsDir:'',cliReady:true}),
    speechGet: async () => state,
    speechModels: async request => {
      window.__speechRequests.push(request);
      if (window.__speechFail) return {error:'The speech provider rejected the API key.'};
      return {models, total: 5};
    },
    speechSave: async request => {
      window.__speechSave = request;
      state = {...state, provider: request.provider, providers: state.providers.map(p => p.id === request.provider ? {...p, model: request.model, url: request.url, hasKey: Boolean(request.apiKey) || p.hasKey} : p)};
      return state;
    },
    voiceSet: async () => ({}), speechExtrasSave: async () => state, cleanupSave: async () => ({}),
    openUrl: async () => {},
  };
})();
"""

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width': 820, 'height': 760}, color_scheme='dark')
    page.add_init_script(INIT)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(page_url)
    page.get_by_role('tab', name='Transcription').click()
    expect(page.locator('#speechProvider')).to_be_enabled()
    expect(page.locator('#fetchSpeechModels')).to_be_visible()
    expect(page.locator('#fetchSpeechModels')).to_be_enabled()
    expect(page.locator('#speechModelSelect')).to_be_disabled()
    expect(page.locator('#speechModelSelectText')).to_have_text('Fetch models first…')
    expect(page.locator('#speechModel')).to_have_value('whisper-large-v3')
    assert page.locator('datalist').count() == 0

    page.locator('#speechKey').fill('temp-key')
    page.locator('#fetchSpeechModels').click()
    expect(page.locator('#speechModelSelect')).to_be_enabled()
    expect(page.locator('#speechModelSelectText')).to_have_text('whisper-large-v3')
    expect(page.locator('#speechStatus')).to_contain_text('Found 3 transcription models')
    assert page.evaluate('window.__speechRequests.at(-1)') == {
        'providerId': 'groq', 'url': 'https://api.groq.com/openai/v1', 'apiKey': 'temp-key'}

    page.locator('#speechModelSelect').click()
    popup = page.locator('#speechModelPopup')
    expect(popup).to_be_visible()
    expect(page.locator('#speechModelFilter')).to_be_focused()
    assert page.locator('#speechModelResults button').all_text_contents() == [
        'gpt-4o-mini-transcribe', 'whisper-large-v3', 'whisper-large-v3-turbo']
    page.locator('#speechModelFilter').fill('turbo')
    expect(page.locator('#speechModelResults button')).to_have_count(1)
    expect(page.locator('#speechModelResults button')).to_have_text('whisper-large-v3-turbo')
    page.keyboard.press('Enter')
    expect(popup).to_be_hidden()
    expect(page.locator('#speechModel')).to_have_value('whisper-large-v3-turbo')
    expect(page.locator('#speechModelSelectText')).to_have_text('whisper-large-v3-turbo')

    page.locator('#speechModelSelect').click()
    page.locator('#speechModelFilter').fill('zzzz')
    expect(page.locator('#speechModelResults')).to_contain_text('No matching models.')
    page.keyboard.press('Escape')
    expect(popup).to_be_hidden()
    expect(page.locator('#speechModelSelect')).to_be_focused()

    box = page.locator('#speechModelSelect').bounding_box()
    status_box = page.locator('#groqFields').bounding_box()
    assert box and status_box and box['x'] >= 0 and box['x'] + box['width'] <= 820

    page.locator('#saveSpeech').click()
    expect(page.locator('#speechStatus')).to_contain_text('Saved.')
    assert page.evaluate('window.__speechSave.model') == 'whisper-large-v3-turbo'
    assert page.evaluate('window.__speechSave.apiKey') == 'temp-key'
    expect(page.locator('#speechModelSelect')).to_be_enabled()
    expect(page.locator('#speechModelSelectText')).to_have_text('whisper-large-v3-turbo')

    page.locator('#speechModel').fill('manual-model')
    expect(page.locator('#speechModelSelectText')).to_have_text('Choose from fetched models…')
    page.locator('#speechUrl').fill('https://example.com/v1')
    expect(page.locator('#speechModelSelect')).to_be_disabled()
    expect(page.locator('#speechModelSelectText')).to_have_text('Fetch models first…')

    page.evaluate('window.__speechFail = true')
    page.locator('#fetchSpeechModels').click()
    expect(page.locator('#speechStatus')).to_contain_text('rejected the API key')
    expect(page.locator('#speechModelSelect')).to_be_disabled()
    page.evaluate('window.__speechFail = false')

    page.locator('#speechProvider').select_option('local')
    expect(page.locator('#groqFields')).to_be_hidden()
    expect(page.locator('#fetchSpeechModels')).to_be_hidden()
    page.locator('#speechProvider').select_option('groq')
    expect(page.locator('#fetchSpeechModels')).to_be_visible()
    expect(page.locator('#fetchSpeechModels')).to_be_enabled()

    # Narrow layout should not push model controls outside the viewport.
    page.set_viewport_size({'width': 480, 'height': 760})
    page.locator('#fetchSpeechModels').click()
    expect(page.locator('#speechModelSelect')).to_be_enabled()
    page.locator('#speechModelSelect').click()
    popup_box = page.locator('#speechModelPopup').bounding_box()
    assert popup_box and popup_box['x'] >= 0 and popup_box['x'] + popup_box['width'] <= 480
    assert not errors, errors
    browser.close()
print('Speech model picker: fetch, filter, keyboard, save, reset, errors and narrow layout passed.')
