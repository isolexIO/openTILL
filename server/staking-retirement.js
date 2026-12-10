// Native staking is retired. Historical records are retained, but must not
// re-enable a POS activation requirement through an older client or saved JSON.
export const retiredStakingMessage = 'This feature is unavailable. Historical records are retained.';
export const retiredStakingFields = new Set(['staking_apy', 'staking_lockup_days', 'staking_vault_address']);
const requirementFields = new Set(['duc_stake_required', 'duc_stake_amount']);
export function effectiveStakingRecord(entity, record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return record;
  if (entity === 'DUCVaultSettings') return Object.fromEntries(Object.entries(record).filter(([key]) => !retiredStakingFields.has(key)));
  if (!['Merchant', 'MerchantSettings'].includes(entity)) return record;
  const result = {...record, duc_stake_required: false, duc_stake_amount: 0};
  if (record.settings && typeof record.settings === 'object' && !Array.isArray(record.settings)) {
    result.settings = {...record.settings, duc_stake_required: false, duc_stake_amount: 0};
  }
  return result;
}
export function assertNoStakingWrite(entity, payload) {
  if (entity === 'DUCStake') throw Object.assign(new Error(retiredStakingMessage), {status: 410});
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  const forbidden = entity === 'DUCVaultSettings' ? retiredStakingFields : ['Merchant', 'MerchantSettings'].includes(entity) ? requirementFields : null;
  if (!forbidden) return;
  // Older settings screens echo the full serialized merchant. Inert values are
  // safe to echo; only an attempted requirement or nonzero amount is rejected.
  const prohibited = object => Object.entries(object).some(([key,value]) => forbidden.has(key) &&
    !(key === 'duc_stake_required' && value === false) && !(key === 'duc_stake_amount' && value === 0));
  if (prohibited(payload) ||
      (payload.settings && typeof payload.settings === 'object' && prohibited(payload.settings))) {
    throw Object.assign(new Error(retiredStakingMessage), {status: 410});
  }
}
export function stakingEntityWriteGuard(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) || (req.method === 'POST' && req.path === '/filter')) return next();
  try {
    const payloads = req.path.endsWith('/bulk') ? (Array.isArray(req.body?.items) ? req.body.items : []) : [req.path.endsWith('/update-many') ? req.body?.updates : req.body];
    if (!payloads.length) assertNoStakingWrite(req.params.entity, {});
    for (const payload of payloads) assertNoStakingWrite(req.params.entity, payload);
    next();
  } catch (error) { return res.status(error.status || 400).json({success:false, error:error.message}); }
}
