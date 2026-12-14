import {useEffect,useMemo,useState} from 'react';
import ReactMarkdown from 'react-markdown';
import {Card,CardContent,CardHeader,CardTitle} from '@/components/ui/card';
import {Input} from '@/components/ui/input';
import {Tabs,TabsContent,TabsList,TabsTrigger} from '@/components/ui/tabs';
import {Search,Download,HelpCircle,BookOpen} from 'lucide-react';
import {ScrollArea} from '@/components/ui/scroll-area';
import {GUIDE_AUDIENCES,guideRole,guideSections,parsePublicGuide,searchGuide} from './userGuidePolicy';

const markdownComponents={
  p:({children})=><p className="leading-relaxed">{children}</p>,
  ul:({children})=><ul className="list-disc space-y-2 pl-6">{children}</ul>,
  ol:({children})=><ol className="list-decimal space-y-2 pl-6">{children}</ol>,
  a:({href,children})=><a href={href} className="break-words font-medium text-blue-700 underline dark:text-blue-300" {...(href?.startsWith('https://')?{target:'_blank',rel:'noopener noreferrer'}:{})}>{children}</a>,
  pre:({children})=><pre dir="ltr" translate="no" className="max-w-full select-all whitespace-pre-wrap rounded-lg bg-slate-950 p-3 text-sm leading-6 text-cyan-50 [overflow-wrap:anywhere] [&>code]:bg-transparent [&>code]:p-0">{children}</pre>,
  code:({children})=><code translate="no" className="break-words rounded bg-slate-100 px-1 text-sm dark:bg-slate-800">{children}</code>,
};

export default function UserManual({user,audience,audienceLabel}){
  const [query,setQuery]=useState(''),[selected,setSelected]=useState('');
  const [guide,setGuide]=useState(null),[error,setError]=useState(''),[reload,setReload]=useState(0);
  const group=audience||guideRole(user?.role);
  const label=audienceLabel||GUIDE_AUDIENCES.find(([id])=>id===group)?.[1]||'Complete public guide';
  useEffect(()=>{
    const controller=new AbortController();
    setError('');setGuide(null);
    fetch('/opentill-user-guide.md',{signal:controller.signal,cache:'no-cache'})
      .then(async response=>{if(!response.ok)throw Error('The guide could not be loaded.');return parsePublicGuide(await response.text());})
      .then(value=>{if(!controller.signal.aborted)setGuide(value);})
      .catch(failure=>{if(!controller.signal.aborted)setError(failure.message||'The guide could not be loaded.');});
    return ()=>controller.abort();
  },[reload]);
  const available=useMemo(()=>guideSections(guide?.sections||[],group),[guide,group]);
  const filtered=useMemo(()=>searchGuide(available,query),[available,query]);
  const active=filtered.some(section=>section.id===selected)?selected:filtered[0]?.id||'';
  const count=filtered.reduce((total,section)=>total+section.content.length,0);

  return <div className="space-y-6">
    <div className="rounded-xl bg-gradient-to-r from-blue-700 to-indigo-700 p-5 text-white sm:p-6">
      <h1 className="text-2xl font-bold sm:text-3xl">openTILL User Guide</h1>
      <p className="mt-2 text-blue-100">{label}{guide&&` · Updated ${guide.updated}`}</p>
      <p className="mt-3 text-sm">Learn the tools available to your account, from your first sale to wallets, referrals and advertising. Follow the live availability shown in the app.</p>
      <a href="/opentill-user-guide.md" download className="mt-4 inline-flex items-center gap-2 rounded-md bg-white px-4 py-2 font-medium text-blue-800"><Download className="h-4 w-4"/>Download public guide (.md)</a>
    </div>
    {error?<Card><CardContent className="space-y-3 p-6"><p role="alert">{error} You can also use the download link above.</p><button className="font-medium text-blue-700 underline dark:text-blue-300" onClick={()=>setReload(value=>value+1)}>Retry loading guide</button></CardContent></Card>:!guide?<p role="status" className="p-6 text-gray-600 dark:text-gray-300">Loading the public guide…</p>:<>
      <div className="relative"><Search className="absolute left-3 top-3.5 h-5 w-5 text-gray-500"/><Input aria-label="Search user guide" placeholder="Search payments, wallet recovery, advertising, referrals…" value={query} onChange={event=>setQuery(event.target.value)} className="h-12 pl-10"/></div>
      <p aria-live="polite" className="text-sm text-gray-600 dark:text-gray-300">{count} matching articles in {filtered.length} sections</p>
      {!filtered.length?<Card><CardContent className="p-6"><p>No guide articles match “{query}”. Try a shorter term or clear the search.</p><button className="mt-3 text-blue-700 underline dark:text-blue-300" onClick={()=>setQuery('')}>Clear search</button></CardContent></Card>:
        <Tabs orientation="vertical" value={active} onValueChange={setSelected} className="flex flex-col gap-5 md:flex-row">
          <aside className="shrink-0 md:w-64"><ScrollArea className="h-64 md:h-[65vh]"><TabsList aria-label="User guide sections" className="flex h-auto flex-col items-stretch gap-1 bg-transparent p-0">
            {filtered.map(section=><TabsTrigger key={section.id} value={section.id} className="w-full justify-start gap-3 whitespace-normal px-3 py-3 text-left data-[state=active]:bg-blue-100 dark:data-[state=active]:bg-blue-950"><BookOpen className="h-5 w-5 shrink-0 text-blue-700 dark:text-blue-300"/><span>{section.title}</span></TabsTrigger>)}
          </TabsList></ScrollArea></aside>
          <div className="min-w-0 flex-1">{filtered.map(section=><TabsContent key={section.id} value={section.id} className="mt-0"><Card><CardHeader><CardTitle>{section.title}</CardTitle></CardHeader><CardContent className="space-y-6">
            {section.content.map(article=><article key={article.title} className="border-b pb-5 last:border-0 last:pb-0"><h3 className="mb-3 text-lg font-semibold">{article.title}</h3><div className="space-y-3 break-words text-gray-700 dark:text-gray-300"><ReactMarkdown skipHtml components={markdownComponents}>{article.content}</ReactMarkdown></div></article>)}
          </CardContent></Card></TabsContent>)}</div>
        </Tabs>}
    </>}
    <Card><CardContent className="flex items-start gap-3 p-5"><HelpCircle className="h-6 w-6 shrink-0 text-blue-700"/><div><h2 className="font-semibold">Need help with your account?</h2><p className="mt-1 text-sm text-gray-600 dark:text-gray-300">Use Support or the community to explain the page, time and issue. Never share card data, wallet secrets, PINs or passwords.</p><a href="/Community" className="mt-2 inline-block text-sm font-medium text-blue-700 underline dark:text-blue-300">Visit community support</a></div></CardContent></Card>
  </div>;
}
