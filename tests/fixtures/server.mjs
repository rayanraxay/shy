import net from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
// Use the real HTTP router, a temporary data directory and an IPC stub. No desktop input.
Object.defineProperty(process,'platform',{value:process.env.SHY_FIXTURE_PLATFORM ?? 'linux'});
const probe=net.createServer().listen(0,'127.0.0.1');
await once(probe,'listening');
const {port}=probe.address();
process.env.BOB_PORT=String(port);
probe.close();
await once(probe,'close');
await import('../../app/server/index.ts');
for (let attempt = 0; ; attempt++) {
  const ready = await new Promise(resolve => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
  if (ready) break;
  if (attempt === 30) throw new Error('The Shy fixture did not listen.');
  await delay(100);
}
process.send({port});
