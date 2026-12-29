import { createRequire } from 'node:module';
import type { SyllabusImport } from '../../../shared/types';
import type { DocxBlock, DocxParagraph, DocxRun, DocxTableRow } from '../../../shared/docxPreview';
import { ServiceError } from '../../core/errors';
import { extractPdfLayout, pdfBytes, columnsFromHeader, type PdfLayout, type PdfRow } from './pdfLayout';

const require = createRequire(import.meta.url);
type ZipEntry = { entryName: string; header: { size: number }; getDataAsync(callback: (data: Buffer, error?: Error) => void): void };
const Zip = require('adm-zip') as new (bytes: Buffer) => { getEntryCount(): number; getEntries(): ZipEntry[] };
type Tag = { local: string; uri: string; attributes: Record<string, { local: string; uri: string; value: string }> };
const sax = require('sax') as { parser(strict: boolean, options: object): {
  onopentag: (tag: Tag) => void; onclosetag: () => void; ontext: (text: string) => void;
  oncdata: (text: string) => void; ondoctype: () => never; write(xml: string): { close(): void };
} };

const contentLimit = 120_000;
const xmlLimit = 2 * 1024 * 1024;
const wordNamespace = /^https?:\/\/(?:schemas\.openxmlformats\.org\/wordprocessingml\/2006\/main|purl\.oclc\.org\/ooxml\/wordprocessingml\/main)$/;
const wordTag = (tag: Tag) => wordNamespace.test(tag.uri) ? tag.local : '';
const attribute = (tag: Tag, local = 'val') => Object.values(tag.attributes)
  .find(item => item.local === local && wordNamespace.test(item.uri))?.value;
const noDoctype = (): never => { throw new Error('Document type declarations are unsupported.'); };
export const sourceExtension = (filename: string) => /\.(pdf|docx|txt)$/i.exec(filename)?.[1].toLowerCase();

export function syllabusBytes(input: SyllabusImport) {
  const type = sourceExtension(input.filename);
  if (type === 'pdf') return pdfBytes(input);
  if (!type || input.pdfBase64.length > 14_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.pdfBase64.replace(/\s/g,''))) {
    throw new ServiceError('INVALID_INPUT', 'Choose a PDF, DOCX or UTF-8 text syllabus under 10 MB.');
  }
  const bytes = Buffer.from(input.pdfBase64, 'base64');
  if (bytes.length > 10 * 1024 * 1024 || type === 'docx' && !bytes.subarray(0,4).equals(Buffer.from([80,75,3,4]))) {
    throw new ServiceError('INVALID_INPUT', 'Choose a valid syllabus file under 10 MB.');
  }
  return bytes;
}

function textRow(parts: string[], locator: string, index: number, heading?: string): PdfRow {
  const y = -index * 14;
  return { page: 1, locator, text: parts.join('\t'), heading, method: parts.length > 1 ? 'table' : 'paragraph',
    cells: parts.map((text, i) => ({ text, x: i * 300, y, width: 30, height: 12 })),
    box: { x: 0, y, width: parts.length * 300, height: 12 } };
}

async function readXml(entry: ZipEntry | undefined) {
  if (!entry || entry.header.size < 1 || entry.header.size > xmlLimit) {
    throw new Error('Missing or oversized DOCX XML part.');
  }
  const data = await new Promise<Buffer>((resolve, reject) => {
    entry.getDataAsync((buffer, error) => error ? reject(error) : resolve(buffer));
  });
  if (data.length > xmlLimit) throw new Error('Oversized DOCX XML part.');
  return new TextDecoder('utf-8', { fatal: true }).decode(data);
}

function readNumbering(xml: string) {
  type Level = { ordered: boolean; start?: number };
  const definitions = new Map<string, Level>();
  const instances = new Map<string, string>();
  const parser = sax.parser(true, { xmlns: true, strictEntities: true });
  const tags: string[] = [];
  let abstract: string | undefined, instance: string | undefined;
  let level: string | undefined, format: string | undefined, start: number | undefined;
  parser.ondoctype = noDoctype;
  parser.onopentag = tag => {
    if (tags.length > 96) throw new Error('DOCX nesting limit exceeded.');
    const name = wordTag(tag), value = attribute(tag);
    tags.push(name);
    if (name === 'abstractNum') abstract = attribute(tag, 'abstractNumId');
    if (name === 'num') instance = attribute(tag, 'numId');
    if (name === 'abstractNumId' && instance && value) instances.set(instance, value);
    if (name === 'lvl') {
      level = attribute(tag, 'ilvl');
      format = undefined;
      start = undefined;
    }
    if (name === 'numFmt') format = value;
    if (name === 'start' && /^\d{1,6}$/.test(value ?? '')) start = Number(value);
  };
  parser.onclosetag = () => {
    const name = tags.pop();
    if (name === 'lvl' && abstract && level && format) {
      definitions.set(abstract + ':' + level, { ordered: format !== 'bullet' && format !== 'none', start });
    }
    if (name === 'abstractNum') abstract = undefined;
    if (name === 'num') instance = undefined;
  };
  parser.write(xml).close();
  return (id: string, level: number) => definitions.get(instances.get(id) + ':' + level);
}

