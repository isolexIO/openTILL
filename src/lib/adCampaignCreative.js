import {AD_PLACEMENTS,adCampaignPlacements} from '../../shared/ad-commerce-policy.js';

const placementOrder = new Map(AD_PLACEMENTS.map((item,index)=>[item.id,index]));
const knownPlacement = value => placementOrder.has(value);
const sortPlacements = placements => [...placements].sort((a,b)=>placementOrder.get(a.placement)-placementOrder.get(b.placement));

export const emptyAdCreative = () => ({id:null,title:'',link_url:'',placements:[]});

export function adCreativeFromCampaign(campaign) {
  return {
    id:campaign.id,title:campaign.title||'',link_url:campaign.link_url||'',
    placements:adCampaignPlacements(campaign).map(item=>({placement:item.placement,media_id:item.media_id||'',content_url:item.content_url||'',type:item.type||'image'})),
  };
}

export function setAdCreativePlacement(creative,placement,selected) {
  if(!knownPlacement(placement))throw Error('Choose a supported advertising placement.');
  const remaining=creative.placements.filter(item=>item.placement!==placement);
  const existing=creative.placements.find(item=>item.placement===placement);
  return {...creative,placements:sortPlacements(selected?[...remaining,existing||{placement,media_id:'',content_url:'',type:'image'}]:remaining)};
}

export function setAdPlacementMedia(creative,placement,media) {
  return {...creative,placements:creative.placements.map(item=>item.placement===placement?{...item,media_id:media.media_id,content_url:media.content_url,type:media.type}:item)};
}

export function isAdCreativeComplete(creative) {
  const rows=creative?.placements;
  return !!creative?.title?.trim()&&Array.isArray(rows)&&rows.length>0&&rows.length<=AD_PLACEMENTS.length
    &&new Set(rows.map(item=>item.placement)).size===rows.length
    &&rows.every(item=>knownPlacement(item.placement)&&typeof item.media_id==='string'&&item.media_id.length>0);
}

export function adDraftInput(creative) {
  if(!isAdCreativeComplete(creative))throw Error('Add a title, select at least one placement and upload media for every selected placement.');
  const link=creative.link_url.trim();
  if(link){let url;try{url=new URL(link);}catch{throw Error('Use a complete HTTPS destination link.');}if(url.protocol!=='https:'||url.username||url.password)throw Error('Use a complete HTTPS destination link.');}
  return {
    ...(creative.id?{id:creative.id}:{}),title:creative.title.trim(),link_url:link,
    placements:sortPlacements(creative.placements).map(item=>({placement:item.placement,media_id:item.media_id})),
  };
}

function cents(value) {
  const text=String(value??'');
  if(!/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(text))return null;
  const [dollars,fraction='']=text.split('.');
  const result=Number(dollars)*100+Number(fraction.padEnd(2,'0'));
  return result>0?result:null;
}

export function adCampaignPricing(creative,catalog,snapshot=null) {
  const purchased=snapshot?adCampaignPlacements(snapshot):[];
  const rows=creative.placements.map(item=>{
    const rate=catalog?.placements?.find(rate=>rate.id===item.placement);
    const terms=purchased.find(term=>term.placement===item.placement);
    const usd_amount=terms?.usd_amount??rate?.usd_price;
    const duration_days=terms?.duration_days??rate?.duration_days;
    const amountCents=cents(usd_amount);
    return {placement:item.placement,label:rate?.label||AD_PLACEMENTS.find(row=>row.id===item.placement)?.label||item.placement,usd_amount,duration_days,amountCents,available:rate?.enabled===true&&amountCents!==null&&Number.isInteger(duration_days)&&duration_days>0&&duration_days<=365};
  });
  const allPriced=rows.length>0&&rows.every(row=>row.amountCents!==null);
  const totalCents=allPriced?rows.reduce((sum,row)=>sum+row.amountCents,0):null;
  const totalUSD=totalCents!==null?(totalCents/100).toFixed(2):null;
  const limitExceeded=totalCents!==null&&totalCents>99999999;
  return {rows,totalUSD,limitExceeded,purchasable:!limitExceeded&&rows.length>0&&rows.every(row=>row.available)};
}
