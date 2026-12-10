const rtl = new Set(['ar','fa','he','ur','ps','sd','ug','yi','dv','ckb','nqo','ks','bal','bqi','mzn','lrc','prs']);
const canonical = code => {try{return Intl.getCanonicalLocales(String(code).replaceAll('_','-'))[0];}catch{return '';}};
export function languageDirection(code) {
  const value=canonical(code),script=value.split('-').find(part=>/^[A-Z][a-z]{3}$/.test(part));
  if(script)return ['Arab','Hebr','Thaa','Nkoo','Adlm','Rohg','Syrc'].includes(script)?'rtl':'ltr';
  try{const locale=new Intl.Locale(value),direction=locale.getTextInfo?.().direction||locale.textInfo?.direction;if(direction)return direction;}catch{}
  return rtl.has(value.split('-')[0])?'rtl':'ltr';
}
export function manualLanguageKey(code) {
  if(['zh','zh-CN','zh-Hans'].includes(code))return 'zh';
  return ['en','es','fr','de','pt','ar'].includes(code)?code:null;
}
export function languageChoices(builtins,provider=[]) {
  const result=new Map();
  const add=(code,name,manual=false)=>{
    if(typeof code!=='string'||!canonical(code))return;
    const normalized=code==='zh'?'zh-CN':canonical(code),prior=result.get(normalized);
    let label=name||normalized;
    let englishName=name||normalized;try{englishName=new Intl.DisplayNames(['en'],{type:'language'}).of(normalized)||englishName;}catch{}
    if(!manual){try{label=new Intl.DisplayNames([normalized],{type:'language'}).of(normalized)||label;}catch{}}
    if(normalized==='zh-CN')label='简体中文';if(normalized==='zh-TW')label='繁體中文';
    result.set(normalized,{code:prior?.code||(code==='zh'?'zh-CN':code),label:prior?.label||label,name:name||prior?.name||label,englishName,dir:languageDirection(normalized),manual:prior?.manual||manual,automatic:!manual||prior?.automatic===true,apiCode:manual?prior?.apiCode:code});
  };
  builtins.forEach(item=>add(item.code,item.label,true));provider.forEach(item=>add(item.code,item.name));
  return [...result.values()].sort((a,b)=>a.code==='en'?-1:b.code==='en'?1:a.name.localeCompare(b.name));
}
export function resolveLanguage(preferences,choices,fallback='en') {
  for(const raw of Array.isArray(preferences)?preferences:[preferences]){
    const value=canonical(raw);if(!value)continue;
    const exact=choices.find(item=>canonical(item.code)===value);if(exact)return exact.code;
    if(value.startsWith('zh')){
      const traditional=/Hant|-(TW|HK|MO)(-|$)/.test(value);
      const wanted=traditional?['zh-TW','zh-Hant']:['zh-CN','zh-Hans','zh'];
      const found=choices.find(item=>wanted.includes(item.code));if(found)return found.code;
      continue; // Never silently substitute Simplified for Traditional Chinese.
    }
    const base=value.split('-')[0],alias=base==='no'?'nb':base;
    const match=choices.find(item=>canonical(item.code)===alias)||choices.find(item=>canonical(item.code).split('-')[0]===alias);
    if(match)return match.code;
  }
  return fallback;
}
