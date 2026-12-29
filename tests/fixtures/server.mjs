import net from 'node:net';
import { once } from 'node:events';
// Use the real HTTP router, a temporary data directory and an IPC stub. No desktop input.
Object.defineProperty(process,'platform',{value:process.env.SHY_FIXTURE_PLATFORM ?? 'linux'});
const probe=net.createServer().listen(0,'127.0.0.1');
await once(probe,'listening');
const {port}=probe.address();
process.env.BOB_PORT=String(port);
probe.close();
await once(probe,'close');
await import('../../app/server/index.ts');
process.send({port});
