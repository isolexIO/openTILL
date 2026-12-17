import { flockActivationId } from './flock-invitations.js';
import { operatorAllowed, invitedOperatorAllowed, operatorMembership, requireFlockUser } from './flock-store.js';
import { digest } from './flock-relay.js';
import { fail } from './workflow-store.js';

const eligible = user => operatorAllowed(user) || invitedOperatorAllowed(user);
const invalid = () => fail(401,'This operator invitation is no longer valid. Request a new invitation.');
const binding = (id,user,node) => digest(JSON.stringify([id,user.id,user.email,user.role,user.status,node]));

// Only the original link can start this challenge. Keep the raw invitation,
// email and the operator's profile out of the stored challenge.
export async function operatorActivation(db, token, id, user) {
  if (!eligible(user)) throw invalid();
  const [nodes] = await db.query("SELECT id FROM flock_nodes WHERE operator_id=? AND status='pending'",[user.id]);
  const node = nodes.find(row => flockActivationId(token,user,row.id) === id);
  if (!node) throw invalid();
  return {node:node.id, binding:binding(id,user,node.id)};
}

// Called under the same user and token locks as wallet activation.
export async function checkOperatorActivation(db, token, user, proof) {
  if (!eligible(user) || !proof || proof.binding !== binding(token.id,user,proof.node)) throw invalid();
  const [nodes] = await db.query("SELECT id FROM flock_nodes WHERE id=? AND operator_id=? AND status='pending' FOR UPDATE",
    [proof.node,user.id]);
  if (!nodes.length) throw invalid();
}

// Only a wallet-proven openTILL session can view or rotate credentials.
// This opaque session marker only guards against cross-tab account changes.
export async function operatorSession(db, req) {
  requireFlockUser(req);
  if (!await operatorMembership(db,req))
    throw fail(403,'Sign in with the wallet linked to your assigned Flock account.');
  const marker = digest('flock-dashboard:' + req.get('Authorization'));
  if (['code','add_node'].includes(req.body?.action) && req.body.session_id !== marker)
    throw fail(409,'Your sign-in changed. Refresh the dashboard before changing a node.');
  return marker;
}
