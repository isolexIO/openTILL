import {test} from 'node:test';
import assert from 'node:assert/strict';
import {installBrowserGlobals} from './browserGlobals.js';
test('browser bootstrap provides working byte encoding before wallet imports',()=>{
 const browser={};installBrowserGlobals(browser);
 assert.equal(browser.Buffer.from('openTILL','utf8').toString('base64'),'b3BlblRJTEw=');
 assert.equal(browser.global,browser);
 const first=browser.Buffer;installBrowserGlobals(browser);assert.equal(browser.Buffer,first);
});
test('existing valid globals are retained while incomplete browser stubs are repaired',()=>{
 const global={},valid={from:()=> 'existing'},browser={Buffer:valid,global};
 installBrowserGlobals(browser);assert.equal(browser.Buffer,valid);assert.equal(browser.global,global);
 const incomplete={Buffer:{}};installBrowserGlobals(incomplete);assert.equal(incomplete.Buffer.from([1,2]).toString('hex'),'0102');
});
