import readline from 'node:readline';

const send = message => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const reply = (id, result) => send({ id, result });
const configs = model => [{ id: 'model', type: 'select', currentValue: model, options: [{ value: 'fixture', name: 'Fixture' }] }];
let model = 'default';
let prompt;
const finish = (text, stopReason = 'end_turn') => {
  if (text) send({ method: 'session/update', params: { sessionId: 'test', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
  reply(prompt, { stopReason });
};

for await (const line of readline.createInterface({ input: process.stdin })) {
  const { id, method, params, result } = JSON.parse(line);
  if (method === 'initialize') reply(id, { protocolVersion: 1 });
  if (method === 'session/new') reply(id, { sessionId: 'test', configOptions: configs(model) });
  if (method === 'session/set_config_option') {
    model = params.value;
    reply(id, { configOptions: configs(model) });
  }
  if (method === 'session/prompt') {
    prompt = id;
    if (params.prompt[0].text.endsWith('Ask for permission')) {
      send({ id: 'permission', method: 'session/request_permission', params: {
        sessionId: 'test',
        toolCall: { title: 'Read the fixture' },
        options: [{ optionId: 'once', kind: 'allow_once' }, { optionId: 'always', kind: 'allow_always' }],
      } });
    } else finish(`Model: ${model}`);
  }
  if (id === 'permission' && result?.outcome.outcome === 'selected') finish(`Allowed: ${result.outcome.optionId}`);
  if (method === 'session/cancel') finish('', 'cancelled');
}
