import {Router} from 'express';
import pool from './db.js';
import {requireAuth} from './auth.js';
import {tokenHash} from './wallet-invitations.js';
import {normalizeWalletAddress,validWalletAddress,validWalletSignature,verifyWalletSignature} from './wallet-signature.js';
import {transaction,audit,parse,text,fail,route,throttle} from './workflow-store.js';
const router=Router(),types=new Set(['phantom','solflare','backpack','jupiter','smpf']);
router.post('/api/functions/linkWalletToUser',requireAuth,throttle(10),route(async req=>transaction(pool,async db=>{
  if(req.merchantPreview)throw fail(403,'Exit merchant preview before linking wallets');
  const b=req.body||{},address=normalizeWalletAddress(b.wallet_address),type=text(b.wallet_type,20),proof=b.signature_data||{};
  if(b.user_id&&b.user_id!==req.user.id)throw fail(403,'Wallet may only be linked to your own account');
  if(!types.has(type)||!validWalletAddress(address)||!validWalletSignature(address,proof.signature)||!/^[a-f0-9]{64}$/.test(proof.nonce||''))throw fail(400,'A fresh server-issued wallet link challenge and signature are required');
  const [challenges]=await db.query('SELECT * FROM wallet_challenges WHERE nonce_hash=? FOR UPDATE',[tokenHash(proof.nonce)]),challenge=challenges[0];
  if(!challenge||challenge.used_at||Number(challenge.expires_at)<=Date.now()||challenge.user_id!==req.user.id||challenge.wallet_address!==address||challenge.purpose!=='link')throw fail(401,'Wallet challenge expired or already used');
  if(!verifyWalletSignature(address,challenge.message,proof.signature))throw fail(401,'Wallet signature is invalid');
  const [users]=await db.query('SELECT profile FROM users WHERE id=? FOR UPDATE',[req.user.id]);if(!users[0])throw fail(401,'Account unavailable');
  const [linked]=await db.query('SELECT user_id FROM user_wallets WHERE BINARY wallet_address=BINARY ?',[address]);
  if(linked[0]&&linked[0].user_id!==req.user.id)throw fail(409,'Wallet is already linked to another account');
  if(!linked.length)await db.query('INSERT INTO user_wallets (wallet_address,user_id) VALUES (?,?)',[address,req.user.id]);
  const profile=parse(users[0].profile);profile.pos_settings={...(profile.pos_settings||{}),[type+'_wallet']:address,[type+'_verified']:true};
  if(type==='smpf'){profile.smpf_wallet_address=address;profile.solana_wallet_address=address;}
  await db.query('UPDATE users SET profile=? WHERE id=?',[JSON.stringify(profile),req.user.id]);
  await db.query('UPDATE wallet_challenges SET used_at=NOW() WHERE nonce_hash=?',[tokenHash(proof.nonce)]);
  await audit(db,req,'wallet.link','User',req.user.id,{address,type});return {success:true,wallet_address:address,wallet_type:type};
})));
router.post('/api/functions/unlinkWalletFromUser',requireAuth,throttle(10),route(async req=>transaction(pool,async db=>{
  if(req.merchantPreview)throw fail(403,'Exit merchant preview before unlinking wallets');
  if(req.body?.user_id&&req.body.user_id!==req.user.id)throw fail(403,'Wallet may only be unlinked from your own account');
  const type=text(req.body?.wallet_type,20);if(!types.has(type))throw fail(400,'Valid wallet type required');
  const [users]=await db.query('SELECT profile FROM users WHERE id=? FOR UPDATE',[req.user.id]);if(!users[0])throw fail(401,'Account unavailable');
  const profile=parse(users[0].profile),settings={...(profile.pos_settings||{})},address=settings[type+'_wallet'];if(!address)return {success:true};
  const [wallets]=await db.query('SELECT wallet_address FROM user_wallets WHERE user_id=?',[req.user.id]);
  const sameAddressElsewhere=[...types].some(t=>t!==type&&settings[t+'_wallet']===address);
  if(!sameAddressElsewhere&&wallets.length<=1)throw fail(409,'Link another wallet before removing your last login wallet');
  delete settings[type+'_wallet'];delete settings[type+'_verified'];profile.pos_settings=settings;
  if(type==='smpf'){if(profile.smpf_wallet_address===address)delete profile.smpf_wallet_address;if(profile.solana_wallet_address===address)delete profile.solana_wallet_address;}
  if(!sameAddressElsewhere)await db.query('DELETE FROM user_wallets WHERE user_id=? AND BINARY wallet_address=BINARY ?',[req.user.id,address]);
  await db.query('UPDATE users SET profile=? WHERE id=?',[JSON.stringify(profile),req.user.id]);await audit(db,req,'wallet.unlink','User',req.user.id,{address,type});return {success:true};
})));
export default router;
