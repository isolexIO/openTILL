import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, ChevronDown, CircleHelp, X } from 'lucide-react';
import { parsePublicGuide } from './userGuidePolicy';
import { relatedGuides, resolveGuide, topics } from './quickGuideTopics';
import './QuickGuide.css';

const byTitle = (a, b) => topics[a].title.localeCompare(topics[b].title);
const publicIds = Object.keys(topics).filter(key => key !== 'super_admin').sort(byTitle);

function Article({ title }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const [response, { default: Markdown }] = await Promise.all([
          fetch('/opentill-user-guide.md', { cache: 'no-cache', credentials: 'omit', referrerPolicy: 'no-referrer', signal }),
          import('react-markdown'),
        ]);
        if (!response.ok) throw Error();
        const { sections } = parsePublicGuide(await response.text());
        const article = sections.flatMap(section => section.content).find(item => item.title === title);
        if (!article) throw Error();
        if (!signal.aborted) setResult({ Markdown, content: article.content });
      } catch {
        if (!signal.aborted) setResult({ error: true });
      }
    }
    load();
    return () => controller.abort();
  }, [title]);
  if (!result) return <p role="status">Loading the guide…</p>;
  if (result.error) return <p role="status">Couldn’t load the full article. Close and reopen this section to retry. The steps above are still available.</p>;
  const { Markdown, content } = result;
  return <div className="quick-guide-article">
    <h3>{title}</h3>
    <Markdown components={{ a: ({ href, children }) =>
      <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> }}>{content}</Markdown>
  </div>;
}

function GuideBody({ id }) {
  const { summary, steps, article } = topics[id];
  const [expanded, setExpanded] = useState(false);
  const articleId = useId();
  const toggle = useRef(null);
  useLayoutEffect(() => {
    if (expanded) toggle.current.scrollIntoView({ block: 'start' });
  }, [expanded]);
  return <>
    <p className="quick-guide-summary">{summary}</p>
    <ol className="quick-guide-steps">
      {steps.map((step, index) => <li key={step}>
        <span aria-hidden="true">{index + 1}</span><div>{step}</div>
      </li>)}
    </ol>
    <button className="quick-guide-expand" ref={toggle} type="button" aria-expanded={expanded}
      aria-controls={articleId} onClick={() => setExpanded(value => !value)}>
      <BookOpen size={18} aria-hidden="true" />
      {expanded ? 'Hide full article' : 'Read more in the User Guide'}
      <ChevronDown size={17} aria-hidden="true" />
    </button>
    <div id={articleId} hidden={!expanded}>{expanded && <Article title={article} />}</div>
  </>;
}

function GuideDialog({ initial, onDismiss }) {
  const [id, setId] = useState(initial);
  const dialog = useRef(null);
  const body = useRef(null);
  const titleId = useId();
  const related = relatedGuides(initial);
  const options = ids => ids.map(key => <option key={key} value={key}>{topics[key].title}</option>);

  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  useLayoutEffect(() => { body.current.scrollTop = 0; }, [id]);

  return createPortal(
    <dialog ref={dialog} className="quick-guide" aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); onDismiss(); }}
      onKeyDown={event => event.stopPropagation()}
      onClick={event => { event.stopPropagation(); if (event.target === dialog.current) onDismiss(); }}>
      <div className="quick-guide-panel">
        <div className="quick-guide-head">
          <div>
            <p><BookOpen size={16} aria-hidden="true" /> Quick guide</p>
            <h2 id={titleId} aria-live="polite">{topics[id].title}</h2>
          </div>
          <button type="button" aria-label="Close quick guide" onClick={onDismiss}><X size={21} aria-hidden="true" /></button>
        </div>
        <div className="quick-guide-body" ref={body} tabIndex={0} role="region" aria-label="How to use this feature">
          <GuideBody key={id} id={id} />
        </div>
        <div className="quick-guide-foot">
          <label>Browse quick guides
            <select value={id} onChange={event => setId(event.target.value)}>
              {options([initial])}
              {related.length > 0 && <optgroup label="Related guides">{options(related)}</optgroup>}
              <optgroup label="All other guides">{options(publicIds.filter(key => key !== initial && !related.includes(key)))}</optgroup>
            </select>
          </label>
          <button type="button" onClick={onDismiss}>Got it</button>
        </div>
      </div>
    </dialog>, document.body
  );
}

// Keep the trigger outside the tile link and render the dialog outside forms and sticky headers.
export default function QuickGuide({ area, topic, label, variant = 'inline' }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  const page = area === 'page';
  const id = resolveGuide(area, page ? globalThis.location?.pathname : topic);
  const title = page ? 'Quick guide for this page' : 'Quick guide for ' + (label || topics[id].title);
  function dismiss() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  return <>
    <button type="button" ref={trigger} data-quick-guide={variant} aria-label={title} title={title}
      aria-haspopup="dialog" aria-expanded={open}
      onClick={event => { event.stopPropagation(); setOpen(true); }}>
      <CircleHelp aria-hidden="true" size={20} strokeWidth={2.25} />
    </button>
    {open && <GuideDialog key={id} initial={id} onDismiss={dismiss} />}
  </>;
}
