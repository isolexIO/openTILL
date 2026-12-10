import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createDUCPriceFileStore} from '../duc-price-store.js';
test('private rate file survives a new store instance and handles corruption',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'opentill-duc-store-')),file=path.join(directory,'price.json');
 try{
  const store=createDUCPriceFileStore(file);assert.equal(await store.load(),null);
  const record={mint:'exact-test-mint',usd_per_duc:'0.001',observed_at:'2026-11-23T17:00:00Z'};
  await store.save(record);assert.deepEqual(await createDUCPriceFileStore(file).load(),record);
  if(process.platform!=='win32')assert.equal((await fs.stat(file)).mode&0o777,0o600);
  assert.deepEqual(await fs.readdir(directory),['price.json']);
  await fs.writeFile(file,'invalid');assert.equal(await store.load(),null);
  await fs.writeFile(file,'x'.repeat(20000));assert.equal(await store.load(),null);
 }finally{await fs.unlink(file).catch(()=>{});await fs.rmdir(directory);}
});