async function docxRows(bytes: Buffer, includePreview: boolean) {
  const archive = new Zip(bytes);
  if (archive.getEntryCount() > 2048) throw new Error('DOCX contains too many files.');
  const entries = archive.getEntries();
  const xml = await readXml(entries.find(entry => entry.entryName === 'word/document.xml'));
  const numberingPart = includePreview && entries.find(entry => entry.entryName === 'word/numbering.xml');
  // A damaged optional formatting part should not prevent reviewing the text.
  const numbering = numberingPart ? await readXml(numberingPart).then(readNumbering).catch(() => undefined) : undefined;
  const parser = sax.parser(true, { xmlns: true, strictEntities: true });
  const rows: PdfRow[] = [], tags: string[] = [];
  const docxPreview: DocxBlock[] | undefined = includePreview ? [] : undefined;
  let heading: string | undefined, paragraph = '', style = '', list = false;
  let paragraphNo = 0, tableNo = 0, tableRow = 0, length = 0;
  let runs: DocxRun[] = [], run: DocxRun | undefined, listId: string | undefined, level = 0, outline: number | undefined;
  let previewTable: DocxTableRow[] | undefined, previewRow: DocxTableRow | undefined;
  let previewCell: DocxTableRow['cells'][number] | undefined;
  let cells: string[] | undefined, cell: string[] | undefined, columns: PdfRow['tableColumns'];
  const append = (text: string) => {
    paragraph += text;
    if (run) run.text += text;
  };
  const add = (parts: string[], locator: string) => {
    if (parts.every(part => !part.trim())) return;
    const row = textRow(parts, locator, rows.length, heading);
    length += row.text.length + 1;
    if (length > contentLimit || rows.length >= 5000) throw new Error('DOCX text limit exceeded.');
    if (cells) {
      columns = columnsFromHeader(row) ?? columns;
      row.tableColumns = columns;
      row.method = 'table';
    }
    rows.push(row);
  };
  parser.ondoctype = noDoctype;
  parser.onopentag = tag => {
    if (tags.length > 96) throw new Error('DOCX nesting limit exceeded.');
    const name = wordTag(tag), parent = tags.at(-1);
    tags.push(name);
    if (name === 'tbl' && tags.filter(t => t === 'tbl').length === 1) {
      tableNo++; tableRow = 0; columns = undefined;
      if (includePreview) previewTable = [];
    }
    if (name === 'tr' && tags.filter(t => t === 'tbl').length === 1) {
      cells = []; tableRow++;
      if (includePreview) previewRow = { locator: 'Table ' + tableNo + ', row ' + tableRow, cells: [] };
    }
    if (name === 'tc' && tags.filter(t => t === 'tbl').length === 1) {
      cell = [];
      if (includePreview) previewCell = { paragraphs: [] };
    }
    if (name === 'p') {
      paragraph = ''; style = ''; list = false; paragraphNo++;
      runs = []; run = undefined; listId = undefined; level = 0; outline = undefined;
    }
    if (name === 'pStyle') style = attribute(tag) ?? '';
    if (name === 'numPr') list = true;
    if (name === 'tab') append('\t');
    if (name === 'br' || name === 'cr') append('\n');
    if (!includePreview) return;
    if (name === 'r') run = { text: '' };
    const value = attribute(tag);
    if (parent === 'numPr' && name === 'numId' && value && value !== '0') listId = value;
    if (parent === 'numPr' && name === 'ilvl' && /^[0-8]$/.test(value ?? '')) level = Number(value);
    if (name === 'outlineLvl' && /^[0-8]$/.test(value ?? '')) outline = Number(value) + 1;
    if (name === 'tblHeader' && parent === 'trPr' && previewRow) previewRow.header = value !== '0' && value !== 'false' && value !== 'off';
    if (name === 'gridSpan' && parent === 'tcPr' && previewCell && /^[1-9]\d?$/.test(value ?? '')) previewCell.span = Number(value);
    if (run && parent === 'rPr' && !['0','false','off','none'].includes(value ?? '')) {
      if (name === 'b') run.bold = true;
      if (name === 'i') run.italic = true;
      if (name === 'u') run.underline = true;
      if (name === 'strike' || name === 'dstrike') run.strike = true;
      if (name === 'vertAlign' && (value === 'superscript' || value === 'subscript')) run.script = value;
    }
  };
  parser.ontext = parser.oncdata = text => { if (tags.at(-1) === 't') append(text); };
  parser.onclosetag = () => {
    const name = tags.pop(), outerTable = tags.filter(t => t === 'tbl').length === 1;
    if (name === 'r' && run) {
      const previous = runs.at(-1);
      if (run.text && previous && previous.bold === run.bold && previous.italic === run.italic &&
          previous.underline === run.underline && previous.strike === run.strike && previous.script === run.script) {
        previous.text += run.text;
      } else if (run.text) runs.push(run);
      run = undefined;
    }
    if (name === 'p' && paragraph.trim()) {
      const locator = 'Paragraph ' + paragraphNo;
      if (/^(?:title|subtitle|heading\d*)$/i.test(style) && !cell) heading = paragraph.trim().slice(0, 300);
      if (cell) cell.push(paragraph);
      else add([list ? '• ' + paragraph : paragraph], locator);
      if (docxPreview) {
        const headingStyle = /^(?:title|subtitle|heading\s*([1-9])?)$/i.exec(style);
        const listFormat = listId ? numbering?.(listId, level) : undefined;
        const formatted: DocxParagraph = {
          locator, runs: runs.length ? runs : [{ text: paragraph }],
          heading: headingStyle ? Number(headingStyle[1] ?? (/^subtitle$/i.test(style) ? 2 : 1)) : outline,
          list: listId ? { id: listId, level, ordered: listFormat?.ordered ?? false, start: listFormat?.start } : undefined,
        };
        if (previewCell) previewCell.paragraphs.push(formatted);
        else docxPreview.push({ kind: 'paragraph', paragraph: formatted });
      }
    }
    if (name === 'tc' && outerTable && cell) {
      cells?.push(cell.join('\n')); cell = undefined;
      if (previewCell) previewRow?.cells.push(previewCell);
      previewCell = undefined;
    }
    if (name === 'tr' && outerTable && cells) {
      add(cells, 'Table ' + tableNo + ', row ' + tableRow); cells = undefined;
      if (previewRow?.cells.length) previewTable?.push(previewRow);
      previewRow = undefined;
    }
    if (name === 'tbl' && !tags.includes('tbl') && previewTable) {
      if (previewTable.length) docxPreview?.push({ kind: 'table', rows: previewTable });
      previewTable = undefined;
    }
  };
  parser.write(xml).close();
  return { rows, tables: tableNo, docxPreview };
}

