import {test} from 'node:test';
import assert from 'node:assert/strict';
import {safeOnboardingUrl,validateConfigInput,publicConfig,northConfigurationReady} from '../north-config.js';
import {seal,unseal} from '../north-core.js';
test('North onboarding only permits official HTTPS destinations',()=>{assert.equal(safeOnboardingUrl('https://onboarding.north.com/start'),'https://onboarding.north.com/start');for(const u of ['javascript:alert(1)','http://north.com','https://north.com.evil.invalid','https://north.com@evil.invalid','https://evil.invalid','https://north.com:444'])assert.throws(()=>safeOnboardingUrl(u));});
test('North live activation requires merchant credentials and recorded production approval',()=>{
 const good={mid:'mid',checkoutId:'checkout',profileId:'profile',privateKey:'test-secret',environment:'production',onboardingStatus:'approved',approvalReference:'approval-1',certified:true,enabled:true};assert.equal(validateConfigInput(good,null).enabled,true);
 for(const change of [{mid:''},{checkoutId:''},{profileId:''},{privateKey:''},{environment:'sandbox'},{onboardingStatus:'requested'},{approvalReference:''},{certified:false}])assert.throws(()=>validateConfigInput({...good,...change},null));
 assert.equal(validateConfigInput({...good,privateKey:''},{has_private_key:true}).privateKey,'');assert.throws(()=>validateConfigInput({...good,privateKey:'bad\nkey'},null));
});
test('configuration responses redact encrypted keys and credential ciphertext is purpose-bound',()=>{const secret='test-secret'.repeat(5),cipher=seal('private-key',secret,'credential');assert.equal(unseal(cipher,secret,'credential'),'private-key');assert.throws(()=>unseal(cipher,secret));const out=publicConfig({scope_key:'m1',private_key_cipher:cipher,version:1});assert.equal(out.has_private_key,true);assert.ok(!JSON.stringify(out).includes(cipher));assert.ok(!JSON.stringify(out).includes('private-key'));});
test('runtime readiness requires explicit activation and the same production evidence as configuration saves',()=>{
 const good={mid:'mid',checkoutId:'checkout',profileId:'profile',privateKey:'fixture',currency:'USD',environment:'production',onboardingStatus:'approved',approvalReference:'North approval',certified:true,enabled:true};
 assert.equal(northConfigurationReady(good),true);
 for(const key of Object.keys(good)){const value={...good};delete value[key];assert.equal(northConfigurationReady(value),false,key);}
 for(const change of [{enabled:1},{certified:1},{onboardingStatus:'requested'},{approvalReference:'  '},{mid:' '},{environment:'sandbox'}])assert.equal(northConfigurationReady({...good,...change}),false);
 assert.equal(northConfigurationReady({...good,enabled:false},{requireEnabled:false}),true);
});
