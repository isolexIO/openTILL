import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pool from './db.js';
import { signToken, publicUser } from './auth.js';
import {activeRecruiter,recruitmentPermission} from './signup-attribution.js';

const router = Router();
const roles = new Set(['ambassador', 'dealer_admin']);
const json = value => { try { return typeof value === 'string' ? JSON.parse(value) : (value || {}); } catch { return {}; } };
const invalid = res => res.status(401).json({ success: false, error: 'Invalid credentials or session' });
const getAmbassador = async user => {
  const profile = json(user.profile);
  const id = profile.ambassador_id || profile.dealer_id;
  let rows = [];
  if (id) [rows] = await pool.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' AND id=? LIMIT 1", [String(id)]);
  if (!rows.length) [rows] = await pool.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.user_id'))=? LIMIT 1", [user.id]);
  if(!rows.length && id) [rows]=await pool.query("SELECT id,record_json FROM entity_records WHERE entity_name='Ambassador' AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.legacy_dealer_id'))=? LIMIT 2",[String(id)]);
  if(rows.length!==1)return null;
  const dealer = rows.length ? {...json(rows[0].record_json),id:rows[0].id} : null;
  return dealer && String(dealer.user_id || user.id) === String(user.id) ? dealer : null;
};
const merchantsFor = async dealer => {
  const [rows] = await pool.query("SELECT record_json FROM entity_records WHERE entity_name='Merchant'");
  return rows.map(row => json(row.record_json)).filter(m => String(m.dealer_id || m.ambassador_id || '') === String(dealer.id) || (dealer.legacy_dealer_id && String(m.dealer_id) === String(dealer.legacy_dealer_id)));
};
const userFromToken = async (req, token) => {
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const candidate = bearer || String(token || '');
  if (!candidate || !process.env.JWT_SECRET) return null;
  try {
    const payload = jwt.verify(candidate, process.env.JWT_SECRET, { issuer: 'opentill-smpf' });
    if(payload.typ || req.merchantPreview || req.merchantContext || req.demoSession)return null;
    const [rows] = await pool.query('SELECT * FROM users WHERE id=? LIMIT 1', [payload.sub]);
    const profile=json(rows[0]?.profile);
    return rows[0]?.status === 'active' && roles.has(rows[0].role) && !profile.is_demo && !profile.demo_session_id ? rows[0] : null;
  } catch { return null; }
};
router.post('/dealerAuth', async (req, res, next) => {
  try {
    const action = String(req.body?.action || 'verify');
    if (['login','google_auth','register','wallet_auth'].includes(action)) return res.status(410).json({error:'Use wallet login and your QR invitation.'});
    const user = await userFromToken(req, req.body?.token);
    if (!user) return invalid(res);
    const dealer = await getAmbassador(user);
    if (!dealer || !activeRecruiter(dealer)) return res.status(403).json({ success: false, error: 'Active ambassador profile not linked to account' });
    if (action === 'verify') return res.json({ success: true, dealer, user: publicUser(user), merchants: await merchantsFor(dealer) });
    if(action==='get_marketing_data'){
      const ids=[dealer.id,dealer.legacy_dealer_id].filter(Boolean);
      const [records]=await pool.query("SELECT id,entity_name,record_json FROM entity_records WHERE entity_name IN ('MarketingCampaign','MarketingContent') AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.dealer_id')) IN (?)",[ids]);
      const scoped=type=>records.filter(row=>row.entity_name===type).map(row=>({...json(row.record_json),id:row.id}));
      const merchants=(await merchantsFor(dealer)).map(({id,business_name,display_name})=>({id,business_name,display_name}));
      return res.json({success:true,merchants,campaigns:scoped('MarketingCampaign'),content:scoped('MarketingContent')});
    }
    if(action==='get_downline' || action==='get_recruitment_info'){
      const permission=await recruitmentPermission(pool,dealer);
      const [rows]=await pool.query("SELECT e.id,e.record_json,r.created_at FROM signup_referrals r JOIN entity_records e ON e.entity_name='Ambassador' AND CAST(e.id AS BINARY)=CAST(r.account_id AS BINARY) WHERE r.referrer_type='Ambassador' AND CAST(r.referrer_id AS BINARY)=CAST(? AS BINARY) AND r.account_type='ambassador' ORDER BY r.created_at DESC",[dealer.id]);
      const downline=rows.map(r=>{const a=json(r.record_json);return {id:r.id,name:a.name,status:a.status,recruited_at:r.created_at,owner_email:a.owner_email,total_merchants:a.total_merchants};});
      if(action==='get_downline')return res.json({success:true,downline,...permission});
      return res.json({success:true,...permission,referral_code:permission.can_recruit_sub_ambassadors?dealer.id:null,
        share_url:permission.can_recruit_sub_ambassadors?'https://main.opentill.io/DealerLanding?dealer_id='+encodeURIComponent(dealer.id):null,
        total_recruits:rows.length,active_recruits:downline.filter(a=>a.status==='active').length,
        referral_commission_percent:permission.network_terms.commission_bps/100});
    }
    if (action === 'update_profile') {
      const changes = req.body?.updates;
      if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return res.status(400).json({ success: false, error: 'Invalid profile updates' });
      const allowed = ['name', 'contact_phone', 'website', 'description', 'logo_url', 'primary_color', 'secondary_color'];
      const update = {};
      for (const key of allowed) if (typeof changes[key] === 'string') update[key] = changes[key].slice(0, key === 'description' ? 2000 : 255);
      const updated = { ...dealer, ...update, updated_date: new Date().toISOString() };
      await pool.query("UPDATE entity_records SET record_json=? WHERE entity_name='Ambassador' AND id=?", [JSON.stringify(updated), dealer.id]);
      return res.json({ success: true, dealer: updated });
    }
    return res.status(501).json({ success: false, error: `Ambassador action '${action}' is not yet supported securely` });
  } catch (error) { next(error); }
});
export default router;