export async function extractDocumentLayout(input: SyllabusImport, includePreview = false, useStructureTags = false): Promise<PdfLayout & {docxPreview?: DocxBlock[]}> {
  const type = sourceExtension(input.filename);
  if (type === 'pdf') return extractPdfLayout(input, {useStructureTags});
  const started = performance.now();
  try {
    const bytes = syllabusBytes(input);
    if(type==='txt'&&bytes.length>4*contentLimit)throw new Error('Text input is oversized.');
    const { rows, tables, docxPreview } = type === 'docx' ? await docxRows(bytes, includePreview) : {
      rows: new TextDecoder('utf-8', { fatal: true }).decode(bytes).split(/\r?\n/).flatMap((line,i)=>line.trim()?[textRow([line], 'Line ' + (i + 1), i)]:[]).slice(0,5001), tables: 0, docxPreview: undefined
    };
    const text = rows.map(row => row.text).join('\n');
    if (text.length > contentLimit || rows.length > 5000 || /\x00/.test(text)) throw new Error('Invalid or oversized document text.');
    if (!text.trim()) throw new ServiceError('NO_DOCUMENT_TEXT', 'No text found. Start a manual syllabus review.');
    return { text, rows, tables, docxPreview, pages: 0, milliseconds: performance.now() - started };
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError('INVALID_DOCUMENT', type === 'docx'
      ? 'Could not read the DOCX. Choose a valid Word document under 10 MB with a main document under 2 MB, or start a manual review.'
      : 'Choose a readable UTF-8 text syllabus with at most 120,000 characters.');
  }
}
