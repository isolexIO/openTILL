import { articleText } from '@/lib/articleText';
import React, { useEffect, useState } from 'react';
const categories = ['All', 'Solana', 'Payments', 'Blockchain', 'Cryptocurrency', 'Web3', 'DeFi'];
const fallbackImage = '/opentill-blog-editorial-v1.svg';
function articleImage(value) {
  if (typeof value !== 'string' || !value.trim()) return fallbackImage;
  try {
    const url = new URL(value, window.location.origin);
    if (url.protocol === 'https:' || (url.origin === window.location.origin && value.startsWith('/') && !value.startsWith('//'))) return url.href;
  } catch { /* Invalid article images use the approved editorial illustration. */ }
  return fallbackImage;
}
function ArticleImage({ article }) {
  const [failed, setFailed] = useState(false);
  const source = articleImage(article.image_url);
  const editorial = failed || source === fallbackImage;
  return <img src={failed ? fallbackImage : source}
    alt={editorial ? 'openTILL editorial illustration: builders, merchants and the DUC ecosystem' : article.title}
    width="1200" height="675" loading="lazy" decoding="async"
    className="block aspect-video w-full object-cover bg-slate-900"
    onError={() => { if (!editorial) setFailed(true); }} />;
}
export default function Blog() {
  const [articles, setArticles] = useState([]);
  const [category, setCategory] = useState('All');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    fetch('/api/blog/articles' + (category === 'All' ? '' : '?category=' + encodeURIComponent(category)), { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error('Unable to load articles. Please try again.'); return response.json(); })
      .then(data => { setArticles(data.articles || []); setLoading(false); })
      .catch(reason => { if (reason.name !== 'AbortError') { setError(reason.message); setLoading(false); } });
    return () => controller.abort();
  }, [category]);
  return <main className="min-h-screen bg-slate-950 text-white px-6 py-12"><div className="max-w-6xl mx-auto">
    <p className="text-cyan-400 uppercase tracking-widest">openTILL</p>
    <h1 className="text-4xl font-bold mb-3">News &amp; Insights</h1>
    <p className="text-slate-400 mb-8">Solana, payments and the decentralized economy.</p>
    <div className="flex gap-2 flex-wrap mb-8">{categories.map(item => <button key={item} onClick={() => setCategory(item)} aria-pressed={item === category}
      className={'px-4 py-2 rounded-full ' + (item === category ? 'bg-cyan-500 text-black' : 'bg-slate-800 text-white')}>{item}</button>)}</div>
    {error && <p role="alert">{error}</p>}
    {loading && <p role="status" className="text-slate-400 mb-4">Loading articles…</p>}
    <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">{articles.map(article => <article key={article.id} className="overflow-hidden rounded-xl border border-slate-700 bg-slate-900">
      <ArticleImage key={article.image_url || 'editorial'} article={article} />
      <div className="p-6"><span className="text-cyan-400 text-sm">{article.category}</span>
        <h2 className="font-semibold text-xl my-3">{articleText(article.title)}</h2><p className="text-slate-300 mb-4">{articleText(article.summary) || articleText(article.title)}</p>
        <p className="text-xs text-slate-400 mb-3">Source: {articleText(article.source_name)}</p>
        <a className="text-cyan-300 underline" href={article.source_url} target="_blank" rel="noopener noreferrer">Read original article</a>
      </div></article>)}</div>
    {!loading && !articles.length && !error && <p className="text-slate-400">No published articles yet.</p>}
  </div></main>;
}
