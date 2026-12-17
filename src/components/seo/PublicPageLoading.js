import {createElement as h} from 'react';
import SignInLink from '../layout/SignInLink.js';
import {isMobileLaunch} from '../../lib/mobileLaunch.js';
import {PUBLIC_SITE_ORIGIN,resolvePublicSeo} from '../../../shared/public-seo-catalog.mjs';

// Capture the public HTTP metadata before PublicSeo consumes its bootstrap tag.
// No account state, storage, prices or transaction records enter this preview.
let bootstrap = null;
if (typeof document !== 'undefined') {
  try { bootstrap = JSON.parse(document.getElementById('opentill-public-seo-state')?.textContent || 'null'); }
  catch { /* Use the shared public catalog. */ }
}

const normalize = path => {
  const clean = String(path).replace(/\/+$/, '') || '/';
  const section = clean.match(/^\/brochure\/feature\/([^/]+)$/i);
  return section ? `/brochure/feature/${section[1]}` : clean.toLowerCase();
};
const publicKinds = new Set(['feature','chip','brochure']);
export function publicLoadingMetadata({pathname='/',search='',initial=bootstrap}={}) {
  const meta = resolvePublicSeo({pathname,search});
  if (meta.indexable) return meta;
  if (!publicKinds.has(meta.kind)) return null;
  try {
    const canonical = new URL(initial?.canonical);
    const samePath = normalize(initial.requestPath || canonical.pathname) === normalize(pathname);
    const ids = new URLSearchParams(search).getAll('id');
    const sameId = meta.kind !== 'chip' || ids.length === 1 && canonical.searchParams.get('id') === ids[0];
    if (initial.indexable === true && initial.status === 200 && initial.kind === meta.kind && canonical.origin === PUBLIC_SITE_ORIGIN && samePath && sameId) return initial;
  } catch { /* No valid public bootstrap for this route. */ }
  return {
    heading: 'Loading public information',
    content: ['Explore openTILL features, public guides and the marketplace while this page loads.'],
    links: [{href:'/',label:'openTILL home'},{href:'/marketplace',label:'Feature Chip marketplace'},{href:'/userguide',label:'User Guide'}],
  };
}

export default function PublicPageLoading({message='Loading interactive page…',failed=false,input,startup=false}={}) {
  const location = input || (typeof window === 'undefined' ? {} : window.location);
  const home = /^\/(?:home\/?)?$/i.test(location.pathname || '/');
  if (startup && !failed && isMobileLaunch(location)) {
    return h('main',{className:'grid min-h-screen place-items-center bg-slate-950 text-white'},
      h('div',{className:'space-y-5 text-center'},
        h('img',{src:'/duc-token.png',alt:'openTILL',className:'mx-auto h-20 w-20 object-contain'}),
        h('p',{role:'status'},'Starting openTILL…'),
        home ? h(SignInLink) : null));
  }
  if (!failed && /^\/(?:login|emaillogin)\/?$/i.test(location.pathname)) message = 'Opening wallet sign-in…';
  const meta = publicLoadingMetadata(location);
  if (!meta) return h('div',{role:failed?'alert':'status',className:'min-h-[16rem] grid place-items-center bg-slate-950 p-6 text-white'},message);
  const links = (meta.links || []).filter(link=>typeof link?.href === 'string' && /^\/(?!\/)/.test(link.href) && !/[\\\u0000-\u0020]/.test(link.href));
  const preview = h('main',{'data-public-loading':'true',className:'mx-auto max-w-6xl space-y-5 p-8 leading-relaxed'},
    h('a',{href:'/',className:'font-semibold underline'},'openTILL'),
    h('h1',{className:'text-3xl font-bold'},meta.heading || meta.title),
    ...(meta.content?.length ? meta.content : [meta.description]).filter(value=>typeof value==='string').map((text,index)=>h('p',{key:index},text)),
    links.length ? h('nav',{'aria-label':'Explore openTILL'},h('ul',{className:'space-y-2'},...links.map((link,index)=>h('li',{key:index},h('a',{href:link.href,className:'underline'},link.label))))) : null,
    h('p',{role:failed?'alert':'status',className:'text-sm'},message),
  );
  if (!startup || !home) return preview;
  return h('div',{className:'min-h-screen bg-slate-950 text-slate-100'},
    h('header',{className:'mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-4 py-2 sm:px-6'},
      h('a',{href:'/',className:'flex shrink-0 items-center gap-2 text-xl font-bold sm:text-2xl'},
        h('img',{src:'/duc-token.png',alt:'',width:32,height:32}),'openTILL'),
      h('div',{className:'mr-14 min-[1440px]:mr-0'},h(SignInLink))),
    preview);
}
