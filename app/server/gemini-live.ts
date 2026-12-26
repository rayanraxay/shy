export const geminiLiveModels = [
  'gemini-live-1', 'gemini-4-live', 'gemini-3.8-live', 'gemini-3.8-live-extended-thinking',
  'gemini-3.1-flash-live-preview', 'gemini-2.5-flash-native-audio-latest',
];

export function isGeminiLive(url: string, model: string) {
  return URL.parse(url)?.hostname === 'generativelanguage.googleapis.com' &&
    geminiLiveModels.includes(model.replace(/^models\//, ''));
}

export function geminiLiveReply(key: string, model: string, system: string, text: string, signal?: AbortSignal, image?: string,
  onText?: (chunk: string) => void): Promise<string> {
  if (!key) return Promise.reject(new Error('Enter your Gemini API key in Settings → Models.'));
  const deadline = AbortSignal.any([AbortSignal.timeout(45_000), ...(signal ? [signal] : [])]);
  deadline.throwIfAborted();
  const url = new URL('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent');
  url.searchParams.set('key', key);
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    let reply = '';
    let settled = false;
    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      deadline.removeEventListener('abort', abort);
      if (socket.readyState < WebSocket.CLOSING) socket.close(1000);
      if (error) reject(error); else resolve(reply.trim());
    }
    const abort = () => finish(new Error('Gemini Live stopped or timed out.'));
    deadline.addEventListener('abort', abort, { once: true });
    const send = (message: object) => socket.send(JSON.stringify(message));
    socket.onopen = () => send({ setup: {
      model: `models/${model.replace(/^models\//, '')}`,
      generationConfig: { responseModalities: ['AUDIO'],
        ...(model.endsWith('extended-thinking') ? { thinkingConfig: { thinkingLevel: 'LOW' } } : {}) },
      outputAudioTranscription: {},
      systemInstruction: { parts: [{ text: system }] },
    } });
    socket.onmessage = event => {
      try {
        const data = typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data);
        const packet = JSON.parse(data);
        if (packet.setupComplete) {
          if (image) send({ clientContent: { turnComplete: true, turns: [
            { role: 'user', parts: [{ inlineData: { data: image, mimeType: 'image/jpeg' } }, { text }] },
          ] } });
          else send({ realtimeInput: { text } });
        }
        if (packet.goAway || packet.error) return finish(new Error('Gemini Live could not complete the turn.'));
        const content = packet.serverContent;
        const chunk = content?.outputTranscription?.text;
        if (typeof chunk === 'string' && chunk) {
          const visible = reply ? chunk : chunk.trimStart();
          reply += visible;
          if (visible) onText?.(visible);
        }
        if (content?.turnComplete && content.interactionStatus !== 'IN_PROGRESS') {
          finish(reply.trim() ? undefined : new Error('Gemini Live did not return a transcript.'));
        }
      } catch { finish(new Error('Gemini Live returned an invalid response.')); }
    };
    socket.onerror = () => finish(new Error('Could not connect to Gemini Live. Check the key and model in Settings.'));
    socket.onclose = ({ code }) => finish(new Error(code === 1008
      ? 'Gemini Live refused the session. Check whether this key has access to the selected model.'
      : 'Gemini Live closed the connection before replying.'));
  });
}
