import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {installCommands, shellNames, downloadURL, runnerSHA256} from '../../src/lib/flockInstall.js';

const read=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
const guide=read('public/opentill-user-guide.md');
const blocks=guide.split('```').filter((_,i)=>i%2).map(text=>text.slice(text.indexOf('\n')+1).trim());

test('dashboard and both guide copies pin the served Flock agent and match its actual bytes',()=>{
  assert.equal(read('docs/opentill-user-guide.md'),guide);
  assert.equal(downloadURL,'https://main.opentill.io/api/flock/agent/download');
  assert.equal(createHash('sha256').update(read('scripts/flock-node.mjs')).digest('hex'),runnerSHA256);
  for(const shell of Object.keys(shellNames)){
    const commands=installCommands(shell);
    for(const key of ['check','download','verify','enroll','reenroll','start','host'])assert.ok(blocks.includes(commands[key]),shell+' '+key);
    assert.ok(guide.includes(commands.runtime));
    assert.ok(commands.download.includes(downloadURL));
    assert.ok(commands.verify.includes(runnerSHA256));
  }
});

test('download, enrollment, re-enrollment and start are separate, with explicit Node invocation in Windows shells',()=>{
  for(const shell of ['powershell','cmd','unix']){
    const {check,enroll,reenroll,start,host,download,verify}=installCommands(shell);
    assert.equal(check,'node --version');
    assert.equal(start,shell==='unix'?'node flock-node.mjs':'node .\\flock-node.mjs');
    assert.equal(enroll,start+' enroll');
    assert.equal(reenroll,start+' reenroll');
    assert.equal(host,start+' --host-stats');
    for(const line of [enroll,reenroll,start,host,download,verify])assert.doesNotMatch(line,/\r|\n|\||identity\.json|--code|\bsudo\b/);
  }
  assert.match(installCommands('powershell').download,/^Invoke-WebRequest -UseBasicParsing/);
  assert.match(installCommands('cmd').download,/^curl\.exe /);
  assert.match(guide,/hidden prompt/);
  assert.match(guide,/Keep the terminal open/);
});
