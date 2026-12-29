import type { SyllabusImport, SourceEvidence } from '../../../shared/types';
import { ServiceError } from '../../core/errors';
import type { StructTreeNode } from 'pdfjs-dist/types/src/display/api';

type TextTag = {heading?: number; cell?: number};
export interface PdfCell {text:string;x:number;y:number;width:number;height:number;font?:string;tag?:TextTag}
export interface PdfRow {
  page:number;pageHeight?:number;furniture?:boolean;text:string;originalText?:string;originalBox?:SourceEvidence['box'];cells:PdfCell[];box:NonNullable<SourceEvidence['box']>;
  heading?:string;locator?:string;method:SourceEvidence['method'];column?:number;tableColumns?:TableColumn[];
}
export interface PdfLayout {text:string;rows:PdfRow[];pages:number;tables:number;milliseconds:number}
type TableRole='title'|'date'|'weight'|'scheduleDate'|'releaseDate'|'deliverable'|'other';
type TableColumn={x:number;role:TableRole;percent?:boolean};
const pageLimit=100,textLimit=120000;

function textTags(tree: StructTreeNode | null) {
  const tags = new Map<string, TextTag>();
  const pending = tree ? [{node:tree, scope:{}}] : [];
  let index = 0;
  while (pending.length && index < 20_000) {
    const {node, scope} = pending.pop()!;
    index++;
    const next = /^H[1-6]?$/.test(node.role) ? {...scope, heading:index} :
      /^(?:TH|TD)$/.test(node.role) ? {...scope, cell:index} : scope;
    for (const child of node.children) {
      if ('children' in child) pending.push({node:child, scope:next});
      else if (child.type === 'content' && Object.keys(next).length) tags.set(child.id, next);
    }
  }
  return tags;
}

const ligatures: Record<string, string> = {
  'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st',
  'Ɵ': 'ti', 'Ʃ': 'tt',
};

export function normalizePdfLigatures(text: string) {
  return text.replace(/[ﬀ-ﬆƟƩ]/g, glyph => ligatures[glyph]).replace(/\S+/g, token => {
    if (/https?:\/\/|www\.|@[\w.-]+\.[\p{L}]{2,}|[\\/].*[\\/]/iu.test(token)) return token;
    // ASCII lookalikes are ambiguous. Restrict repairs to word forms whose
    // surrounding letters distinguish them from identifiers and ordinary text.
    return token
      .replace(/([a-z]{2,})[O23@](on(?:al(?:ly)?|s)?)\b/g, '$1ti$2')
      .replace(/([a-z]{2,})2al(?:ly)?\b/g, match => match.replace('2', 'ti'))
      .replace(/([a-z]{2,})O(?=cipat)/g, '$1ti')
      .replace(/\bInal\b/g, 'Final')
      .replace(/\b(Ref|ref)Iect/g, '$1lect')
      .replace(/\b([Ww]ri|[Ss]ubmi|[Aa]|[Pp]u)�(?=(?:en|ed|empt|ing)\b)/g, '$1tt')
      .replace(/\b([Oo])�(?=ice\b)/g, '$1ffi')
      .replace(/\b([Ee]|[Jj]e)�(?=(?:orts?|rey)\b)/g, '$1ff')
      .replace(/\b([Aa])�(?=er\b)/g, '$1ft')
      .replace(/\b([Dd]ra)\\(?![\w/\\])/g, '$1ft');
  });
}

export function pdfBytes(input:SyllabusImport){
  if(!/\.pdf$/i.test(input.filename)||input.pdfBase64.length>14000000||!/^[A-Za-z0-9+/]+={0,2}$/.test(input.pdfBase64.replace(/\s/g,'')))throw new ServiceError('INVALID_INPUT','Choose a valid syllabus PDF under 10 MB.');
  const bytes=Buffer.from(input.pdfBase64,'base64');
  if(bytes.length>10*1024*1024||bytes.subarray(0,5).toString()!=='%PDF-')throw new ServiceError('INVALID_INPUT','Choose a valid syllabus PDF under 10 MB.');
  return bytes;
}

