import React,{createContext,useState,useEffect,useCallback,useContext,useRef,useMemo} from 'react';
import {LANGUAGES,translations} from './translations';
import {languageAdditions} from './languageAdditions';
import {languageChoices,resolveLanguage,manualLanguageKey} from './localePolicy';
import {createTranslationClient} from './translationClient';
import keyIds from './generated-key-ids.json';

const LanguageContext=createContext(null),STORAGE_KEY='opentill_language';
const dictionaries=Object.fromEntries(Object.keys(translations).map(code=>[code,{...translations[code],...languageAdditions[code]}]));
const builtinChoices=languageChoices(LANGUAGES);
const manualSources=Object.fromEntries(Object.entries(dictionaries).map(([code,dict])=>{
  const map=new Map();
  for(const [key,source] of Object.entries(dictionaries.en))if(dict[key])map.set(source,map.has(source)&&map.get(source)!==dict[key]?null:dict[key]);
  return [code,map];
}));
function preferences(){
  try{const saved=localStorage.getItem(STORAGE_KEY);if(saved)return [saved];}catch{}
  try{return navigator.languages?.length?navigator.languages:[navigator.language||'en'];}catch{return ['en'];}
}
export function LanguageProvider({children}){
  const preferred=useRef(null);if(!preferred.current)preferred.current=preferences();
  const chosen=useRef(false);
  const [languages,setLanguages]=useState(builtinChoices),[language,setLanguageState]=useState(()=>resolveLanguage(preferred.current,builtinChoices));
  const [configured,setConfigured]=useState(false),[availability,setAvailability]=useState('loading'),[revision,refresh]=useState(0);
  const [client]=useState(()=>createTranslationClient({notify:()=>refresh(value=>value+1)}));
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/api/public/translations/languages',{credentials:'omit',signal:controller.signal}).then(async response=>{
      const data=await response.json();if(!response.ok||data.success!==true)throw Error('Unavailable');
      if(controller.signal.aborted)return;
      const remote=Array.isArray(data.languages)?data.languages.filter(item=>typeof item.code==='string'&&typeof item.name==='string'):[];
      const choices=languageChoices(LANGUAGES,remote);
      client.configure(data.configured===true,remote.map(item=>item.code));
      setLanguages(choices);setConfigured(data.configured===true);setAvailability(data.configured?'ready':'setup');
      if(!chosen.current)setLanguageState(resolveLanguage(preferred.current,choices));
    }).catch(()=>{if(!controller.signal.aborted)setAvailability('unavailable');});
    return()=>controller.abort();
  },[client]);
  const dir=languages.find(item=>item.code===language)?.dir||'ltr';
  const apiLanguage=languages.find(item=>item.code===language)?.apiCode||language;
  useEffect(()=>{document.documentElement.lang=language;document.documentElement.dir=dir;},[language,dir]);
  const setLanguage=useCallback(code=>{
    if(!languages.some(item=>item.code===code))return;
    chosen.current=true;preferred.current=[code];setLanguageState(code);
    try{localStorage.setItem(STORAGE_KEY,code);}catch{}
  },[languages]);
  const lookupStatic=useCallback((id,source)=>{
    if(language==='en')return {value:source};
    const manual=manualSources[manualLanguageKey(language)]?.get(source);
    if(manual)return {value:manual};
    const cached=client.get(apiLanguage,id);
    return {value:cached??source,missing:cached===undefined&&configured};
  },[language,apiLanguage,configured,client,revision]);
  const lookupKey=useCallback(key=>{
    const dict=dictionaries[manualLanguageKey(language)],manual=dict?.[key];
    if(manual!==undefined)return {value:manual};
    const source=dictionaries.en[key];if(source===undefined)return {value:key};
    const id=keyIds[key];return id?{...lookupStatic(id,source),id}:{value:source};
  },[language,lookupStatic]);
  const requestTranslations=useCallback(ids=>client.request(apiLanguage,ids),[apiLanguage,client]);
  const translationStatus=client.status()==='unavailable'?'unavailable':availability;
  const value=useMemo(()=>({language,setLanguage,dir,languages,configured,translationStatus,lookupKey,lookupStatic,requestTranslations}),[language,setLanguage,dir,languages,configured,translationStatus,lookupKey,lookupStatic,requestTranslations]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}
export function useLanguage(){
  const context=useContext(LanguageContext),pending=useRef(new Set());
  useEffect(()=>{if(context&&pending.current.size){const ids=[...pending.current];pending.current.clear();context.requestTranslations(ids);}});
  const t=useCallback(key=>{
    if(!context)return dictionaries.en[key]??key;
    const result=context.lookupKey(key);if(result.missing&&result.id)pending.current.add(result.id);return result.value;
  },[context]);
  const translateStatic=useCallback((id,source)=>{
    if(!context)return source;
    const result=context.lookupStatic(id,source);if(result.missing)pending.current.add(id);return result.value;
  },[context]);
  return context?{...context,t,translateStatic}:{language:'en',setLanguage:()=>{},t,translateStatic,dir:'ltr',languages:builtinChoices,configured:false,translationStatus:'setup'};
}
