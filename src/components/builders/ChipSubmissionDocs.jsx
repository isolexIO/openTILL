import ReactMarkdown from 'react-markdown';
import { Github } from 'lucide-react';
import { OPENTILL_GITHUB_URL } from '@/config/projectLinks';
import guide from '../../../docs/builders-chips.md?raw';

export default function ChipSubmissionDocs() {
  return (
    <article className="p-5 sm:p-8 max-w-4xl mx-auto text-slate-700 leading-relaxed">
      <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <a href={OPENTILL_GITHUB_URL} target="_blank" rel="noopener noreferrer" title="View the openTILL source repository" className="inline-flex items-center gap-2 font-medium text-blue-700 underline underline-offset-2">
          <Github className="h-4 w-4" aria-hidden="true" />
          View platform source
        </a>
        <span className="text-slate-500">Proprietary license applies.</span>
      </div>
      <ReactMarkdown components={{
        h1: props => <h1 className="text-3xl sm:text-4xl font-black text-slate-900 mb-6" {...props} />,
        h2: props => <h2 className="text-xl font-bold text-slate-900 mt-10 mb-4 scroll-mt-6" {...props} />,
        p: props => <p className="my-4" {...props} />,
        a: props => <a className="text-blue-700 underline underline-offset-2 break-words" {...props} download={props.href === '/chip-sdk/example.html' ? 'index.html' : undefined} />,
        ul: props => <ul className="list-disc pl-6 my-4 space-y-2" {...props} />,
        ol: props => <ol className="list-decimal pl-6 my-4 space-y-2" {...props} />,
        pre: props => <pre className="bg-slate-950 text-slate-100 rounded-xl p-4 my-5 overflow-x-auto text-sm" {...props} />,
      }}>{guide}</ReactMarkdown>
    </article>
  );
}
