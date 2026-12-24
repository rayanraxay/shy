import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {nativeCommand} from '../app/server/desktop-tasks.mjs';

assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
const mac=process.platform==='darwin';
if (!mac) assert.match(process.env.DISPLAY || '',/^:\d+$/);
for (const action of [{op:'move',x:37,y:99},{op:'double click',x:55,y:88},
  {op:'scroll up'},{op:'type',text:'Shy ✓'},{op:'key',key:'select all'}]) {
  const [file,args]=nativeCommand(process.platform,action,{width:800,height:600});
  // On Macs only construct the native events. Accessibility isn't granted on the runner.
  if(mac) execFileSync(process.argv[2],['--check',...args],{timeout:5000});
  else execFileSync(file,args,{timeout:5000});
}
if(!mac) {
  const position=execFileSync('/usr/bin/xdotool',['getmouselocation','--shell'],{encoding:'utf8'});
  assert.match(position,/X=55\nY=88/);
}
