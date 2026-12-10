export const INVITATION_LOGO_URL='https://main.opentill.io/opentill-email-logo.png';

export function escapeEmailHtml(value){
  return String(value??'').replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
}

// Email clients cannot resolve site-relative image paths. Use the existing
// public openTILL logo, with explicit dimensions and a readable fallback.
export function invitationLogoHtml(){
  return `<img src="${INVITATION_LOGO_URL}" alt="openTILL logo" width="96" height="96" border="0" style="display:block;width:96px;height:96px;margin:0 auto 16px auto;" />`;
}
