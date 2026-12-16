import type { PdfRow } from './pdfLayout';

export const cleanText = (value: string) => value.replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
export const textKey = (value: string) => cleanText(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function nearbyRows(first: PdfRow, second: PdfRow, distance: number) {
  return first.page === second.page && first.column === second.column &&
    first.box.y >= second.box.y && first.box.y - second.box.y <= distance;
}

export function sameTextLane(first: PdfRow, second: PdfRow) {
  return first.column === second.column &&
    (first.locator && second.locator || Math.abs(first.box.x - second.box.x) <= 26);
}