function toRow(page:number,cells:PdfCell[],column?:number):PdfRow {
  const x=cells[0].x,y=Math.min(...cells.map(c=>c.y)),right=Math.max(...cells.map(c=>c.x+c.width));
  return {page,text:cells.map(c=>c.text).join('\t'),cells,column,box:{x,y,width:right-x,height:Math.max(...cells.map(c=>c.y+c.height))-y},method:'row'};
}

export const rowEvidence = (row:PdfRow):SourceEvidence=>({page:row.page,text:(row.originalText??row.text).slice(0,6000),box:row.locator?undefined:{...(row.originalBox??row.box)},locator:row.locator,heading:row.heading,method:row.method});

export function tableCellRole(row:PdfRow,cell:PdfCell):TableRole|undefined {
  return row.tableColumns?.reduce((best,column)=>Math.abs(column.x-cell.x)<Math.abs(best.x-cell.x)?column:best).role;
}

export function columnsFromHeader(row:PdfRow):TableColumn[]|undefined {
  if(row.cells.length<2)return;
  const cols=row.cells.map(({text,x,width}):TableColumn=>{
    const title=/^(?:assignments?\s*\/\s*evaluations?|assessments?\s*\/\s*(?:assignments?|evaluations?)|assignments?\s+or\s+tests?)$/i.test(text) || /^(?:(?:method of |graded |course |evaluation |assessment )?(?:assessment|evaluation)(?: (?:task|type|item|method|component))?s?|assignments?|tasks?|components?|items?(?: graded)?|grade components?)$/i.test(text);
    const weight=/^(?:%|(?:grade |total )?weight(?:ing)?s?(?:\s*\(?%\)?)?|% of (?:(?:final|course|total|overall) )?(?:grade|mark)|percentage(?:\s+of\s+(?:(?:final|course|total|overall)\s+)?(?:grade|mark))?|percent|contribution(?:\s+to\s+(?:final|course|total|overall)\s+(?:mark|grade))?(?:\s*\(?%\)?)?|marks?(?:\s*\(?%\)?)?|value(?:\s*\(?%\)?)?)$/i.test(text);
    const deadline=/^(?:due(?: date)?s?|deadlines?|submission date|assessment date)\s*\**$/i.test(text);
    const release=/^(?:releas(?:e|ed|es)(?: (?:on|date))?|opens?(?: on| date)?|available(?: on| from)?|posted(?: on| date)?)$/i.test(text);
    const deliverable=/^(?:deliverables?|graded work|due\s*\/\s*other topics|related lab\s*&\s*quiz)$/i.test(text);
    return {x:x+width/2,role:deliverable?'deliverable':title?'title':weight?'weight':deadline?'date':release?'releaseDate':/^(?:week(?:\s*#)?|date|week of|topic)$/i.test(text)?'scheduleDate':'other',...(weight&&/%|percent/i.test(text)?{percent:true}:{})};
  });
  const grading=cols.some(c=>c.role==='weight'||c.role==='date'||c.role==='releaseDate');
  if(grading)for(const col of cols)if(col.role==='deliverable')col.role='title';
  // A bare Date belongs to the graded component when the table is keyed by
  // assessment title and weight and has no separate schedule or date lane.
  if(cols.some(c=>c.role==='title')&&cols.some(c=>c.role==='weight')&&
      !cols.some(c=>c.role==='date'||c.role==='releaseDate')) {
    const dateColumns=cols.filter(c=>c.role==='scheduleDate');
    if(dateColumns.length===1&&/^date$/i.test(row.cells[cols.indexOf(dateColumns[0])].text))dateColumns[0].role='date';
  }
  if(cols.some(c=>c.role==='title'||c.role==='deliverable')&&(grading||cols.some(c=>c.role==='scheduleDate')))return cols;
}

function readingOrder(rows:PdfRow[],width:number):PdfRow[] {
  // A shared gutter through consecutive pairs of prose lines is stronger evidence
  // than a large gap in a single row, which may be a grading table.
  const gutter=width/2;
  const paired=(r:PdfRow)=>r.cells.length===2&&r.cells[0].x+r.cells[0].width<=gutter-5&&r.cells[1].x>=gutter+5&&r.cells.every(c=>!c.tag?.cell&&c.text.length>=28);
  const result:PdfRow[]=[];
  for(let i=0;i<rows.length;){
    let j=i;
    while(j<rows.length&&paired(rows[j])&&(j===i||rows[j-1].box.y-rows[j].box.y<32))j++;
    if(j-i<3){result.push(rows[i++]);continue;}
    for(const column of [0,1])for(const row of rows.slice(i,j))result.push(toRow(row.page,[row.cells[column]],column));
    i=j;
  }
  return result;
}

function markStructure(rows:PdfRow[], heights:Map<number,number>) {
  let heading='',table:TableColumn[]|undefined,tables=0,previous:PdfRow|undefined;
  const margins=new Map<string,Set<number>>();
  const isMargin=(row:PdfRow)=>row.box.y<48||row.box.y>(heights.get(row.page)||792)-38;
  const repeatKey=(text:string)=>text.trim().toLowerCase().replace(/\b\d+\b/g,'#');
  for(const row of rows)if(isMargin(row)){
    const key=repeatKey(row.text);
    const pages=margins.get(key)||new Set<number>();pages.add(row.page);margins.set(key,pages);
  }
  for(const row of rows){
    row.pageHeight = heights.get(row.page);
    if(isMargin(row)&&(/^\s*(?:page )?\d+(?: of \d+)?\s*$/i.test(row.text)||(margins.get(repeatKey(row.text))?.size||0)>1)){row.furniture=true;continue;}
    if(previous&&row.column!==previous.column)heading='';
    if(previous&&row.page!==previous.page&&row.box.y<(heights.get(row.page)||792)*0.68)table=undefined;
    const header=columnsFromHeader(row);
    const taggedHeading=row.cells[0]?.tag?.heading;
    const shortHeading=row.text.length<110&&row.cells.length===1&&!/\d\s*%|\d{1,2}:\d|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s+\d/i.test(row.text)&&
      (/^(?=.*[A-Z]{2})[A-Z\s&\d.:–\/-]+$/.test(row.text)||/^(?:[IVX\d.]+\s+)?(?:course (?:requirements|evaluation|information|description)|grading|assessments?|evaluation|office hours|lectures?|tutorials?|laborator\w*|schedule|polic\w*|academic integrity|required readings|references|textbooks|late assignments)\b(?:\s+\w+){0,4}\s*:?$/i.test(row.text));
    if(header){table=header;tables++;if(header.some(c=>c.role==='scheduleDate'))heading='Week schedule';}
    else if(shortHeading||taggedHeading&&row.cells.every(cell=>cell.tag?.heading===taggedHeading)){heading=row.text.slice(0,300);table=undefined;}
    else if(table&&previous?.page===row.page&&previous.box.y-row.box.y>Math.max(30,previous.box.height*2.6))table=undefined;
    row.heading=heading;
    if(table){row.tableColumns=table;row.method='table';}
    previous=row;
  }
  return tables;
}

export async function extractPdfLayout(input:SyllabusImport,{allowImageOnly=false,useStructureTags=false}={}):Promise<PdfLayout>{
  const started=performance.now(),bytes=pdfBytes(input);
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loading=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,verbosity:0,stopAtErrors:true});
  const rows:PdfRow[]=[],heights=new Map<number,number>();
  let pages=0,characters=0;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new ServiceError('PDF_TIMEOUT','Reading this PDF took too long. Try a shorter PDF or enter course details manually.')),12000);});
  try{
    const doc=await Promise.race([loading.promise,timeout]);pages=doc.numPages;
    if(pages>pageLimit)throw new ServiceError('PDF_TOO_LONG','Upload the course outline alone (up to 100 pages).');
    for(let page=1;page<=pages;page++){
      const p=await Promise.race([doc.getPage(page),timeout]), viewport=p.getViewport({scale:1,rotation:0});
      heights.set(page,viewport.height);
      const tags = useStructureTags ? await Promise.race([p.getStructTree().catch(() => null),timeout]).then(textTags) : new Map<string, TextTag>();
      const reader=p.streamTextContent({includeMarkedContent:tags.size>0}).getReader();
      const items:PdfCell[]=[];
      const tagStack:(TextTag|undefined)[]=[];
      try{
        for(;;){
          const {done,value}=await Promise.race([reader.read(),timeout]);
          if(done)break;
          for(const item of value.items){
            if (!('str' in item)) {
              if (item.type === 'endMarkedContent') tagStack.pop();
              else tagStack.push(tags.get(item.id) ?? tagStack.at(-1));
              continue;
            }
            if(!item.str.trim())continue;
            characters+=item.str.length+1;
            if(characters>textLimit)throw new ServiceError('PDF_TOO_LONG','Upload the course syllabus alone (up to 120,000 text characters).');
            items.push({text:item.str,x:item.transform[4],y:item.transform[5],width:Math.abs(item.width),height:Math.abs(item.height)||Math.abs(item.transform[3])||10,font:item.fontName,tag:tagStack.at(-1)});
          }
        }
      }finally{void reader.cancel().catch(()=>undefined);}
      items.sort((a,b)=>b.y-a.y||a.x-b.x);
      const lines:PdfCell[][]=[];
      for(const item of items){
        const line=lines.at(-1);
        if(line&&Math.abs(line[0].y-item.y)<=Math.max(2,Math.min(line[0].height,item.height)*0.25))line.push(item);
        else lines.push([item]);
      }
      const visual=lines.map(line=>{
        const cells:PdfCell[]=[];
        for(const part of line.sort((a,b)=>a.x-b.x)){
          const last=cells.at(-1),gap=last?part.x-last.x-last.width:Infinity;
          if(last&&last.tag?.cell===part.tag?.cell&&last.tag?.heading===part.tag?.heading&&gap<Math.max(7,part.height*0.65)){
            last.text+=`${gap>1?' ':''}${part.text}`;last.width=Math.max(last.width,part.x+part.width-last.x);last.height=Math.max(last.height,part.height);
          }else cells.push({...part});
        }
        return toRow(page,cells);
      });
      rows.push(...readingOrder(visual,viewport.width));
      p.cleanup();
    }
  }catch(error){
    if(error instanceof ServiceError)throw error;
    const encrypted=error instanceof Error&&error.name==='PasswordException';
    throw new ServiceError('INVALID_PDF',encrypted?'This PDF is password protected. Upload an unlocked copy.':'Could not read this PDF. Choose a valid text PDF or enter the course manually.');
  }finally{clearTimeout(timer);await loading.destroy().catch(()=>undefined);}
  for(const row of rows){
    const original=row.text;
    for(const cell of row.cells)cell.text=normalizePdfLigatures(cell.text);
    row.text=row.cells.map(cell=>cell.text).join('\t');
    if(row.text!==original)row.originalText=original;
  }
  const text=rows.map(row=>row.text).join('\n');
  if(!allowImageOnly&&text.replace(/\s/g,'').length<20)throw new ServiceError('NO_PDF_TEXT','No readable text found. Scanned PDFs need OCR. You can open this PDF and enter the course details manually.');
  const tables=markStructure(rows,heights);
  return {text,rows,pages,tables,milliseconds:performance.now()-started};
}
