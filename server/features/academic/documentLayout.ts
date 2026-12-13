import { createRequire } from 'node:module';
import type { SyllabusImport } from '../../../shared/types';
import { ServiceError } from '../../core/errors';
import { extractPdfLayout, pdfBytes, columnsFromHeader, type PdfLayout, type PdfRow } from './pdfLayout';

const require = createRequire(import.meta.url);
type ZipEntry = { entryName: string; header: { size: number }; getDataAsync(callback: (data: Buffer, error?: Error) => void): void };
const Zip = require('adm-zip') as new (bytes: Buffer) => { getEntryCount(): number; getEntries(): ZipEntry[] };
type Tag = { local: string; uri: string; attributes: Record<string, { local: string; value: string }> };
const sax = require('sax') as { parser(strict: boolean, options: object): {
  onopentag: (tag: Tag) => void; onclosetag: () => void; ontext: (text: string) => void;
  oncdata: (text: string) => void; ondoctype: () => never; write(xml: string): { close(): void };
} };

const contentLimit = 120_000;
const xmlLimit = 2 * 1024 * 1024;
const wordNamespace = /^https?:\/\/(?:schemas\.openxmlformats\.org\/wordprocessingml\/2006\/main|purl\.oclc\.org\/ooxml\/wordprocessingml\/main)$/;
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

async function docxRows(bytes: Buffer) {
  const archive=new Zip(bytes);
  if(archive.getEntryCount()>2048)throw new Error('DOCX contains too many files.');
  const entries=archive.getEntries();
  const document = entries.find(entry => entry.entryName === 'word/document.xml');
  if (!document || document.header.size < 1 || document.header.size > xmlLimit) {
    throw new Error('Missing or oversized DOCX main document.');
  }
  const data = await new Promise<Buffer>((resolve, reject) => {
    document.getDataAsync((buffer, error) => error ? reject(error) : resolve(buffer));
  });
  if (data.length > xmlLimit) throw new Error('Oversized DOCX main document.');
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(data);
  const parser = sax.parser(true, { xmlns: true, strictEntities: true });
  const rows: PdfRow[] = [], tags: string[] = [];
  let heading: string | undefined, paragraph = '', style = '', list = false;
  let paragraphNo = 0, tableNo = 0, tableRow = 0, length = 0;
  let cells: string[] | undefined, cell: string[] | undefined, columns: PdfRow['tableColumns'];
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
  parser.ondoctype = () => { throw new Error('Document type declarations are unsupported.'); };
  parser.onopentag = tag => {
    if (tags.length > 96) throw new Error('DOCX nesting limit exceeded.');
    const name = wordNamespace.test(tag.uri) ? tag.local : '';
    tags.push(name);
    if (name === 'tbl' && tags.filter(t => t === 'tbl').length === 1) { tableNo++; tableRow = 0; columns = undefined; }
    if (name === 'tr' && tags.filter(t => t === 'tbl').length === 1) { cells = []; tableRow++; }
    if (name === 'tc' && tags.filter(t => t === 'tbl').length === 1) cell = [];
    if (name === 'p') { paragraph = ''; style = ''; list = false; paragraphNo++; }
    if (name === 'pStyle') style = Object.values(tag.attributes).find(attribute => attribute.local === 'val')?.value ?? '';
    if (name === 'numPr') list = true;
    if (name === 'tab') paragraph += '\t';
    if (name === 'br') paragraph += '\n';
  };
  parser.ontext = parser.oncdata = text => { if (tags.at(-1) === 't') paragraph += text; };
  parser.onclosetag = () => {
    const name = tags.pop(), outerTable = tags.filter(t => t === 'tbl').length === 1;
    if (name === 'p' && paragraph.trim()) {
      if (/^(?:title|subtitle|heading\d*)$/i.test(style) && !cell) heading = paragraph.trim().slice(0, 300);
      if (cell) cell.push(paragraph);
      else add([list ? '• ' + paragraph : paragraph], 'Paragraph ' + paragraphNo);
    }
    if (name === 'tc' && outerTable && cell) { cells?.push(cell.join('\n')); cell = undefined; }
    if (name === 'tr' && outerTable && cells) { add(cells, 'Table ' + tableNo + ', row ' + tableRow); cells = undefined; }
  };
  parser.write(xml).close();
  return { rows, tables: tableNo };
}

export async function extractDocumentLayout(input: SyllabusImport): Promise<PdfLayout> {
  const type = sourceExtension(input.filename);
  if (type === 'pdf') return extractPdfLayout(input);
  const started = performance.now();
  try {
    const bytes = syllabusBytes(input);
    if(type==='txt'&&bytes.length>4*contentLimit)throw new Error('Text input is oversized.');
    const { rows, tables } = type === 'docx' ? await docxRows(bytes) : {
      rows: new TextDecoder('utf-8', { fatal: true }).decode(bytes).split(/\r?\n/).flatMap((line,i)=>line.trim()?[textRow([line], 'Line ' + (i + 1), i)]:[]).slice(0,5001), tables: 0
    };
    const text = rows.map(row => row.text).join('\n');
    if (text.length > contentLimit || rows.length > 5000 || /\x00/.test(text)) throw new Error('Invalid or oversized document text.');
    if (!text.trim()) throw new ServiceError('NO_DOCUMENT_TEXT', 'No text found. Start a manual syllabus review.');
    return { text, rows, tables, pages: 0, milliseconds: performance.now() - started };
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError('INVALID_DOCUMENT', type === 'docx'
      ? 'Could not read the DOCX. Choose a valid Word document under 10 MB with a main document under 2 MB, or start a manual review.'
      : 'Choose a readable UTF-8 text syllabus with at most 120,000 characters.');
  }
}
