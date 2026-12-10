export const GUIDE_AUDIENCES=Object.freeze([
  ['all','Complete public guide'],['merchant','Merchant and staff'],['customer','Customer'],
  ['ambassador','Ambassador'],['builder','Builder'],['driver','Driver'],
]);

export function guideRole(role){
  if(['merchant','merchant_owner','merchant_admin','merchant_manager','merchant_staff','staff','employee','cashier','manager','kitchen'].includes(role))return 'merchant';
  if(['driver','delivery'].includes(role))return 'driver';
  if(role==='builder')return 'builder';
  if(['ambassador','dealer_admin','dealer_staff'].includes(role))return 'ambassador';
  return role==='customer'?'customer':'all';
}

const slug=title=>title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
export function parsePublicGuide(markdown){
  if(typeof markdown!=='string'||markdown.length>500000||!/^# openTILL User Guide\r?$/m.test(markdown))throw Error('The public guide is unavailable. Please try again.');
  const updated=markdown.match(/^Updated (\d{4}-\d{2}-\d{2})\s*$/m)?.[1];
  const sections=[];let section=null,article=null,lines=[];
  const finishArticle=()=>{if(article){article.content=lines.join('\n').trim();if(!article.content)throw Error('The public guide contains an empty article.');section.content.push(article);}article=null;lines=[];};
  for(const line of markdown.replace(/\r\n/g,'\n').split('\n')){
    if(line.startsWith('## ')){
      finishArticle();const title=line.slice(3).trim();section={id:slug(title),title,content:[]};sections.push(section);
    }else if(line.startsWith('### ')){
      if(!section)throw Error('The public guide contains an article without a section.');
      finishArticle();article={title:line.slice(4).trim(),content:''};
    }else if(article)lines.push(line);
  }
  finishArticle();
  if(!updated||!sections.length||sections.some(item=>!item.id||!item.content.length||new Set(item.content.map(a=>a.title)).size!==item.content.length)||new Set(sections.map(item=>item.id)).size!==sections.length)throw Error('The public guide is incomplete. Please try again.');
  return {updated,sections};
}

// Public documentation only: an account role selects relevant help, never an admin dataset.
const audiencesForSection={
  'customer-guide':['customer'],
  'pos-operations':['merchant','ambassador'],
  'solana-pay':['merchant','customer','ambassador'],
  'card-payments-terminals':['merchant','ambassador'],
  'north-merchant-payments':['merchant','ambassador'],
  'moonpay-merchant-cards-usdc-settlement':['merchant','ambassador'],
  'paypal-chip-card-checkout':['merchant','ambassador'],
  'invoices-automatic-billing':['merchant','customer'],
  'online-mobile-checkout':['merchant','customer'],
  'receipts-display-branding':['merchant','ambassador'],
  'products-inventory-customers':['merchant','ambassador'],
  'staff-settings-reports':['merchant'],
  'motherboard-marketplace-subscriptions':['merchant','builder','ambassador'],
  'delivery-driver-workflows':['merchant','driver'],
  'builders-chip-submissions':['builder'],
  'ambassador-program-tools':['ambassador'],
  'ambassador-msp-applications-payouts':['ambassador'],
  'sns-names-domains-optional-tools':['merchant','ambassador','builder'],
  'pizzeria-graphical-pizza-builder':['merchant','ambassador'],
  'gas-stations-forecourt-training':['merchant','ambassador'],
};
export function guideSections(sections,role){
  const audience=guideRole(role);
  return audience==='all'?sections:sections.filter(section=>!audiencesForSection[section.id]||audiencesForSection[section.id].includes(audience));
}
export function searchGuide(sections,query){
  const q=String(query||'').trim().toLowerCase();
  return sections.map(section=>({...section,content:!q||section.title.toLowerCase().includes(q)?section.content:section.content.filter(article=>(article.title+' '+article.content).toLowerCase().includes(q))})).filter(section=>section.content.length);
}
