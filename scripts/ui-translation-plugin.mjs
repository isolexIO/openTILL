import {createHash} from 'node:crypto';

export const UI_TRANSLATION_HOOK='@/lib/i18n/useStaticTranslation';
export const UI_TRANSLATION_ATTRIBUTES=new Set(['title','placeholder','alt','aria-label','aria-description','aria-valuetext','label','description','children','loadingText','emptyText']);
const excludedTags=new Set(['code','pre','script','style','textarea']);
const currencyOrToken=/[$€£¥₹₿]|\b(?:USD|USDC|DUC|SOL|BTC|ETH|SEEKER|USDT|EUR|GBP|CAD|AUD)\b/g;
const priceLabelWords=new Set(['price','prices','total','subtotal','amount','balance','rate','fee','fees','cost','from','starting','at','per','each','monthly','yearly','daily','weekly','month','months','year','years','day','days','week','weeks','hour','hours','annual','annually','billing','cycle','unit','units']);
const brandOnly=/^(?:opentill(?:\s+(?:pay|payments|pos|wallet|marketplace))?|stripe(?:\s+terminal)?|north(?:\s+payments)?|shift4|cardpointe?|paypal|moonpay(?:\s+commerce)?|solana(?:\s+pay)?|solflare|jupiter|phantom|walletconnect|reown|sns|freename|reactr\s*☢️?|smpf(?:\s+wallet)?|mercury|isolex(?:\s+corporation)?|amazon|google|facebook|instagram|youtube|tiktok|linkedin|twitter|x)$/i;

