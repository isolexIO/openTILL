// The deployment operator must explicitly bind this instance to its North
// agreement. Repository defaults must never route applications to an agency.
export function configuredNorthMainAgentId(env = process.env) {
  const value = env?.NORTH_MAIN_AGENT_ID;
  return typeof value === 'string' && /^[1-9]\d{0,11}$/.test(value) ? value : null;
}

export function assertConfiguredNorthProgram(program, env = process.env) {
  const agent = configuredNorthMainAgentId(env);
  if (!agent || program?.parent_agent_id !== agent) {
    throw Object.assign(new Error('Configure and reconcile the North main agent program first'), {status:409});
  }
  return agent;
}
