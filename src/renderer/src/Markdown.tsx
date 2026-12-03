import { memo, useRef, useState, type ComponentProps } from 'react';
import { Check, Copy } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import { native } from './api';

function Pre({ children }: ComponentProps<'pre'>) {
  const ref = useRef<HTMLPreElement>(null); const [done, setDone] = useState(false);
  const cls = (children as { props?: { className?: string } })?.props?.className ?? ''; const lang = /language-([\w+#-]+)/.exec(cls)?.[1] ?? 'text';
  return (
    <div className="code">
      <div className="code-head"><span>{lang}</span>
        <button className="ghost" onClick={() => { void native.copy(ref.current?.innerText ?? ''); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? <Check size={13} /> : <Copy size={13} />}{done ? 'Copied' : 'Copy'}</button>
      </div>
      <pre ref={ref}>{children}</pre>
    </div>
  );
}
// Images are not loaded from the internet, because a web address can carry private text to a server.
const components = {
  pre: Pre,
  a: ({ href, children }: ComponentProps<'a'>) => <a href={href} title={href} onClick={(e) => { e.preventDefault(); if (href) void native.openLink(href); }}>{children}</a>,
  img: ({ src, alt }: ComponentProps<'img'>) => <a href={String(src)} onClick={(e) => { e.preventDefault(); void native.openLink(String(src)); }}>[image: {alt || String(src)}]</a>,
  table: ({ children }: ComponentProps<'table'>) => <div className="table"><table>{children}</table></div>,
};
export const Markdown = memo(({ text, plain }: { text: string; plain?: boolean }) => (
  <div className="md"><ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={plain ? [] : [[rehypeHighlight, { detect: false }]]} components={components}>{text}</ReactMarkdown></div>
));