export function uiSourceId(source){return createHash('sha256').update(source,'utf8').digest('hex');}
export function uiSourceExclusion(source){
 if(typeof source!=='string'||!source.trim()||!/[A-Za-z]/.test(source))return 'empty_or_nonlinguistic';
 if(source.length>1400)return 'long_content';
 const text=source.trim();
 if(/(?:https?:\/\/|www\.|mailto:|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|^[a-z]+:\/\/)/i.test(text))return 'url_or_email';
 // Standalone financial values and price labels stay literal. Sentences that
 // explain payments can be localized; the server protects their exact amounts,
 // percentages and currency/token identifiers before calling the provider.
 if(text.match(currencyOrToken)){
  const remainder=text.replace(currencyOrToken,'').replace(/[\d\s.,:+\-–—/(){}%]+/g,' ').trim();
  if(!remainder||remainder.split(/\s+/).every(word=>priceLabelWords.has(word.toLowerCase())))return 'currency_or_token';
 }
 if(/^[a-f0-9]{16,}$/i.test(text)||/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(text)||/^[1-9A-HJ-NP-Za-km-z]{32,}$/.test(text)||/^(?:[a-z0-9_-]+[./:]){2,}[a-z0-9_.:/-]+$/i.test(text))return 'identifier';
 if(brandOnly.test(text))return 'brand_only';
 return null;
}
export function uiTranslationFileAllowed(filename=''){
 const name=filename.replaceAll('\\','/').split('?')[0];
 return /\.[jt]sx?$/.test(name)&&name.includes('/src/')&&!/\/(?:lib\/i18n|components\/ui)\//.test(name)&&!/(?:\.(?:test|spec)\.[jt]sx?$|\/__tests__\/)/.test(name);
}
// Match JSX's whitespace semantics, including indentation removal and spaces
// between nonempty lines. Neither hashing nor rendering trims the final string.
export function normalizeJSXText(value){
 const lines=value.split(/\r\n|\n|\r/);
 let last=0;for(let i=0;i<lines.length;i++)if(/[^ \t]/.test(lines[i]))last=i;
 return lines.map((line,i)=>{
  let text=line.replaceAll('\t',' ');
  if(i)text=text.replace(/^ +/,'');
  if(i<lines.length-1)text=text.replace(/ +$/,'');
  return text&&i!==last?text+' ':text;
 }).join('');
}
function reactCallName(path){
 const callee=path.node.callee;
 if(callee.type==='Identifier'){
  const binding=path.scope.getBinding(callee.name),specifier=binding?.path;
  return specifier?.isImportSpecifier()&&specifier.parentPath.node.source?.value==='react'?specifier.node.imported.name:null;
 }
 if(callee.type==='MemberExpression'&&!callee.computed&&callee.object.type==='Identifier'){
  const binding=path.scope.getBinding(callee.object.name),specifier=binding?.path;
  return !binding&&callee.object.name==='React'||(specifier?.isImportDefaultSpecifier()||specifier?.isImportNamespaceSpecifier())&&specifier.parentPath.node.source?.value==='react'?callee.property.name:null;
 }
 return null;
}
function componentName(path){
 if(path.node.async||path.node.generator)return null;
 if(path.isFunctionDeclaration())return /^[A-Z]/.test(path.node.id?.name||'')?path.node.id.name:path.parentPath?.isExportDefaultDeclaration()?'default':null;
 if(!path.isFunctionExpression()&&!path.isArrowFunctionExpression())return null;
 let parent=path.parentPath,child=path.node;
 while(parent?.isCallExpression()){
  if(!['memo','forwardRef'].includes(reactCallName(parent))||parent.node.arguments[0]!==child)return null;
  child=parent.node;parent=parent.parentPath;
 }
 if(parent?.isVariableDeclarator()&&parent.node.id.type==='Identifier'&&/^[A-Z]/.test(parent.node.id.name))return parent.node.id.name;
 return parent?.isExportDefaultDeclaration()?'default':null;
}
function componentOwner(path){
 let child=path;
 for(let current=path.parentPath;current;child=current,current=current.parentPath){
  if(current.isClassMethod?.()||current.isClassPrivateMethod?.())return null;
  if(!current.isFunction())continue;
  const name=componentName(current);if(!name)continue;
  // Parameter defaults run before the hook declaration in the component body.
  if(child.key!=='body')return null;
  // PascalCase helpers called as ordinary functions are not safe hook owners.
  const binding=name==='default'?null:current.scope.parent?.getBinding(name);
  if(binding?.referencePaths.some(reference=>reference.parentPath.isCallExpression()&&reference.parentPath.node.callee===reference.node))continue;
  return current;
 }
 return null;
}
function skipContext(path){
 for(let current=path;current;current=current.parentPath){
  if(!current.isJSXElement?.())continue;
  const opening=current.node.openingElement,name=opening.name.type==='JSXIdentifier'?opening.name.name:null;
  if(excludedTags.has(name))return 'code_or_input_content';
  if(name==='option'&&!opening.attributes.some(attr=>attr.type==='JSXAttribute'&&attr.name.name==='value'))return 'implicit_option_value';
  for(const attr of opening.attributes){
   if(attr.type!=='JSXAttribute')continue;
   if(attr.name.name==='translate'&&attr.value?.value==='no'||attr.name.name==='data-no-translate'||attr.name.name==='className'&&typeof attr.value?.value==='string'&&/(?:^|\s)notranslate(?:\s|$)/.test(attr.value.value))return 'explicit_opt_out';
  }
 }
 return null;
}

