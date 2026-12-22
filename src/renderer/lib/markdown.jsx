import { useMemo } from 'react';
import { openExternal } from './actions';

/**
 * Tiny Markdown renderer for release notes (1.2.0). GitHub releases answer with a Markdown
 * body, and the update card used to print it as raw text (`## Yenilikler`, `- madde`, `**bold**`).
 *
 * Only the handful of shapes release notes actually use is understood: headings, bullet and
 * numbered lists, fenced code, blockquotes, horizontal rules, and inline bold / italic / code /
 * links. Everything is built as React nodes from plain strings, so an HTML tag inside a feed is
 * shown as text and can never become markup. Unsafe links (anything but http/https) render as
 * plain text; safe ones open through the same bridge every other external link uses.
 */

const INLINE = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*([^*\s][^*]*)\*/g;
const FENCE = /^```/;
const HEADING = /^(#{1,4})\s+(.*)$/;
const RULE = /^\s*(?:[-*_])\s*(?:[-*_]\s*){2,}$/;
const QUOTE = /^>\s?/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;

const safeHref = (href) => /^https?:\/\//i.test(String(href ?? '').trim());

/** Group the raw text into blocks. Exported bare so the shape can be checked without React. */
export function parseMarkdown(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }
    if (FENCE.test(line.trim())) {
      const code = [];
      index += 1;
      while (index < lines.length && !FENCE.test(lines[index].trim())) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1;
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() });
      index += 1;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ type: 'rule' });
      index += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const quote = [];
      while (index < lines.length && QUOTE.test(lines[index])) {
        quote.push(lines[index].replace(QUOTE, ''));
        index += 1;
      }
      blocks.push({ type: 'quote', text: quote.join('\n') });
      continue;
    }
    if (BULLET.test(line)) {
      const items = [];
      while (index < lines.length && BULLET.test(lines[index])) {
        items.push(BULLET.exec(lines[index])[1].trim());
        index += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }
    if (NUMBERED.test(line)) {
      const items = [];
      while (index < lines.length && NUMBERED.test(lines[index])) {
        items.push(NUMBERED.exec(lines[index])[1].trim());
        index += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }
    const paragraph = [];
    while (
      index < lines.length
      && lines[index].trim()
      && !FENCE.test(lines[index].trim())
      && !HEADING.test(lines[index])
      && !RULE.test(lines[index])
      && !QUOTE.test(lines[index])
      && !BULLET.test(lines[index])
      && !NUMBERED.test(lines[index])
    ) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push({ type: 'p', text: paragraph.join('\n') });
  }
  return blocks;
}

function inline(text, prefix) {
  const out = [];
  const source = String(text ?? '');
  let last = 0;
  let count = 0;
  let match;
  INLINE.lastIndex = 0;
  while ((match = INLINE.exec(source))) {
    if (match.index > last) out.push(source.slice(last, match.index));
    const key = `${prefix}-${count}`;
    count += 1;
    const token = match[0];
    if (match[1] !== undefined) {
      out.push(<strong key={key} className="font-semibold text-foreground">{match[1]}</strong>);
    } else if (match[2] !== undefined) {
      out.push(<code key={key} className="rounded bg-background/70 px-1 py-px font-mono text-[11px] text-foreground ring-1 ring-border/50">{match[2]}</code>);
    } else if (match[3] !== undefined) {
      if (safeHref(match[4])) {
        const href = match[4].trim();
        out.push(
          <button
            key={key}
            type="button"
            onClick={() => openExternal(href)}
            className="text-primary underline underline-offset-2 transition-colors hover:text-primary/80"
            data-md-link={href}
          >
            {match[3]}
          </button>,
        );
      } else {
        out.push(match[3]);
      }
    } else {
      out.push(<em key={key} className="italic">{match[5]}</em>);
    }
    last = match.index + token.length;
  }
  if (last < source.length) out.push(source.slice(last));
  return out;
}

export function Markdown({ text, className, ...props }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  if (!blocks.length) return null;
  return (
    <div className={className} {...props}>
      {blocks.map((block, blockIndex) => {
        const key = `md-${blockIndex}`;
        if (block.type === 'heading') {
          const Tag = block.level <= 2 ? 'h4' : 'h5';
          return (
            <Tag key={key} className={block.level <= 2 ? 'mt-1.5 text-[12.5px] font-semibold text-foreground first:mt-0' : 'mt-1 text-[12px] font-semibold text-foreground first:mt-0'}>
              {inline(block.text, key)}
            </Tag>
          );
        }
        if (block.type === 'code') {
          return <pre key={key} className="overflow-x-auto rounded-md bg-background/70 p-2 font-mono text-[11px] leading-relaxed text-foreground ring-1 ring-border/50" data-md-code>{block.text}</pre>;
        }
        if (block.type === 'rule') return <hr key={key} className="border-border/50" />;
        if (block.type === 'quote') {
          return <blockquote key={key} className="whitespace-pre-line border-l-2 border-border/70 pl-2">{inline(block.text, key)}</blockquote>;
        }
        if (block.type === 'ul' || block.type === 'ol') {
          const List = block.type === 'ul' ? 'ul' : 'ol';
          return (
            <List key={key} className={`${block.type === 'ul' ? 'list-disc' : 'list-decimal'} ml-4 grid gap-0.5 marker:text-muted-foreground/70`}>
              {block.items.map((item, itemIndex) => <li key={`${key}-${itemIndex}`}>{inline(item, `${key}-${itemIndex}`)}</li>)}
            </List>
          );
        }
        return <p key={key} className="whitespace-pre-line">{inline(block.text, key)}</p>;
      })}
    </div>
  );
}
