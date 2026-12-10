const getAppParamValue = (paramName, fallback) => {
  if (typeof window === 'undefined') return fallback ?? null;
  const params = new URLSearchParams(window.location.search);
  const value = params.get(paramName);
  if (value) {
    params.delete(paramName);
    window.history.replaceState({}, document.title, `${window.location.pathname}${params.toString() ? `?${params}` : ''}${window.location.hash}`);
    return value;
  }
  return fallback ?? null;
};

export const appParams = {
  appId: getAppParamValue('app_id', import.meta.env.VITE_OPENTILL_APP_ID || 'opentill-smpf'),
  serverUrl: import.meta.env.VITE_API_URL || '',
  token: getAppParamValue('access_token', null),
  fromUrl: typeof window !== 'undefined' ? window.location.href : '',
  functionsVersion: null,
};
