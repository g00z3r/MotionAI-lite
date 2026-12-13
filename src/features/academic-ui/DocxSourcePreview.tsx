import { createElement, useEffect, useRef, type ReactNode } from 'react';
import type { DocxBlock, DocxParagraph, DocxRun } from '../../../shared/docxPreview';

function formatRun(run: DocxRun): ReactNode {
  let content: ReactNode = run.text;
  if (run.bold) content = <strong>{content}</strong>;
  if (run.italic) content = <em>{content}</em>;
  if (run.underline) content = <u>{content}</u>;
  if (run.strike) content = <s>{content}</s>;
  if (run.script) content = createElement(run.script === 'superscript' ? 'sup' : 'sub', null, content);
  return content;
}

function paragraphs(rows: DocxParagraph[], active?: string) {
  const elements: ReactNode[] = [];
  for (let index = 0; index < rows.length;) {
    const first = rows[index], list = first.list;
    const render = (paragraph: DocxParagraph, tag: string) => createElement(tag, {
      key: paragraph.locator,
      'data-source-locator': paragraph.locator,
      className: paragraph.locator === active ? 'docx-source-highlight' : undefined,
    }, paragraph.runs.map((run, i) => <span key={i}>{formatRun(run)}</span>));
    if (!list) {
      elements.push(render(first, first.heading ? 'h' + Math.min(first.heading, 6) : 'p'));
      index++;
      continue;
    }
    const items = [render(first, 'li')];
    while (++index < rows.length && rows[index].list?.id === list.id && rows[index].list?.level === list.level) {
      items.push(render(rows[index], 'li'));
    }
    const indent = { paddingInlineStart: (1.6 + Math.min(list.level, 4) * .75) + 'rem' };
    elements.push(list.ordered
      ? <ol key={first.locator} start={list.start} style={indent}>{items}</ol>
      : <ul key={first.locator} style={indent}>{items}</ul>);
  }
  return elements;
}

export function DocxSourcePreview({blocks, locator}: {blocks: DocxBlock[]; locator?: string}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pane = scroller.current;
    const target = pane?.querySelector('.docx-source-highlight');
    if (pane && target) {
      pane.scrollTop += target.getBoundingClientRect().top - pane.getBoundingClientRect().top - 12;
    }
  }, [blocks, locator]);

  const content: ReactNode[] = [];
  for (let index = 0; index < blocks.length;) {
    const block = blocks[index];
    if (block.kind === 'table') {
      content.push(<div className="docx-table-scroll" key={block.rows[0].locator}><table><tbody>
        {block.rows.map(row => <tr key={row.locator} data-source-locator={row.locator}
          className={row.locator === locator ? 'docx-source-highlight' : undefined}>
          {row.cells.map((cell, i) => {
            const Cell = row.header ? 'th' : 'td';
            return <Cell key={i} scope={row.header ? 'col' : undefined} colSpan={cell.span}>{paragraphs(cell.paragraphs, locator)}</Cell>;
          })}
        </tr>)}
      </tbody></table></div>);
      index++;
    } else {
      const rows: DocxParagraph[] = [];
      let next: DocxBlock | undefined = blocks[index];
      while (next?.kind === 'paragraph') {
        rows.push(next.paragraph);
        next = blocks[++index];
      }
      content.push(...paragraphs(rows, locator));
    }
  }
  return <div className="syllabus-page-scroll docx-source-preview" ref={scroller}
    role="region" aria-label="Formatted syllabus document" tabIndex={0}>{content}</div>;
}
