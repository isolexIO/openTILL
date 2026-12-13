// Only remove records created for this integration test's new UUID, never
// a pre-existing customer's PIN, wallet binding or rewards record.
export async function cleanupWalletSignupCustomer(pool, userId) {
  const [[created]] = await pool.query('SELECT customer_id FROM customer_portal_wallet_links WHERE user_id=? AND customer_id=?', [userId, userId]);
  if (!created) return;
  await pool.query('DELETE FROM customer_portal_wallet_links WHERE user_id=? AND customer_id=?', [userId, userId]);
  await pool.query('DELETE FROM customer_portal_auth WHERE customer_id=? AND pin_hash=?', [userId, '!wallet-only']);
  await pool.query("DELETE FROM entity_records WHERE entity_name='Customer' AND id=?", [userId]);
}
