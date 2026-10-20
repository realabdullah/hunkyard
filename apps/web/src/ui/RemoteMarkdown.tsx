import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { Icon } from './Icon';

/**
 * GitHub-flavoured Markdown and inline HTML from remote PR text (descriptions, reviews, bot
 * reports). HTML is parsed then sanitised with GitHub's own allow-list, so scripts, styles,
 * event handlers and forms never survive. Remote images are never fetched: they render as
 * labelled links, keeping the workspace from calling third-party hosts.
 */
const external = (href: string | undefined) =>
  href && /^https?:\/\//i.test(href) ? href : undefined;

const components: Components = {
  a: ({ href, children }) => {
    const url = external(href);
    return url ? (
      <a href={url} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    ) : (
      <span className="md-dead-link">{children}</span>
    );
  },
  img: ({ src, alt }) => {
    const url = external(typeof src === 'string' ? src : undefined);
    const label = alt?.trim() || 'image';
    return url ? (
      <a className="md-image" href={url} target="_blank" rel="noreferrer noopener" title={url}>
        <Icon name="eye" size={12} /> {label}
      </a>
    ) : (
      <span className="md-image">
        <Icon name="eye" size={12} /> {label}
      </span>
    );
  },
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
  input: ({ checked, type }) =>
    type === 'checkbox' ? (
      <input type="checkbox" checked={Boolean(checked)} disabled readOnly />
    ) : null,
};

export const RemoteMarkdown = ({ text, className = '' }: { text: string; className?: string }) => (
  <div className={`md md-remote ${className}`}>
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeRaw, [rehypeSanitize, defaultSchema]]}
      components={components}
    >
      {text}
    </ReactMarkdown>
  </div>
);

/** Caps tall content with an explicit "Show all" so one bot report can't swamp the panel. */
export const Collapsible = ({
  children,
  max = 280,
  label = 'Show all',
}: {
  children: ReactNode;
  max?: number;
  label?: string;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setOverflows(element.scrollHeight > max + 40);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [max]);
  const clipped = overflows && !open;
  return (
    <div className={`collapsible ${clipped ? 'is-clipped' : ''}`}>
      <div ref={ref} style={clipped ? { maxHeight: max } : undefined}>
        {children}
      </div>
      {overflows && (
        <button type="button" className="collapsible-toggle" onClick={() => setOpen(!open)}>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
          {open ? 'Show less' : label}
        </button>
      )}
    </div>
  );
};
