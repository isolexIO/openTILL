import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readerCatalogName, shopCategory, shopCategories, isShopProduct, catalogDevices} from '../../shared/device-shop.js';
import {TERMINAL_MSPS} from '../../shared/terminal-catalog.js';
const read = name=>readFileSync(new URL('../../'+name,import.meta.url),'utf8');

test('shop excludes card readers, inactive and legacy processor hardware before filtering',()=>{
  const stock = [
    {id:'pc',category:'terminals',is_active:true},
    {id:'reader',category:'card_readers',is_active:true},
    {id:'legacy',category:'terminals',provider:'north',is_active:true},
    {id:'hidden',category:'printers',is_active:false},
    {id:'printed',category:'printers',provider:'amazon',is_active:true},
  ];
  const items=catalogDevices(stock);
  const elys=items.find(p=>p.model==='PAX Elys Workstation');
  assert.ok(elys && elys.category==='terminals' && elys.quote_required && isShopProduct(elys));
  assert.deepEqual(items.filter(p=>p!==elys).map(p=>p.id),['pc','printed']);
  assert.equal(isShopProduct({...elys,model:'PAX A35'}),false);
  assert.deepEqual(stock.filter(isShopProduct).map(p=>p.id),['pc','printed']);
  assert.ok(!Object.hasOwn(shopCategories,'card_readers'));
  for(const value of [undefined,'card_readers','__proto__','toString'])assert.equal(shopCategory(value),'all');
  assert.equal(shopCategory('terminals'),'terminals');
});
test('each processor directory returns only active matching readers and public fields',()=>{
  for(const id of Object.keys(TERMINAL_MSPS)){
    const options=catalogDevices([],id);
    assert.ok(options.length>0);
    assert.ok(options.every(p=>p.provider===id&&p.category==='card_readers'&&p.is_active));
    const hidden={...options[0],is_active:false};
    assert.ok(!catalogDevices([hidden],id).some(p=>p.id===hidden.id));
    assert.ok(!('secret' in catalogDevices([{...options[0],secret:'demo'}],id)[0]));
  }
  assert.deepEqual(catalogDevices([],'__proto__'),[]);
});
test('reader setup and submission tools use processor options without shop redirects',()=>{
  for(const file of ['payment/StripeMerchantSetup','payment/PayPalReaderSetup','payment/CardPointeSetup','settings/DevicesTab','dealer/MSPSubmissionGuide']){
    const body=read('src/components/'+file+'.jsx');
    assert.doesNotMatch(body,/DeviceShop\?.*(card_readers|msp=)/);
    assert.match(body,/<ProcessorReaders processor=/);
  }
  assert.doesNotMatch(read('src/components/home/NorthTerminalsSection.jsx'),/Ingenico|\?search=/);
  const guide=read('docs/opentill-user-guide.md');
  assert.equal(guide,read('public/opentill-user-guide.md'));
  assert.doesNotMatch(guide,/Device Shop → Card Readers|Device Shop lists it under/);
  assert.match(guide,/Quotes paused/);
});

import express from 'express';
import {stripeRetirement} from '../stripe-retirement.js';
import router from '../public-catalog.js';
import pool from '../db.js';

test('processor catalog paths work through the retirement guard and leave legacy endpoints closed',async()=>{
  const app=express();
  app.use(stripeRetirement);
  app.use(router);
  const original=pool.query;
  pool.query=async(sql, args)=>{
    assert.deepEqual(args,['AffiliateProduct']);
    return [[{id:'test-pc',record_json:{category:'terminals',is_active:true}}]];
  };
  const server=app.listen(0,'127.0.0.1');
  try{
    await new Promise(resolve=>server.once('listening',resolve));
    const path='http://127.0.0.1:'+server.address().port+'/api/public/catalog/';
    const devices=await (await fetch(path+'devices')).json();
    assert.ok(devices.items.some(p=>p.id==='test-pc'));
    assert.ok(devices.items.some(p=>p.model==='PAX Elys Workstation'));
    assert.ok(devices.items.every(p=>p.category!=='card_readers'));
    for (const id of Object.keys(TERMINAL_MSPS)){
      const response=await fetch(path+readerCatalogName(id));
      assert.equal(response.status,200);
      const {items}=await response.json();
      assert.ok(items.length>0&&items.every(p=>p.provider===id&&p.category==='card_readers'));
    }
    assert.equal((await fetch(path+'readers-stripe')).status,410);
    assert.equal((await fetch(path+'readers-unknown')).status,404);
  }finally{
    pool.query=original;
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await pool.end();
  }
});