export default function uiTranslationPlugin(api){
 const t=api.types;
 return {name:'opentill-static-ui-translation',pre(){this.ui={sources:new Map(),owners:new Map(),skipped:{},text_occurrences:0,attribute_occurrences:0};},visitor:{
  Program:{
   enter(path,state){state.ui.enabled=uiTranslationFileAllowed(state.file.opts.filename);state.ui.program=path;},
   exit(path,state){
    const info=state.ui;
    if(info.owners.size){
     const hook=path.scope.generateUidIdentifier('useStaticTranslation');
     path.unshiftContainer('body',t.importDeclaration([t.importSpecifier(hook,t.identifier('useStaticTranslation'))],t.stringLiteral(UI_TRANSLATION_HOOK)));
     for(const {path:owner,identifier,memoDependencies}of info.owners.values()){
      for(const dependency of memoDependencies)if(!dependency.node.elements.some(element=>t.isIdentifier(element,{name:identifier.name})))dependency.pushContainer('elements',t.cloneNode(identifier));
      if(!owner.get('body').isBlockStatement())owner.get('body').replaceWith(t.blockStatement([t.returnStatement(owner.node.body)]));
      owner.get('body').unshiftContainer('body',t.variableDeclaration('const',[t.variableDeclarator(identifier,t.callExpression(hook,[]))]));
     }
    }
    state.file.metadata.uiTranslation={enabled:info.enabled,sources:Object.fromEntries(info.sources),components:info.owners.size,text_occurrences:info.text_occurrences,attribute_occurrences:info.attribute_occurrences,skipped:info.skipped};
   },
  },
  JSXText(path,state){
   if(!state.ui.enabled)return;
   const source=normalizeJSXText(path.node.value),call=translationCall(path,state,source,'text_occurrences');
   if(call)path.replaceWith(t.jsxExpressionContainer(call));
  },
  JSXAttribute(path,state){
   if(!state.ui.enabled||!UI_TRANSLATION_ATTRIBUTES.has(path.node.name.name))return;
   const value=path.get('value');
   if(value.isStringLiteral()){
    const call=translationCall(path,state,value.node.value,'attribute_occurrences');
    if(call)value.replaceWith(t.jsxExpressionContainer(call));
   }else if(value.isJSXExpressionContainer())translateExpression(value.get('expression'),state,'attribute_occurrences');
  },
  JSXExpressionContainer(path,state){
   if(!state.ui.enabled||path.parentPath.isJSXAttribute())return;
   if(path.parentPath.isJSXElement()||path.parentPath.isJSXFragment())translateExpression(path.get('expression'),state,'text_occurrences');
  },
 }};
 function translationCall(path,state,source,kind){
  const info=state.ui,reason=uiSourceExclusion(source)||skipContext(path);
  if(reason){if(source.trim())info.skipped[reason]=(info.skipped[reason]||0)+1;return null;}
  const owner=componentOwner(path);
  if(!owner){info.skipped.outside_react_function=(info.skipped.outside_react_function||0)+1;return null;}
  const memoDependencies=[];
  for(let current=path.parentPath;current&&current!==owner;current=current.parentPath){
   if(!current.isCallExpression()||!['useMemo','useCallback'].includes(reactCallName(current)))continue;
   const args=current.get('arguments'),callback=args[0],dependency=args[1];
   if(!callback?.isFunction()||!path.findParent(parent=>parent===callback)||!dependency||dependency.isNullLiteral()||dependency.isIdentifier({name:'undefined'}))continue;
   if(!dependency.isArrayExpression()){info.skipped.memo_dependency_expression=(info.skipped.memo_dependency_expression||0)+1;return null;}
   memoDependencies.push(dependency);
  }
  let entry=info.owners.get(owner.node);
  if(!entry){entry={path:owner,identifier:owner.scope.generateUidIdentifier('translateUi'),memoDependencies:new Set()};info.owners.set(owner.node,entry);}
  for(const dependency of memoDependencies)entry.memoDependencies.add(dependency);
  const id=uiSourceId(source);info.sources.set(id,source);info[kind]++;
  return t.callExpression(t.cloneNode(entry.identifier),[t.stringLiteral(id),t.stringLiteral(source)]);
 }
 function translateExpression(path,state,kind){
  if(path.isStringLiteral()){
   const call=translationCall(path,state,path.node.value,kind);if(call)path.replaceWith(call);
  }else if(path.isTemplateLiteral()&&!path.node.expressions.length){
   const call=translationCall(path,state,path.node.quasis.map(part=>part.value.cooked??part.value.raw).join(''),kind);if(call)path.replaceWith(call);
  }else if(path.isConditionalExpression()){
   translateExpression(path.get('consequent'),state,kind);translateExpression(path.get('alternate'),state,kind);
  }else if(path.isLogicalExpression())translateExpression(path.get('right'),state,kind);
  else if(path.isArrayExpression())for(const element of path.get('elements'))if(element.node&&!element.isSpreadElement())translateExpression(element,state,kind);
 }
}
