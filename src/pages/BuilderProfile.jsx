import {useQuery} from '@tanstack/react-query';
import {useLocation} from 'react-router-dom';
import {ArrowLeft, ArrowUpRight, Code2, Github, Globe, Layers} from 'lucide-react';
import {openTILL} from '@/api/openTILLClient';
import {ChipGrid} from '@/components/marketplace/ChipMarketCard';

function publicLink(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export default function BuilderProfile() {
  const {search} = useLocation();
  const id = new URLSearchParams(search).get('id');
  const {data, isLoading, error, refetch} = useQuery({
    queryKey: ['public-builder', id],
    queryFn: () => openTILL.publicBuilder(id),
    enabled: Boolean(id),
    refetchOnWindowFocus: true,
    retry: (count, failure) => failure?.status !== 404 && count < 1,
  });
  if (isLoading) return <main className="min-h-[60vh] grid place-items-center bg-slate-50"><p role="status" className="text-slate-700">Loading builder profile…</p></main>;
  if (!id || error || !data?.builder) return <main className="min-h-[60vh] bg-slate-50 px-6 py-16 text-center text-slate-900"><h1 className="text-3xl font-bold">Builder profile unavailable</h1><p className="mx-auto mt-4 max-w-lg text-slate-600">{error && error.status !== 404 ? 'We could not load this profile. Please try again.' : 'Public profiles showcase builders with approved, published Chips. This profile is not currently available.'}</p>{error && error.status !== 404 && <button className="mt-5 rounded-lg bg-cyan-800 px-5 py-3 font-semibold text-white" onClick={() => refetch()}>Try again</button>}<a className="mt-6 block font-semibold text-cyan-800 underline" href="/Marketplace">Explore Marketplace</a></main>;
  const {builder, chips = []} = data;
  const links = [[builder.website, 'Website', Globe], [builder.github_url, 'GitHub', Github], [builder.twitter_url, 'Social profile', ArrowUpRight]].filter(([url]) => publicLink(url));
  return <main className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-white">
    <section className="relative overflow-hidden bg-[#080f20] text-white">
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-2/3 bg-gradient-to-l from-cyan-500/15 to-transparent" />
      <div className="relative mx-auto max-w-7xl px-5 py-10 sm:px-8 sm:py-16">
        <a href="/Marketplace" className="inline-flex items-center gap-2 text-sm font-semibold text-cyan-200 hover:text-white"><ArrowLeft className="h-4 w-4" />Marketplace</a>
        <div className="mt-10 flex flex-col gap-7 sm:flex-row sm:items-start">
          <div aria-hidden="true" className="grid h-24 w-24 shrink-0 place-items-center rounded-3xl border border-cyan-300/30 bg-cyan-300/10"><Code2 className="h-12 w-12 text-cyan-200" /></div>
          <div className="min-w-0 max-w-3xl">
            <p className="text-sm font-semibold uppercase tracking-[.18em] text-cyan-200">openTILL Marketplace builder</p>
            <h1 className="mt-3 break-words text-3xl font-black tracking-tight sm:text-5xl">{builder.display_name}</h1>
            {builder.company_name && builder.company_name !== builder.display_name && <p className="mt-3 text-xl text-slate-300">{builder.company_name}</p>}
            <p className="mt-6 whitespace-pre-wrap break-words leading-7 text-slate-200">{builder.bio || 'Explore this builder’s published Chips for the openTILL merchant workspace.'}</p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/20 px-4 py-2 text-sm"><Layers className="h-4 w-4 text-cyan-200" />{chips.length} published {chips.length === 1 ? 'Chip' : 'Chips'}</span>
              {links.map(([url, label, Icon]) => <a key={label} href={publicLink(url)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-full border border-cyan-300/30 bg-white/5 px-4 py-2 text-sm font-semibold text-cyan-100 hover:bg-white/10"><Icon className="h-4 w-4" />{label}<ArrowUpRight className="h-3 w-3" /></a>)}
            </div>
          </div>
        </div>
      </div>
    </section>
    <section className="mx-auto max-w-7xl px-5 py-12 sm:px-8">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4"><div><h2 className="text-2xl font-bold sm:text-3xl">Chips by {builder.display_name}</h2><p className="mt-3 max-w-3xl leading-6 text-slate-600 dark:text-slate-300">Explore the published listings below. Each Chip explains its pricing, activation requirements and available capabilities.</p></div><a href="/Marketplace" className="inline-flex items-center gap-2 font-semibold text-cyan-800 dark:text-cyan-200">All Marketplace Chips<ArrowUpRight className="h-4 w-4" /></a></div>
      <ChipGrid chips={chips} />
    </section>
  </main>;
}
