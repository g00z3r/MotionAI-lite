import { createHash } from 'node:crypto';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { TimetableExtraction, TimetableFile } from '../../../shared/timetable';
import { ServiceError } from '../../core/errors';
import { imageTimetable } from './timetableImage';
import { calendarTimetable } from './timetableIcs';
import { extractPdfLayout } from './pdfLayout';
import { listingMeetings } from './timetableText';

export async function extractTimetable(input: TimetableFile, zone: string): Promise<TimetableExtraction> {
  const bytes = Buffer.from(input.base64,'base64');
  const id = createHash('sha256').update(bytes).digest('hex');
  if (/\.ics$/i.test(input.filename)) {
    const text = bytes.toString('utf8');
    if (!/^\s*BEGIN:VCALENDAR\b/i.test(text)) throw new ServiceError('INVALID_INPUT','Choose a valid ICS calendar file.');
    return calendarTimetable(text,id,zone);
  }
  if (/\.pdf$/i.test(input.filename)) {
    const layout=await extractPdfLayout({filename:input.filename,pdfBase64:input.base64},{allowImageOnly:true});
    const {getDocument,OPS}=await import('pdfjs-dist/legacy/build/pdf.mjs');
    const result: TimetableExtraction={meetings:[],warnings:[]};
    let visualDocument: Awaited<ReturnType<typeof import('pdfjs-dist/legacy/build/pdf.mjs')['getDocument']>['promise']> | undefined;
    try {
      for (let page=1; page<=Math.min(10,layout.pages); page++) {
        const rows=layout.rows.filter(row=>row.page===page&&!row.furniture);
        const listed=listingMeetings(rows.map(row=>row.text).join('\n'),id,page);
        for (const meeting of listed) if (meeting.evidence) {
          const indices=meeting.evidence.locator?.match(/(\d+)–(\d+)$/);
          const group=indices ? rows.slice(+indices[1]-1,+indices[2]) : [];
          if (group.length) {
            const x=Math.min(...group.map(row=>row.box.x)),y=Math.min(...group.map(row=>row.box.y));
            meeting.evidence.box={x,y,width:Math.max(...group.map(row=>row.box.x+row.box.width))-x,
              height:Math.max(...group.map(row=>row.box.y+row.box.height))-y};
          }
        }
        // Accept listing rows only when both identity and day/time are local
        // to that row group. Calendar pages need their visual day columns.
        if (listed.some(row=>row.include) && !rows.some(row=>row.cells.filter(cell=>/^(?:mon|tue|wed|thu|fri|sat|sun)\w*\b/i.test(cell.text)).length>=3)) {
          result.meetings.push(...listed); continue;
        }
        try {
          if (!visualDocument) {
            visualDocument=await getDocument({data:new Uint8Array(bytes),isEvalSupported:false,verbosity:0,stopAtErrors:true}).promise;
          }
          const pdfPage=await visualDocument.getPage(page);
          const natural=pdfPage.getViewport({scale:1});
          let scale=Math.min(2.5,1850/natural.width,2000/natural.height);
          if (!rows.length) {
            // A page that is itself a scan can render near its raster's native
            // size. Resampling these letterforms before OCR loses detail.
            const operators=await pdfPage.getOperatorList();
            const rasters=operators.fnArray.flatMap((operation,index)=>{
              if (operation!==OPS.paintImageXObject) return [];
              const [,width,height]=operators.argsArray[index] as [string,number?,number?];
              return width&&height&&width>=400&&Math.abs(width/height/(natural.width/natural.height)-1)<.025 ? [{width,height}] : [];
            });
            if (rasters.length===1) scale=Math.min(1850/natural.width,2000/natural.height,rasters[0].width/natural.width);
          }
          const viewport=pdfPage.getViewport({scale});
          const canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
          await pdfPage.render({canvas:canvas as unknown as HTMLCanvasElement,viewport}).promise;
          const visual=await imageTimetable(canvas,id,page);
          result.meetings.push(...visual.meetings);
          result.warnings.push(...visual.warnings.map(warning=>`Page ${page} · ${warning}`));
          result.displayedWeek??=visual.displayedWeek;
        } catch (error) {
          result.meetings.push(...listed);
          result.warnings.push(`Page ${page} · ${error instanceof ServiceError ? error.message : 'The calendar page could not be read.'}`);
        }
      }
    } finally { await visualDocument?.destroy(); }
    if (layout.pages>10) result.warnings.push('Only the first ten PDF pages were examined.');
    return result;
  }
  const signature = bytes.subarray(0,12).toString('hex');
  if (!signature.startsWith('89504e470d0a1a0a') && !signature.startsWith('ffd8ff') && !/^52494646.{8}57454250/.test(signature)) {
    throw new ServiceError('INVALID_INPUT','Choose a PNG, JPEG, WebP, PDF, or ICS file.');
  }
  let image;
  try { image = await loadImage(bytes); } catch { throw new ServiceError('INVALID_INPUT','This image could not be opened. Try a PNG or JPEG screenshot.'); }
  if (image.width<100 || image.height<65 || image.width*image.height>32_000_000) throw new ServiceError('INVALID_INPUT','Choose a legible image under 32 megapixels.');
  const scale = Math.min(1,1750/image.width,2000/image.height);
  const canvas = createCanvas(Math.round(image.width*scale),Math.round(image.height*scale));
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  return imageTimetable(canvas,id,1);
}
