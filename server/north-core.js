import crypto from 'node:crypto';
export function cents(value) {
 const n=Number(value); if(!Number.isFinite(n)||n<0.5||n>999999.99||Math.abs(n*100-Math.round(n*100))>1e-5)throw new Error('Invalid payment amount');return Math.round(n*100);
}
export function verifiedReceipt(result, expected) {
 const b=result?.body;
 if(result?.status!=='Approved') return null;
 if(!b||b.auth_resp!=='00'||typeof b.auth_guid!=='string'||!b.auth_guid||cents(b.auth_amount)!==expected)throw new Error('North approval receipt does not match the full payment');
 return {reference:b.auth_guid,amount:expected};
}
export function seal(token, secret, purpose='session') {
 if(typeof secret!=='string'||secret.length<32)throw new Error('North session encryption unavailable');
 const key=crypto.createHash('sha256').update('opentill-north-'+purpose+'-v1:'+secret).digest(),iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);
 const data=Buffer.concat([c.update(token,'utf8'),c.final()]); return [iv,c.getAuthTag(),data].map(v=>v.toString('base64url')).join('.');
}
export function unseal(value,secret,purpose='session') {
 const [iv,tag,data]=value.split('.').map(v=>Buffer.from(v,'base64url')),key=crypto.createHash('sha256').update('opentill-north-'+purpose+'-v1:'+secret).digest(),d=crypto.createDecipheriv('aes-256-gcm',key,iv);d.setAuthTag(tag);return Buffer.concat([d.update(data),d.final()]).toString('utf8');
}
