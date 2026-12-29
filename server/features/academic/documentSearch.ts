import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { Store } from '../../core/store';
import { requireRecord, ServiceError } from '../../core/errors';
import { extractDocumentLayout, sourceExtension } from './documentLayout';
import { rowEvidence, type PdfLayout } from './pdfLayout';
import { extractCourseIdentity } from './syllabusIdentity';

const layouts = new Map<string, PdfLayout>();

export async function inspectDocument(store: Store, { id, search, offset = 0, includeDelivery }: {
  id: string; search?: string; offset?: number; includeDelivery?: boolean
}) {
  const state = store.read();
  const doc = requireRecord(state.documents.find(d => d.id === id), 'Document');
  if (!sourceExtension(doc.filename)) throw new ServiceError('INVALID_INPUT', 'Text search supports PDF, DOCX and UTF-8 text. Other files are available to download.');
  const blob = (doc as typeof doc & { blob?: string }).blob;
  if (!blob) throw new ServiceError('NOT_FOUND', 'This document has no stored source. Upload it again to search it.');
  const root = resolve(store.uploadDirectory);
  const path = resolve(root, blob);
  if (dirname(path) !== root || path === root) throw new ServiceError('INVALID_INPUT', 'Invalid document storage reference.');
  let layout = layouts.get(path);
  if (!layout) {
    const bytes = await readFile(path);
    layout = await extractDocumentLayout({ filename: doc.filename, pdfBase64: bytes.toString('base64') });
    if (layouts.size >= 4) layouts.delete(layouts.keys().next().value!);
    layouts.set(path, layout);
  }
  const current = store.read();
  if (current.semester.id !== state.semester.id || !current.documents.some(d => d.id === id && (d as typeof doc & { blob?: string }).blob === blob)) {
    throw new ServiceError('STALE_ACTION', 'The document changed while it was being read. Try again.');
  }
  const phrase = search?.trim().toLowerCase();
  const rows = phrase ? layout.rows.filter(row => (row.originalText ?? row.text).toLowerCase().includes(phrase)) : layout.rows;
  const passages = rows.slice(offset, offset + 20).map(rowEvidence);
  const details = includeDelivery ? extractCourseIdentity(layout.rows, doc.filename).details : undefined;
  const courseDelivery = details ? { mode: details.delivery ?? undefined, lectureRelease: details.lectureRelease } : undefined;
  return { documentId: id, title: doc.title, passages, total: rows.length, knowledge: doc.knowledge || [], courseDelivery };
}
