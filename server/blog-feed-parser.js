import {articleText} from '../src/lib/articleText.js';

const fields=new Set(['title','description','summary','content','link']);

// Feed text is already capped at 2 MB. Search for opening tokens and then use
// literal closing-tag searches, avoiding repeated unbounded regex backtracking
// on malformed feeds containing many unclosed <item> or <title> tags.
export function blogFeedItems(xml,max=30){
  if(typeof xml!=='string'||!Number.isInteger(max)||max<1||max>30)return [];
  const lower=xml.toLowerCase(),opening=/<(item|entry)(?=[\s>])/gi,items=[];
  while(items.length<max){
    const match=opening.exec(xml);if(!match)break;
    const start=xml.indexOf('>',opening.lastIndex);if(start<0)break;
    const closing='</'+match[1].toLowerCase()+'>',end=lower.indexOf(closing,start+1);if(end<0)break;
    items.push(xml.slice(start+1,end));opening.lastIndex=end+closing.length;
  }
  return items;
}

export function blogFeedField(xml,name){
  if(typeof xml!=='string'||!fields.has(name))return '';
  const opening=new RegExp('<((?:[\\w-]+:)?'+name+')(?=[\\s/>])','i').exec(xml);if(!opening)return '';
  const start=xml.indexOf('>',opening.index+opening[0].length);if(start<0)return '';
  const end=xml.toLowerCase().indexOf('</'+opening[1].toLowerCase()+'>',start+1);if(end<0)return '';
  const value=xml.slice(start+1,end);return articleText(value.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/,'$1'));
}

export function blogFeedLink(xml){
  const text=blogFeedField(xml,'link');if(text)return text;
  if(typeof xml!=='string')return '';
  const opening=/<link(?=[\s/>])/i.exec(xml);if(!opening)return '';
  const end=xml.indexOf('>',opening.index+opening[0].length);if(end<0)return '';
  const attributes=xml.slice(opening.index+opening[0].length,end);
  return attributes.match(/\bhref\s*=\s*(["'])([^"']*)\1/i)?.[2]||'';
}
