const base = (import.meta.env?.VITE_API_URL || '').replace(/\/$/, '');
export function trainingToken() {
  try {return localStorage.getItem('opentill_access_token') || localStorage.getItem('dealerToken');} catch {return null;}
}
export async function trainingRequest(moduleId, body, expectedToken) {
  const token = trainingToken();
  if (expectedToken !== undefined && expectedToken !== token) throw Object.assign(new Error('Your account changed. Reloading training progress.'), {code:'TRAINING_SESSION_CHANGED'});
  if (!token) throw Object.assign(new Error('Sign in to save your progress.'), {status:401});
  const response = await fetch(base + '/api/ambassador-training' + (moduleId ? '/modules/' + encodeURIComponent(moduleId) : ''), {
    method: body ? 'POST' : 'GET', cache:'no-store', signal:AbortSignal.timeout(15000),
    headers: {Authorization:'Bearer '+token, ...(body ? {'Content-Type':'application/json'} : {})},
    ...(body ? {body:JSON.stringify(body)} : {}),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Training progress could not be saved.'), {status:response.status});
  return data;
}
