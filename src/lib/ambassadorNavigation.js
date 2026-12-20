import {MERCURY_REFERRAL} from './mercuryReferral.js';

export const AMBASSADOR_TOOL_GROUPS = [
  {id:'grow',label:'Find & grow',description:'Build your pipeline and share your co-branded story.',tone:'emerald',tools:[
    {id:'leads',label:'Leads & follow-up',description:'Track prospects, manage next steps and share your merchant invitation.',icon:'Target'},
    {id:'mining',label:'Prospect mining',description:'Find relevant businesses, send prospects to your phone and add qualified leads.',icon:'Search'},
    {id:'marketing',label:'AI marketing',description:'Create and refine messages, campaigns and social content.',icon:'Sparkles'},
    {id:'advertise',label:'Advertise with DUC',description:'Choose placements, fund a campaign and submit it for admin approval.',icon:'Sparkles',href:'/Advertise'},
    {id:'brochures',label:'Brochures & QR codes',description:'Share your referral-linked brochure and mobile-friendly QR code.',icon:'FileText'},
    {id:'ambassadors',label:'Referrals & recruitment',description:'Find your ambassador referral code and grow your network.',icon:'Users'},
  ]},
  {id:'processing',label:'Merchants & processing',description:'Guide each business from introduction to approved payment setup.',tone:'blue',tools:[
    {id:'merchants',label:'My merchants',description:'View referred merchant accounts and support their next steps.',icon:'Store'},
    {id:'msp-guide',label:'MSP submission guide',description:'Learn what to collect, where to submit and how to preserve attribution.',icon:'ClipboardList',badge:'Start here'},
    {id:'shift4',label:'Shift4 applications',description:'Use your own dealer login to submit applications directly to Shift4.',icon:'CreditCard'},
    {id:'north-residuals',label:'North AppSubmit & residuals',description:'Use your assigned application profile and review compensation details.',icon:'Building2'},
  ]},
  {id:'performance',label:'Performance & payouts',description:'Understand your results and review earnings.',tone:'violet',tools:[
    {id:'analytics',label:'Merchant analytics',description:'Review performance across your referred merchant accounts.',icon:'BarChart3'},
    {id:'payouts',label:'Payout history',description:'Review card residuals, upfront bonuses and other platform earnings.',icon:'Wallet'},
    {id:'chip-commissions',label:'Chip commissions',description:'See your rate and USDC earnings from referred merchants’ paid Chip subscriptions and renewals.',icon:'Coins'},
    {id:'wallet',label:'My wallet',description:'Switch between your connected wallet and SMPF wallet in a full-screen view.',icon:'Coins',href:'/SMPFWallet',linkLabel:'My wallet — opens full screen'},
    {id:'moonpay',label:'Fund wallet',description:'Buy SOL or USDC with Stripe for your Solana wallet.',logo:'/duc-token.png',logoAlt:'SMPF wallet',href:'/FundWallet',linkLabel:'Fund your Solana wallet'},
  ]},
  {id:'learn',label:'Learn & equip',description:'Prepare for useful merchant conversations and demos.',tone:'amber',tools:[
    {id:'training',label:'Ambassador Academy',description:'Learn prospecting, merchant demos, POS features and SMPF basics.',icon:'GraduationCap'},
    {id:'devices',label:'Device Shop',description:'Compare workstations, printers, scanners and accessories for the counter.',icon:'Monitor'},
  ]},
  {id:'business',label:'Business settings',description:'Keep your brand, team and payout setup current.',tone:'slate',tools:[
    {id:'mercury',label:MERCURY_REFERRAL.title,description:MERCURY_REFERRAL.description,logo:MERCURY_REFERRAL.logo,badge:'Referral invitation',href:MERCURY_REFERRAL.url,linkLabel:'Mercury — view referral invitation on mercury.com'},
    {id:'business-details',label:'Business details',description:'Save your phone and address. Choose your city and country to receive daily leads.',icon:'Building2'},
    {id:'branding',label:'Co-branding',description:'Update your logo, favicon and brand colors.',icon:'Palette'},
    {id:'identity',label:'Identity & payout wallet',description:'Complete identity verification and connect a USDC payout wallet.',icon:'ShieldCheck'},
    {id:'domains',label:'SNS subdomain',description:'Request and manage your supported ambassador subdomain.',icon:'Globe'},
    {id:'staff',label:'Team access',description:'Manage your team through the existing account permission controls.',icon:'UserRoundCog'},
  ]},
];
export const AMBASSADOR_TOOLS=AMBASSADOR_TOOL_GROUPS.flatMap(g=>g.tools.map(t=>({...t,group:g.id})));
// Partner invitations leave the dashboard; they must never create an empty workspace.
const known=new Set(['overview','settings',...AMBASSADOR_TOOLS.filter(t=>!t.href).map(t=>t.id)]);
export function ambassadorWorkspaceState(search=''){
  const active=ambassadorToolFromSearch(search);
  return {active,open:active==='overview'?['overview']:['overview',active]};
}
export function ambassadorWorkspaceReducer(state,action){
  if(!known.has(action.id))return state;
  if(action.type==='open')return {active:action.id,open:state.open.includes(action.id)?state.open:[...state.open,action.id]};
  if(action.type==='close'&&action.id!=='overview'){
    const index=state.open.indexOf(action.id);
    if(index<0)return state;
    const open=state.open.filter(id=>id!==action.id);
    return {open,active:state.active===action.id?open[Math.max(0,index-1)]:state.active};
  }
  return state;
}
export function ambassadorToolFromSearch(search=''){
  const value=new URLSearchParams(search).get('tab');return known.has(value)?value:'overview';
}
// Preserve only the explicitly selected admin profile; never copy tokens, mining routes or arbitrary query values.
export function ambassadorToolHref(id,search=''){
  if(id==='wallet')return '/SMPFWallet';
  const params=new URLSearchParams();if(known.has(id)&&id!=='overview')params.set('tab',id);
  const selected=new URLSearchParams(search).get('dealer_id');
  if(selected&&/^[\w-]{1,100}$/.test(selected))params.set('dealer_id',selected);
  return '/DealerDashboard'+(params.size?'?'+params.toString():'');
}
export function filteredAmbassadorGroups(search='',group='all'){
  const needle=String(search).trim().toLowerCase();
  return AMBASSADOR_TOOL_GROUPS.filter(g=>group==='all'||g.id===group).map(g=>({...g,tools:g.tools.filter(t=>[g.label,t.label,t.description].some(s=>s.toLowerCase().includes(needle)))})).filter(g=>g.tools.length);
}
