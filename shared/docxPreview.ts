export interface DocxRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  script?: 'superscript' | 'subscript';
}

export interface DocxParagraph {
  locator: string;
  runs: DocxRun[];
  heading?: number;
  list?: { id: string; level: number; ordered: boolean; start?: number };
}

export interface DocxTableRow {
  locator: string;
  header?: boolean;
  cells: { paragraphs: DocxParagraph[]; span?: number }[];
}

export type DocxBlock = { kind: 'paragraph'; paragraph: DocxParagraph }
  | { kind: 'table'; rows: DocxTableRow[] };
