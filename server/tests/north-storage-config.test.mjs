import test from 'node:test';
import assert from 'node:assert/strict';
import {validateNorthStorageConfig,northStorageReadiness} from '../north-storage-config.js';

const primary={mid:'MID1',checkoutId:'sale-checkout',profileId:'sale-profile',environment:'production'};
const storage={merchantId:'m1',mid:'MID1',checkoutId:'fields-checkout',profileId:'fields-profile',privateKey:'fixture-key',primaryCheckoutId:'sale-checkout',primaryProfileId:'sale-profile',environment:'production',currency:'USD',type:'fields',enabled:true,certified:true,approvalReference:'provider-approved-storage'};
test('dedicated storage credentials bind the exact merchant MID and current primary checkout',()=>{
 assert.deepEqual(validateNorthStorageConfig(storage,primary,'m1'),storage);
 for(const patch of [{merchantId:'other'},{mid:'OTHER'},{primaryCheckoutId:'old-checkout'},{primaryProfileId:'old-profile'},{checkoutId:'sale-checkout'},{profileId:''},{privateKey:''},{environment:'sandbox'},{currency:'EUR'},{type:'form'},{enabled:false},{certified:false},{approvalReference:''}])assert.throws(()=>validateNorthStorageConfig({...storage,...patch},primary,'m1'),{code:'NORTH_STORAGE_NOT_CONFIGURED'});
 assert.throws(()=>validateNorthStorageConfig(storage,primary,'m1',{all:{m1:storage,m2:{...storage,merchantId:'m2'}}}));
 for(const patch of [{checkoutId:'other-checkout',mid:'OTHER'},{profileId:'other-profile',mid:'OTHER'},{checkoutId:'other-checkout',profileId:'other-profile'}])assert.throws(()=>validateNorthStorageConfig(storage,primary,'m1',{all:{m1:storage,m2:{...storage,merchantId:'m2',...patch}}}));
 assert.throws(()=>validateNorthStorageConfig(storage,{...primary,mid:'changed'},'m1'));
});
test('disabled storage permits bound status reconciliation only, never configuration rebinding',()=>{
 const disabled={...storage,enabled:false,certified:false,approvalReference:''};
 assert.deepEqual(validateNorthStorageConfig(disabled,primary,'m1',{confirming:true}),disabled);
 assert.throws(()=>validateNorthStorageConfig({...disabled,mid:'other'},primary,'m1',{confirming:true}));
 assert.throws(()=>validateNorthStorageConfig({...disabled,environment:'sandbox'},primary,'m1',{confirming:true}));
});
test('missing private storage file has safe public readiness without exposing paths or credentials',async()=>{
 const previous=process.env.NORTH_STORAGE_CONFIG_FILE;delete process.env.NORTH_STORAGE_CONFIG_FILE;
 try{const result=await northStorageReadiness('m1');assert.equal(result.storage_configured,false);assert.equal(result.storage_configuration_ready,false);assert.deepEqual(Object.keys(result).sort(),['storage_configuration_ready','storage_configured','storage_reason']);}
 finally{if(previous!==undefined)process.env.NORTH_STORAGE_CONFIG_FILE=previous;}
});
