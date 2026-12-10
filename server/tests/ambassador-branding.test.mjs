import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ambassadorBranding,publicWebUrl} from '../../src/lib/ambassadorBranding.js';

test('public branding preserves published contacts without falling back to private fields',()=>{
 const brand=ambassadorBranding({name:'Partner',logo_url:'/uploads/logo.png',domain:'example.com',primary_color:'#06acff',contact_email:'hello@example.com',contact_phone:'+1-419-729-3889',owner_email:'private@example.com'});
 assert.equal(brand.name,'Partner');assert.equal(brand.logo,'/uploads/logo.png');assert.equal(brand.website,'https://example.com/');assert.equal(brand.phoneHref,'tel:+14197293889');assert.equal(brand.color,'#06acff');
 assert.equal(ambassadorBranding({owner_email:'private@example.com',owner_phone:'5551234567'}).email,'');
});
test('contact links and branding reject executable URLs, mixed content and CSS payloads',()=>{
 for(const value of ['javascript:alert(1)','data:text/html,test','http://example.com','https://name:password@example.com','https://example.com\n'])assert.equal(publicWebUrl(value),'');
 const brand=ambassadorBranding({primary_color:'url(https://bad.example/track)',contact_email:'hello@example.com?bcc=other@example.com',contact_phone:'123;malicious',logo_url:'javascript:alert(1)'});
 assert.equal(brand.color,'#0284c7');assert.equal(brand.email,'');assert.equal(brand.phoneHref,'');assert.equal(brand.logo,'');
});
