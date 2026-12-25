import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

test('a new reply starts at the top and streamed chunks preserve manual scrolling', () => {
  const html = fs.readFileSync(new URL('../app/island/index.html', import.meta.url), 'utf8');
  const asset = /src="(\/assets\/index-[\w-]+\.js)"/.exec(html)[1];
  const script = fs.readFileSync(new URL(`../app/island${asset}`, import.meta.url), 'utf8');
  const reply = { textContent: 'Previous reply', scrollTop: 80, scrollHeight: 400 };
  const context = vm.createContext({
    Ul: reply, conversationClosed: false, wu: false, Eu: 0, Jl: false, yu: false, Gl: 0,
    Zl() {}, Ql() {}, ru() {},
  });
  vm.runInContext(script.slice(script.indexOf('function ku(event){'), script.indexOf('\nfunction Au(e)')), context);
  const receive = data => context.ku({ reply: data });
  receive({ text: '' });
  receive({ text: 'Start of a long reply.\n'.repeat(40) });
  assert.equal(reply.scrollTop, 0);
  reply.scrollTop = 120;
  receive({ text: 'More text.' });
  receive({ done: true });
  assert.equal(reply.scrollTop, 120);
  receive({ text: '' });
  assert.equal(reply.scrollTop, 0);
});
