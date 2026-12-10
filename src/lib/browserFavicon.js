export function faviconUrl(value){
  if(typeof value!=='string')return '';
  const text=value.trim();
  if(!text||text.length>2048||/[\x00-\x20\\]/.test(text))return '';
  if(/^\/api\/uploads\/[a-f0-9-]{36}$/i.test(text))return text;
  try{const url=new URL(text);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url.href:'';}catch{return '';}
}
// Restore the site's original icons when the ambassador context is left.
export function applyBrowserFavicon(value,doc=typeof document==='undefined'?null:document){
  const href=faviconUrl(value);if(!doc||!href)return ()=>{};
  const existing=[...doc.querySelectorAll('link[rel~="icon"]')];
  const records=existing.map(node=>({node,attributes:Object.fromEntries(['href','type','sizes'].map(key=>[key,node.getAttribute(key)]))}));
  const created=existing.length===0?doc.createElement('link'):null;
  if(created){created.setAttribute('rel','icon');doc.head.appendChild(created);}
  for(const node of created?[created]:existing){node.setAttribute('href',href);node.removeAttribute('type');node.removeAttribute('sizes');}
  return ()=>{
    if(created&&created.getAttribute('href')===href)created.remove();
    for(const {node,attributes} of records){
      if(node.getAttribute('href')!==href)continue;
      for(const [key,value] of Object.entries(attributes)){if(value===null)node.removeAttribute(key);else node.setAttribute(key,value);}
    }
  };
}
