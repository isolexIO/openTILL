import { Router } from 'express';
import { fileURLToPath } from 'node:url';
import pool from './db.js';
import { requireAuth, publicUser } from './auth.js';
import { fail, route, throttle } from './workflow-store.js';
import { relay } from './flock-entry.js';
import { operatorSession } from './flock-operator.js';
import { sendFlockInvite, withInvitations } from './flock-invitations.js';
import { managePayments, processFlockPayments, withPayments } from './flock-payouts.js';
import * as chain from './flock-chain.js';
import {
  addOperatorNode, authenticateAgent, autoBalance, effectiveEntry, eligibleMerchant, enroll, issueCode, manageFlock,
  merchantCard, operatorMembership, overview, proofFor, publicNodeCounts, resourceOverview
} from './flock-store.js';

import {Delivery,probeCapacity} from './flock-content.js';
export {relay};
export const delivery=new Delivery(relay,async id=>(await effectiveEntry(pool,relay,id)).node);

delivery.recordMenu=peer=>void pool.query('UPDATE flock_nodes SET served=served+1 WHERE id=? AND token_hash=?',[peer.id,peer.fingerprint]).catch(()=>{});
export const agentRoutes = Router();
const router = Router();
export default router;

router.get('/api/public/flock',throttle(90),route(async req=>{
  req.res.set('Cache-Control','no-store');
  const [[s]]=await pool.query('SELECT enabled,rate_duc FROM flock_policy WHERE id=1');
  const counts = await publicNodeCounts(pool, relay).catch(() => ({approved_nodes:null, online_nodes:null}));
  return {success:true,rewards_enabled:!!s.enabled,rate_duc:s.enabled?Number(s.rate_duc):0,...counts};
}));

// Credentials are never accepted in the URL. The agent only has a long-poll
// channel, never a login token, a merchant API, or an account-management route.
agentRoutes.get('/api/flock/agent/download', throttle(30), (_req,res) =>
  res.download(fileURLToPath(new URL('../scripts/flock-node.mjs',import.meta.url)), 'flock-node.mjs'));
agentRoutes.post('/api/flock/agent/enroll', throttle(10), route(req=>enroll(pool,req.body?.code,req.body?.replace_hostname)));
agentRoutes.post('/api/flock/agent/poll', throttle(1800), route(async req=>{
  // route() passes only the Express request. Track the response lifetime,
  // including disconnects while the enrollment lookup is pending.
  const controller=new AbortController();
  req.res.once('close',()=>controller.abort());
  const token=/^Bearer ([\w-]{43})$/.exec(req.get('Authorization')||'')?.[1];
  const node=await authenticateAgent(pool,token,req.body?.version);
  if(controller.signal.aborted) return {type:'idle'};
  // Count the JSON exchanged from the agent's point of view, excluding headers.
  // The agent only reports process and optional aggregate machine statistics.
  const report={version:node.version,resources:req.body.resources,sent:Buffer.byteLength(JSON.stringify(req.body))};
  return relay.poll(node.id,node.fingerprint,req.body?.reply,controller.signal,proofFor(pool,node),report);
}));

// Old clients must refresh. Never exchange the previous operator cookie for an account token.
agentRoutes.post('/api/flock/operator/:action',(_req,res)=>res.status(410).json({error:'Refresh and sign in to openTILL.'}));
router.post('/api/functions/getFlockDashboard',requireAuth,throttle(90),route(async req=>{
  const session_id=await operatorSession(pool,req);
  if(req.body?.action==='resources') return resourceOverview(pool,relay,req,false);
  if(req.body?.action==='add_node') return addOperatorNode(pool,req);
  if(req.body?.action==='code') return issueCode(pool,relay,req);
  if(req.body?.action && req.body.action!=='overview') throw fail(400,'Unknown operator action.');
  const snapshot=await withPayments(pool,await overview(pool,relay,req,false),false);
  return {...snapshot,session_id};
}));
router.post('/api/functions/manageFlockNetwork',requireAuth,throttle(90),route(async req=>{
  if(req.body?.action==='resources') return resourceOverview(pool,relay,req,true);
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
  const sample=setInterval(()=>{
    for(const peer of relay.peers.values()){
      if(!delivery.live(peer)||peer.jobs.size||Date.now()-(peer.sampleAt||0)<300000)continue;
      peer.sampleAt=Date.now();
      probeCapacity(relay,peer).then(result=>{peer.capacity=result;}).catch(()=>{peer.capacity=null;});
    }
  },30000);
  sample.unref();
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
    clearInterval(sample);clearInterval(payments);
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
    return value;
  } catch {return null;}
}

export async function hostedMerchantCard(req,merchant) {
  const card=merchantCard(merchant);
  if(!eligibleMerchant(merchant) || req.merchantContext || req.merchantPreview || req.demoSession) return card;
  return await cachedFragment(merchant.id,card) || card;
}
export function catalogDelivery(req,res){
  return (merchant,load,shell)=>{
    if(!eligibleMerchant(merchant)||req.demoSession||req.merchantPreview||req.merchantContext)return load();
    return delivery.menu(merchant,load,shell,res);
  };
}
