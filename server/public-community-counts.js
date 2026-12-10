// Public aggregate counts only. Never serialize customer records or credentials.
const status = item => String(item.status || '').trim().toLowerCase();
const demo = item => Boolean(item.is_demo || item.demo_session_id);
const excluded = item => demo(item) || ['inactive', 'deleted', 'archived', 'suspended', 'disabled'].includes(status(item)) || Boolean(item.deleted_at || item.deleted_date || item.is_deleted);
export function publicCommunityCounts({ merchants = [], ambassadors = [], builders = [], customers = [] }) {
  const demoMerchants = new Set(merchants.filter(demo).map(item => String(item.id)));
  return {
    activeMerchants: merchants.filter(item => !excluded(item) && ['active', 'trial'].includes(status(item))).length,
    activeDealers: ambassadors.filter(item => !excluded(item) && ['active', 'trial'].includes(status(item))).length,
    verifiedBuilders: builders.filter(item => !excluded(item) && status(item) === 'verified').length,
    customerCount: customers.filter(item => !excluded(item) && !demoMerchants.has(String(item.merchant_id))).length
  };
}
