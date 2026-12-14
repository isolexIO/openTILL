import { Router } from 'express';
import { fileURLToPath } from 'node:url';
import pool from './db.js';
import { requireAuth, publicUser } from './auth.js';
import { fail, route, throttle } from './workflow-store.js';
import { relay } from './flock-entry.js';
import { operatorAccess } from './flock-operator.js';
import { sendFlockInvite, withInvitations } from './flock-invitations.js';
import { managePayments, processFlockPayments, withPayments } from './flock-payouts.js';
import * as chain from './flock-chain.js';
import {
  authenticateAgent, autoBalance, effectiveEntry, eligibleMerchant, enroll, issueCode, manageFlock,
  merchantCard, operatorMembership, overview, proofFor
} from './flock-store.js';

export {relay};
export const agentRoutes = Router();
const router = Router();
export default router;

router.get('/api/public/flock',throttle(90),route(async()=>{
  const [[s]]=await pool.query('SELECT enabled,rate_duc FROM flock_policy WHERE id=1');
  return {success:true,rewards_enabled:!!s.enabled,rate_duc:s.enabled?Number(s.rate_duc):0};
}));

// Credentials are never accepted in the URL. The agent only has a long-poll
// channel, never a login token, a merchant API, or an account-management route.
agentRoutes.get('/api/flock/agent/download', throttle(30), (_req,res) =>
  res.download(fileURLToPath(new URL('../scripts/flock-node.mjs',import.meta.url)), 'flock-node.mjs'));
agentRoutes.post('/api/flock/agent/enroll', throttle(10), route(req=>enroll(pool,req.body?.code)));
agentRoutes.post('/api/flock/agent/poll', throttle(1800), route(async(req,res)=>{
  const token=/^Bearer ([\w-]{43})$/.exec(req.get('Authorization')||'')?.[1];
  const node=await authenticateAgent(pool,token,req.body?.version);
  const controller=new AbortController();
  res.once('close',()=>controller.abort());
  return relay.poll(node.id,node.fingerprint,req.body?.reply,controller.signal,proofFor(pool,node));
}));

// Mounted before platform authentication. Only an independently signed Flock
// session can list nodes or rotate a runner credential.
const operator=operatorAccess(pool);
agentRoutes.post('/api/flock/operator/challenge',throttle(20),route(req=>operator.challenge(req)));
agentRoutes.post('/api/flock/operator/verify',throttle(20),route(req=>operator.verify(req,req.res)));
agentRoutes.post('/api/flock/operator/logout',throttle(30),route(req=>operator.logout(req,req.res)));
agentRoutes.post('/api/flock/operator/dashboard',throttle(90),route(async req=>{
  const actor=await operator.actor(req);
  if(actor.body?.action==='code') return issueCode(pool,relay,actor);
  if(actor.body?.action && actor.body.action!=='overview') throw fail(400,'Unknown operator action.');
  const snapshot=await withPayments(pool,await overview(pool,relay,actor,false),false);
  return {...snapshot,session_id:actor.operatorSession};
}));
agentRoutes.post('/api/functions/getFlockDashboard',(_req,res)=>res.status(401).json({error:'Use the separate Flock operator sign-in on main.opentill.io.'}));
router.post('/api/functions/manageFlockNetwork',requireAuth,throttle(90),route(async req=>{
  if(['prepare_budget','fund_budget','autopay','approve_reward'].includes(req.body?.action)) return managePayments(pool,req,chain);
  if(req.body?.action==='resend_invite') return sendFlockInvite(pool,req,req.body.node_id);
  const result=await manageFlock(pool,relay,req);
  if(req.body?.action==='create'){
    // Creation is already committed. A mail failure must never lead the admin
    // to repeat it and allocate a second hostname.
    try {return {...result,...await sendFlockInvite(pool,req,result.node_id,{initial:true})};}
    catch (err){return {...result,invitation_status:err.status===409?'unsent':'unknown'};}
  }
  return req.body?.action==='overview' ? withInvitations(pool,await withPayments(pool,result,true)) : result;
}));

export async function currentAccount(req,res) {
  // Discoverability only. Never accept an operator flag from profile metadata.
  const user=publicUser(req.user);
  user.flock_operator=await operatorMembership(pool,req).catch(()=>false);
  res.json(user);
}

export function startFlock() {
  let paying=false;
  const payments=setInterval(async()=>{
    if(paying) return;
    paying=true;
    try {await processFlockPayments(pool,chain);}
    catch {console.warn('Flock payment check pending. Inspect the budget and network before retrying.');}
    finally {paying=false;}
  },15000);
  payments.unref();
  let running=false;
  const timer=setInterval(async()=>{
    if(running) return;
    running=true;
    try {await autoBalance(pool,relay);}
    catch {console.warn('Flock assignment check failed. Will retry.');}
    finally {running=false;}
  },10000);
  timer.unref();
  return ()=>{
    clearInterval(payments);
    clearInterval(timer);
    for(const id of relay.peers.keys()) relay.close(id);
  };
}

async function cachedFragment(merchantId,fragment) {
  if(!relay.peers.size) return null;
  try {
    const route=await effectiveEntry(pool,relay,merchantId);
    if(!route.node) return null;
    const [[node]]=await pool.query(`SELECT n.id,n.token_hash FROM flock_routes a
      JOIN flock_nodes n ON n.id=a.node_id JOIN users u ON u.id=n.operator_id
      WHERE a.merchant_id=? AND n.id=? AND n.status='active' AND u.status='active' AND n.verified_at>UTC_TIMESTAMP(3)-INTERVAL 75 SECOND`,[merchantId,route.node]);
    if(!node) return null;
    const value=await relay.read(node.id,node.token_hash,fragment);
    if(value && Array.isArray(fragment.products)) void pool.query('UPDATE flock_nodes SET served=served+1 WHERE id=? AND token_hash=?',[node.id,node.token_hash]).catch(()=>{});
    return value;
  } catch {return null;}
}

export async function hostedMerchantCard(req,merchant) {
  const card=merchantCard(merchant);
  if(!eligibleMerchant(merchant) || req.merchantContext || req.merchantPreview || req.demoSession) return card;
  return await cachedFragment(merchant.id,card) || card;
}

export async function hostedMenu(req,menu) {
  if(!menu?.success || menu.demo || req.merchantContext || req.merchantPreview || req.demoSession ||
    !menu.merchant?.id || !relay.peers.size) return menu;
  const content=await cachedFragment(menu.merchant.id,{
    id:menu.merchant.id, products:menu.products, modifier_groups:menu.modifier_groups
  });
  return content ? {...menu,products:content.products,modifier_groups:content.modifier_groups} : menu;
}
