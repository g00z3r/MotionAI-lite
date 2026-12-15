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

export function focusedDocxBlocks(blocks: DocxBlock[], locator: string): DocxBlock[] {
  const index = blocks.findIndex(block => block.kind === 'paragraph' ? block.paragraph.locator === locator :
    block.rows.some(row => row.locator === locator));
  if (index < 0) return [];
  const block = blocks[index];
  const heading = blocks.slice(0, index).reverse().find(entry => entry.kind === 'paragraph' && entry.paragraph.heading);
  if (block.kind === 'table') {
    const rowIndex = block.rows.findIndex(row => row.locator === locator);
    const rows = block.rows.filter((row, i) => i >= rowIndex - 1 && i <= rowIndex + 1 || i < rowIndex && row.header);
    return [...(heading ? [heading] : []), { ...block, rows }];
  }
  const excerpt = blocks.slice(Math.max(0, index - 1), index + 2).filter(entry => entry.kind === 'paragraph');
  return heading && !excerpt.some(entry => entry === heading) ? [heading, ...excerpt] : excerpt;
}

export function DocxSourcePreview({blocks, locator, focused}: {blocks: DocxBlock[]; locator?: string; focused?: boolean}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pane = scroller.current;
    const target = pane?.querySelector('.docx-source-highlight');
    if (pane && target && !focused) {
      pane.scrollTop += target.getBoundingClientRect().top - pane.getBoundingClientRect().top - 12;
    }
  }, [blocks, locator, focused]);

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
  return <div className={`${focused ? 'docx-source-excerpt' : 'syllabus-page-scroll'} docx-source-preview`} ref={scroller}
    role="region" aria-label={focused ? 'Formatted syllabus excerpt' : 'Formatted syllabus document'} tabIndex={0}>{content}</div>;
}
