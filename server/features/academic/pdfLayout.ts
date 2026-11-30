import type { SyllabusImport, SourceEvidence } from '../../../shared/types';
import { ServiceError } from '../../core/errors';
export interface PdfCell {text:string;x:number;y:number;width:number;height:number}
export interface PdfRow {page:number;text:string;cells:PdfCell[];box:NonNullable<SourceEvidence['box']>;heading?:string;method:SourceEvidence['method']}
export interface PdfLayout {text:string;rows:PdfRow[];pages:number;tables:number;milliseconds:number}
export function pdfBytes(input:SyllabusImport){
 if(!/\.pdf$/i.test(input.filename)||input.pdfBase64.length>14000000||!/^[A-Za-z0-9+/]+={0,2}$/.test(input.pdfBase64.replace(/\s/g,'')))throw new ServiceError('INVALID_INPUT','Choose a valid syllabus PDF under 10 MB.');
 const bytes=Buffer.from(input.pdfBase64,'base64');
 if(bytes.length>10*1024*1024||bytes.subarray(0,5).toString()!=='%PDF-')throw new ServiceError('INVALID_INPUT','Choose a valid syllabus PDF under 10 MB.');
 return bytes;
}
export async function extractPdfLayout(input:SyllabusImport):Promise<PdfLayout>{
 const started=performance.now(),bytes=pdfBytes(input);
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const loading=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,verbosity:0});
 const rows:PdfRow[]=[];let pages=0;
 try{
  const doc=await loading.promise;pages=doc.numPages;
  if(pages>100)throw new ServiceError('PDF_TOO_LONG','Upload the course outline alone (up to 100 pages).');
  for(let page=1;page<=pages;page++){
   const p=await doc.getPage(page),content=await p.getTextContent();
   const lines:PdfCell[][]=[];
   const items:PdfCell[]=content.items.flatMap(item=>'str' in item&&item.str.trim()?[{text:item.str,x:item.transform[4],y:item.transform[5],width:item.width,height:Math.abs(item.height)||Math.abs(item.transform[3])||10}]:[]).sort((a,b)=>b.y-a.y||a.x-b.x);
   for(const item of items){const line=lines.find(l=>Math.abs(l[0].y-item.y)<=Math.max(2,Math.min(l[0].height,item.height)*0.25));if(line)line.push(item);else lines.push([item]);}
   for(const line of lines){
    line.sort((a,b)=>a.x-b.x);const cells:PdfCell[]=[];
    for(const part of line){const last=cells.at(-1);if(last&&part.x-last.x-last.width<Math.max(7,part.height*0.65)){last.text+=`${part.x-last.x-last.width>1?' ':''}${part.text}`;last.width=part.x+part.width-last.x;last.height=Math.max(last.height,part.height);}else cells.push({...part});}
    const x=Math.min(...cells.map(c=>c.x)),y=Math.min(...cells.map(c=>c.y)),right=Math.max(...cells.map(c=>c.x+c.width));
    rows.push({page,text:cells.map(c=>c.text).join('\t'),cells,box:{x,y,width:right-x,height:Math.max(...cells.map(c=>c.height))},method:'row'});
   }
   p.cleanup();
  }
 }catch(e){if(e instanceof ServiceError)throw e;throw new ServiceError('INVALID_PDF','Could not read this PDF. Use an unencrypted text PDF, or add the course manually.');}
 finally{await loading.destroy().catch(()=>undefined);}
 const text=rows.map(r=>r.text).join('\n');
 if(text.replace(/\s/g,'').length<40)throw new ServiceError('NO_PDF_TEXT','No readable text found. Scanned PDFs need OCR; upload a text PDF or add the course manually.');
 if(text.length>120000)throw new ServiceError('PDF_TOO_LONG','Upload the course syllabus alone (up to 120,000 text characters).');
 let heading='',table=false,tables=0,lastPage=0;
 for(const row of rows){
  if(row.page!==lastPage){table=false;lastPage=row.page;}
  if((/(?:assessment|evaluation|assignment|task|component|item graded).*(?:due|date|weight|%)/i.test(row.text)||/week.*assessment/i.test(row.text))&&row.cells.length>1){table=true;tables++;if(/week/i.test(row.text))heading='Week schedule';}
  else if(row.text.length<110&&row.cells.length===1&&!/\d{1,2}\s*%|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s+\d/i.test(row.text)&&(/^[A-Z\s&\d.:–-]+$/.test(row.text)||/^(?:[IVX\d.]+\s+)?(?:course requirements|grading|assessments?|evaluation|office hours|lectures?|tutorials?|laborator|schedule|polic|academic integrity|required readings|references|textbooks)/i.test(row.text))){heading=row.text;table=false;}
  row.heading=heading;if(table)row.method='table';
 }
 return {text,rows,pages,tables,milliseconds:performance.now()-started};
}
