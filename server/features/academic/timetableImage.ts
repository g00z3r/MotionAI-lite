import { spawn } from 'node:child_process';
import { createCanvas, type Canvas } from '@napi-rs/canvas';
import type { TimetableExtraction, TimetableMeeting } from '../../../shared/timetable';
import { ServiceError } from '../../core/errors';
import { axisTime, clock, courseCodeIn, daysIn, listingMeetings, meetingFromText, minute, writtenRange } from './timetableText';

type Box = { x: number; y: number; width: number; height: number };
type Word = Box & { text: string; line: string; confidence: number };
type Column = { day: number; x: number; left: number; right: number; bottom: number };
type Axis = (y: number) => number;

let running = 0;
const waiting: (() => void)[] = [];
async function ocr(canvas: Canvas, mode: number, scale = 1, offset = 0): Promise<Word[]> {
  if (running >= 3) await new Promise<void>(resolve => waiting.push(resolve));
  else running++;
  try {
    const tsv = await new Promise<string>((resolve,reject) => {
      const child = spawn(process.env.MOTION_TESSERACT || 'tesseract', ['stdin','stdout','-l','eng','--psm',String(mode),'--dpi','180','tsv'], {
        windowsHide: true, env: { ...process.env, OMP_THREAD_LIMIT:'1' }, timeout: 16000
      });
      const chunks: Buffer[] = [];
      child.stdout.on('data', chunk => chunks.push(chunk));
      child.stderr.resume();
      child.stdin.on('error', () => {});
      child.once('error', () => reject(new ServiceError('OCR_UNAVAILABLE','Image reading needs local Tesseract OCR with English data. Use a calendar file or install Tesseract and try again.')));
      child.once('close', code => code === 0 ? resolve(Buffer.concat(chunks).toString('utf8')) : reject(new ServiceError('OCR_FAILED','Could not read this image. Try a clearer screenshot.')));
      child.stdin.end(canvas.toBuffer('image/png'));
    });
    return tsv.split(/\r?\n/).flatMap(row => {
      const [level,page,block,paragraph,line,,x,y,width,height,confidence,value] = row.split('\t');
      return level === '5' && value?.trim() ? [{ text:value, line:[page,block,paragraph,line].join(':'), confidence:+confidence,
        x:(+x-offset)/scale,y:(+y-offset)/scale,width:+width/scale,height:+height/scale }] : [];
    });
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

function prepare(source: Canvas, box: Box, scale: number, contrast: boolean, padding = 0) {
  const canvas = createCanvas(Math.round(box.width*scale)+2*padding,Math.round(box.height*scale)+2*padding);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle='white'; ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(source,box.x,box.y,box.width,box.height,padding,padding,canvas.width-2*padding,canvas.height-2*padding);
  if (!contrast) return canvas;
  const pixels = ctx.getImageData(padding,padding,canvas.width-2*padding,canvas.height-2*padding);
  const values = new Uint32Array(256);
  const light = (i: number) => Math.round(pixels.data[i]*.299+pixels.data[i+1]*.587+pixels.data[i+2]*.114);
  for (let i=0; i<pixels.data.length; i+=4) values[light(i)]++;
  const mid = (fraction: number) => {
    let total=0;
    return values.findIndex(n => (total+=n) >= pixels.width*pixels.height*fraction);
  };
  const darkMode = mid(.5) < 105, low = mid(.015), high = Math.max(low+24,mid(.985));
  for (let i=0; i<pixels.data.length; i+=4) {
    const value = Math.max(0,Math.min(255,Math.round((light(i)-low)*255/(high-low))));
    pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=darkMode ? 255-value : value;
  }
  ctx.putImageData(pixels,padding,padding);
  return canvas;
}

function wordLines(words: Word[]) {
  const lines = new Map<string,Word[]>();
  for (const word of words) {
    if (!lines.has(word.line)) lines.set(word.line,[]);
    lines.get(word.line)!.push(word);
  }
  return [...lines.values()];
}
function textLines(words: Word[]) {
  return wordLines(words).sort((a,b)=>a[0].y-b[0].y).map(line => line.sort((a,b)=>a.x-b.x).map(word=>word.text).join(' ')).join('\n');
}
const center = (box: Box) => box.x+box.width/2;
const midY = (box: Box) => box.y+box.height/2;
const median = (values: number[]) => [...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
const colorDistance = (a: number[],b: number[]) => a.reduce((sum,value,i)=>sum+Math.abs(value-b[i]),0);

function singleLetterColumns(words: Word[], width: number, height: number): Column[] {
  const letters = words.filter(word => /^[MTWRFS]$/i.test(word.text.trim()) && word.y < height * .36);
  const rows = letters
    .map(word => letters.filter(other => Math.abs(midY(other) - midY(word)) < Math.max(6, word.height * .9)).sort((a, b) => center(a) - center(b)))
    .filter(row => row.length >= 5 && row.length <= 7)
    .sort((a, b) => b.length - a.length || a[0].y - b[0].y);
  for (const row of rows) {
    const seq = row.map(w => w.text.trim().toUpperCase()).join('');
    let days: number[] | undefined;
    if (seq === 'MTWRF' || seq === 'MTWTF') days = [1, 2, 3, 4, 5];
    else if (seq === 'MTWRFS' || seq === 'MTWTFS') days = [1, 2, 3, 4, 5, 6];
    else if (seq === 'SMTWRFS' || seq === 'SMTWTFS') days = [7, 1, 2, 3, 4, 5, 6];
    else if (seq === 'MTWRFSS' || seq === 'MTWTFSS') days = [1, 2, 3, 4, 5, 6, 7];
    if (!days) continue;
    const gaps = row.slice(1).map((next, i) => center(next) - center(row[i]));
    const unit = median(gaps);
    if (unit < 35 || gaps.some(g => Math.abs(g - unit) > unit * .28)) continue;
    const bottom = Math.max(...row.map(word => word.y + word.height));
    return row.map((word, i) => ({
      day: days![i], x: center(word), bottom,
      left: Math.max(0, center(word) - Math.min(gaps[i - 1] ?? unit, unit * 1.3) / 2),
      right: Math.min(width, center(word) + Math.min(gaps[i] ?? unit, unit * 1.3) / 2)
    }));
  }
  return [];
}

function columnsFor(words: Word[], width: number, height: number): Column[] {
  const headings = words.flatMap(word => {
    const day = daysIn(word.text)[0];
    return day && /^[a-z]+[.,]?$/i.test(word.text) && word.y < height*.42 ? [{word,day}] : [];
  });
  const rows = headings.map(({word}) => headings.filter(other => Math.abs(midY(other.word)-midY(word)) < Math.max(5,word.height*.9)))
    .sort((a,b) => new Set(b.map(x=>x.day)).size-new Set(a.map(x=>x.day)).size || a[0].word.y-b[0].word.y);
  const best = rows[0]?.sort((a,b)=>center(a.word)-center(b.word)) || [];
  if (best.length < 2 || best.length > 7 || new Set(best.map(x=>x.day)).size !== best.length) return singleLetterColumns(words, width, height);
  const gaps = best.slice(1).map((next,i) => center(next.word)-center(best[i].word));
  const unit = median(gaps);
  if (unit < 25) return singleLetterColumns(words, width, height);
  const bottom = Math.max(...best.map(({word})=>word.y+word.height));
  return best.map(({word,day},i) => ({day,x:center(word), bottom,
    left: Math.max(0,center(word)-Math.min(gaps[i-1]??unit,unit*1.3)/2),
    right: Math.min(width,center(word)+Math.min(gaps[i]??unit,unit*1.3)/2)}));
}

function coloredBlocks(surface: Canvas, column: Column, pixels:Uint8ClampedArray, base:number[]): Box[] {
  const {left,right,bottom} = column;
  const width = right-left;
  const rgb = (x:number,y:number) => {
    const i=(y*surface.width+x)*4;
    return [pixels[i],pixels[i+1],pixels[i+2]];
  };
  const first = Math.max(0,Math.ceil(bottom));
  const x1=Math.max(0,Math.ceil(left)),x2=Math.min(surface.width-1,Math.floor(right));
  const colorKey=(color:number[])=>color.map(value=>Math.round(value/12)).join(':');
  const palette=new Map<string,{color:number[];count:number}>();
  for(let y=first;y<surface.height;y+=2) for(let x=x1+2;x<x2-1;x+=3) {
    const color=rgb(x,y),key=colorKey(color);
    const group=palette.get(key);
    if (group) group.count++;
    else palette.set(key,{color,count:1});
  }
  const fills:number[][]=[];
  for (const {color,count} of [...palette.values()].sort((a,b)=>b.count-a.count)) {
    if (count < (surface.height-first)*width*.0025 || fills.length>=7) break;
    if (colorDistance(color,base)>=38 && fills.every(fill=>colorDistance(fill,color)>55)) fills.push(color);
  }
  const rows = Array.from({length:surface.height-first},(_,i)=>{
    const colors=Array.from({length:x2-x1+1},(_,x)=>rgb(x1+x,first+i));
    const scored=fills.map(fill=>{
      const nearby=colors.filter(color=>colorDistance(fill,color)<70 && colorDistance(base,color)>33);
      const center=nearby.length ? [0,1,2].map(channel=>median(nearby.map(color=>color[channel]))) : base;
      return {fill,coverage:nearby.length/colors.length,shift:colorDistance(center,fill),flat:nearby.filter(color=>colorDistance(center,color)<16).length/colors.length};
    }).sort((a,b)=>b.coverage-a.coverage||a.shift-b.shift);
    const best=scored[0];
    if (!best || best.coverage<.27) return {fill:undefined,separator:colors.filter(color=>colorDistance(base,color)<80).length/colors.length>.78};
    if (best.flat>.75 && best.shift>32) return {fill:undefined,separator:true};
    return {fill:best.fill,separator:false};
  });
  for(let i=1;i<rows.length-1;i++) {
    if (rows[i].separator || rows[i].fill) continue;
    const before=rows[i-1].fill,after=rows[i+1].fill;
    if (before && after && colorDistance(before,after)<45) rows[i].fill=before;
  }
  const boxes: Box[] = [];
  for (let i=0; i<rows.length;) {
    const color=rows[i].fill;
    if (!color) { i++; continue; }
    let j=i+1;
    while (j<rows.length && rows[j].fill && colorDistance(rows[j].fill!,color)<55) j++;
    if (j-i >= Math.max(15,surface.height*.018)) {
      const y=first+i;
      let from=x2,to=x1;
      for (let x=x1;x<=x2;x++) {
        if ([0,1,2,3,4,5].some(offset=>colorDistance(rgb(x,y+offset),color)<62)) {from=Math.min(from,x);to=Math.max(to,x);}
      }
      if (to-from > width*.35) boxes.push({x:from,y,width:to-from+1,height:j-i});
    }
    i=j;
  }
  return boxes;
}

function axisFor(words: Word[], first: Column, surface:Canvas): Axis | undefined {
  const gutter = words.filter(word => word.x+word.width <= first.left+4 && word.y > first.bottom);
  let points = wordLines(gutter).flatMap(line => {
    const parsed = axisTime(line.map(word=>word.text).join(' '));
    return parsed ? [{y:midY(line[0]),...parsed}] : [];
  }).sort((a,b)=>a.y-b.y);
  // Support bare hour axis labels (e.g. "8", "9", "10", "11", "12", "13", "14" on ACORN / modern portals)
  if (points.length < 3) {
    points = wordLines(gutter).flatMap(line => {
      const parsed = axisTime(line.map(word=>word.text).join(' '), true);
      return parsed ? [{y:midY(line[0]),...parsed}] : [];
    }).sort((a,b)=>a.y-b.y);
  }
  if (points.length < 3) return;
  let anchor = points.findIndex(point=>point.absolute);
  // If axis uses plain 12h clock without AM/PM (e.g. 8:00, 9:00, 10:00, 11:00, 12:00, 1:00), anchor 12:00 as noon or first 7:00–11:00 as AM
  if (anchor < 0) {
    const noonIdx = points.findIndex(p => p.value === 12 * 60);
    if (noonIdx >= 0) { points[noonIdx].absolute = true; anchor = noonIdx; }
    else if (points[0].value >= 7 * 60 && points[0].value <= 11 * 60) { points[0].absolute = true; anchor = 0; }
    else return;
  }
  for (let i=anchor+1; i<points.length; i++) if (!points[i].absolute && points[i].value <= points[i-1].value) points[i].value += 720;
  for (let i=anchor-1; i>=0; i--) if (!points[i].absolute && points[i].value >= points[i+1].value) points[i].value -= 720;
  if (points.some((point,i)=>i>0 && point.value<=points[i-1].value)) return;
  const deltas = points.slice(1).map((point,i)=>(point.y-points[i].y)/(point.value-points[i].value));
  const slope = median(deltas);
  if (slope <= 0 || deltas.some(value=>Math.abs(value-slope)>slope*.19)) return;
  const offset = median(points.map(point=>point.y-point.value*slope));
  if (points.some(point=>Math.abs((point.y-offset)/slope-point.value)>12)) return;
  const pixels=surface.getContext('2d').getImageData(0,0,surface.width,surface.height).data;
  const shifts=points.flatMap(point=>{
    let best=0,shift:number|undefined;
    for(let y=Math.max(1,Math.round(point.y-24*slope));y<=Math.min(surface.height-1,point.y+4*slope);y++) {
      let hits=0,total=0;
      for(let x=Math.ceil(first.right);x<surface.width-16;x+=Math.max(4,Math.round(surface.width/80))) {
        const at=(y*surface.width+x)*4,before=at-surface.width*4;
        if (Math.abs(pixels[at]-pixels[before])+Math.abs(pixels[at+1]-pixels[before+1])+Math.abs(pixels[at+2]-pixels[before+2])>30) hits++;
        total++;
      }
      const support=hits/Math.max(1,total);
      if (support>.38 && support-Math.abs(y-point.y)*.003>best) {best=support-Math.abs(y-point.y)*.003;shift=y-point.y;}
    }
    return shift===undefined?[]:[shift];
  });
  const shift=shifts.length>=points.length*.6 && Math.max(...shifts)-Math.min(...shifts)<slope*10 ? median(shifts) : 0;
  return y => Math.round((y-offset-shift)/slope/5)*5;
}

const boxEvidence = (canvas: Canvas, box: Box, text: string, page: number) => ({
  page,text:text.slice(0,6000),method:'table' as const,locator:'Timetable image (relative coordinates)',
  box:{x:box.x/canvas.width,y:box.y/canvas.height,width:box.width/canvas.width,height:box.height/canvas.height}
});

async function readBlock(surface: Canvas, box: Box, id: string, page: number, day: number, axis?:Axis) {
  const factor=Math.min(6.5,300/box.width);
  const scales = [factor,factor*1.35];
  const readings: {candidate:TimetableMeeting;box:Box;quality:number}[][] = [];
  for (const scale of scales) {
    const words = await ocr(prepare(surface,box,scale,true,12),6,scale,12);
    const lines=wordLines(words).sort((a,b)=>a[0].y-b[0].y);
    const labels=lines.map(line=>line.sort((a,b)=>a.x-b.x).map(word=>word.text).join(' '));
    const starts=[0];
    for (let i=1;i<labels.length;i++) {
      const code=courseCodeIn(labels[i]);
      if (code?.index!==0) continue;
      const tail=labels[i].slice(code[0].length).trim();
      if (!tail && /^[A-Z]{1,3}[O0]?\d{1,4}[A-Z]?$/i.test(labels[i])) continue;
      if (/^[-–]/.test(tail) || /^(?:[a-z]{1,3}\d{1,4}\s*)?(?:lecture|lec|tutorial|tut|lab|pra|practical|seminar|workshop)\b/i.test(tail) ||
        /^(?:[a-z]{1,3}\d{1,4}\s*)?(?:lecture|lec|tutorial|tut|lab|pra|practical|seminar|workshop)\b/i.test(labels.slice(i+1,i+3).join(' '))) starts.push(i);
    }
    const items=starts.map((first,index)=>{
      const last=starts[index+1]||labels.length;
      const text=labels.slice(first,last).join('\n');
      const breakAt=(at:number)=>Math.round((lines[at-1][0].y+lines[at-1][0].height+lines[at][0].y)/2);
      const top=first ? breakAt(first):0,bottom=last<labels.length ? breakAt(last):box.height;
      const portion={...box,y:box.y+top,height:Math.max(1,bottom-top)};
      const candidate=meetingFromText(`${id}:${index}`,text,boxEvidence(surface,portion,text,page),day,axis?.(portion.y));
      const group=lines.slice(first,last).flat();
      const quality=group.length ? group.reduce((sum,word)=>sum+word.confidence,0)/group.length : 0;
      return {candidate,box:portion,quality:quality+Number(!!candidate.code)*35+Number(!!candidate.start)*35+Number(candidate.kind!=='class')*12+Number(!!candidate.section)*12};
    });
    readings.push(items);
  }
  const score=(items:typeof readings[number])=>items.reduce((total,item)=>total+item.quality-75,0);
  readings.sort((a,b)=>score(b)-score(a));
  return readings[0].map((item,index)=>{
    const other=readings[1].length===readings[0].length ? readings[1][index] : undefined;
    const [best,alternate]=other && other.quality>item.quality ? [other,item] : [item,other];
    return {row:best.candidate,alternate:alternate?.candidate||best.candidate,box:best.box,split:readings[0].length>1};
  });
}

const similarCode = (a: string,b: string) => {
  const [subject,number] = a.split(' '), [other,alternate] = b.split(' ');
  if (!number || !alternate || subject!==other || number.length!==alternate.length) return false;
  const differing = [...number].map((letter,i)=>[letter,alternate[i]]).filter(([first,second])=>first!==second);
  return differing.length===1 && /^(?:[T7]{2}|[O0Q]{2}|[I1L]{2}|[MN]{2}|[S5]{2}|[B8]{2}|[Z2]{2})$/.test(differing[0].join(''));
};

export async function imageTimetable(surface: Canvas, id: string, page: number, deskew=true): Promise<TimetableExtraction> {
  const scale = Math.min(4,1800/surface.width,2250/surface.height);
  const bounds={x:0,y:0,width:surface.width,height:surface.height};
  let words = await ocr(prepare(surface,bounds,scale,true),11,scale);
  if (deskew) {
    const headings=words.filter(word=>daysIn(word.text).length && /^[A-Za-z]+$/.test(word.text) && word.y<surface.height*.36).sort((a,b)=>a.x-b.x);
    const consistent = headings.filter(word=>headings.filter(other=>Math.abs(other.y-word.y)<surface.width*.022+5).length>=4);
    const slopes=consistent.flatMap((word,index)=>consistent.slice(index+1).filter(other=>other.x-word.x>surface.width*.18)
      .map(other=>(midY(other)-midY(word))/(center(other)-center(word))));
    const slope=median(slopes);
    if (Number.isFinite(slope) && Math.abs(slope)>.007 && Math.abs(slope)<.11 && slopes.filter(value=>Math.abs(value-slope)<.007).length>=slopes.length*.67) {
      const shift=Math.max(0,surface.width*slope), rectified=createCanvas(surface.width,surface.height+Math.ceil(Math.abs(surface.width*slope)));
      const ctx=rectified.getContext('2d');
      ctx.fillStyle='white';ctx.fillRect(0,0,rectified.width,rectified.height);
      ctx.transform(1,-slope,0,1,0,shift);ctx.drawImage(surface,0,0);
      const result=await imageTimetable(rectified,id,page,false);
      for (const row of result.meetings) if (row.evidence?.box) {
        const b=row.evidence.box,top=b.y*rectified.height+b.x*surface.width*slope-shift;
        const spread=b.width*surface.width*slope;
        const y=Math.max(0,Math.min(top,top+spread)),bottom=Math.min(surface.height,top+b.height*rectified.height+Math.max(0,spread));
        row.evidence.box={...b,y:y/surface.height,height:Math.max(0,bottom-y)/surface.height};
      }
      return result;
    }
  }
  let columns=columnsFor(words,surface.width,surface.height);
  if (columns.length>=2 && columns.length<6) {
    const bandHeight=Math.max(17,Math.round(surface.height*.025));
    const y=Math.max(0,Math.floor(columns[0].bottom-bandHeight));
    const headingBox={x:0,y,width:surface.width,height:bandHeight+4};
    const textScale=Math.min(4,2600/surface.width);
    const band=await ocr(prepare(surface,headingBox,textScale,true,9),7,textScale,9);
    const added=band.filter(word=>daysIn(word.text).length).map(word=>({...word,y:word.y+y}));
    const merged=[...words.filter(word=>!added.some(extra=>Math.abs(extra.x-word.x)<Math.max(5,word.width*.4) && Math.abs(extra.y-word.y)<bandHeight*.5)),...added];
    const more=columnsFor(merged,surface.width,surface.height);
    if (more.length>columns.length) {columns=more;words=merged;}
  }
  const warnings: string[] = [];
  if (!columns.length) {
    const meetings = listingMeetings(textLines(words),id,page);
    return {meetings,warnings:meetings.some(row=>row.include) ? [] : ['Day headings or readable listing rows could not be located. Try an uncropped screenshot with the days and times visible.']};
  }
  const axis = axisFor(words,columns[0],surface);
  const dayDates = columns.map(column => {
    const found=words.filter(word=>center(word)>=column.left && center(word)<column.right && word.y>=column.bottom-1 && word.y<=column.bottom+27);
    return textLines(found).match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s*(\d{1,2})\b/i)?.slice(1,3).join(' ');
  });
  const datedHeading=textLines(words.filter(word=>word.y<columns[0].bottom)).match(/\bweek\s+of\s+([a-z]{3,9}\s+\d{1,2}(?:,\s*\d{4})?)/i)?.[1];
  const displayedWeek = dayDates[0] && dayDates.at(-1) ? `${dayDates[0]} – ${dayDates.at(-1)}` : datedHeading ? `Week of ${datedHeading}` : undefined;
  const pixels=surface.getContext('2d').getImageData(0,0,surface.width,surface.height).data;
  const palette=new Map<string,{color:number[];frequency:number}>();
  for(let y=Math.ceil(columns[0].bottom);y<surface.height;y+=3) for(let x=1;x<surface.width;x+=5) {
    const i=(y*surface.width+x)*4,color=[pixels[i],pixels[i+1],pixels[i+2]];
    const key=color.map(value=>Math.round(value/16)).join(':');
    const entry=palette.get(key);
    if(entry) entry.frequency++;
    else palette.set(key,{color,frequency:1});
  }
  const base=[...palette.values()].sort((a,b)=>b.frequency-a.frequency)[0].color;
  const blocks = columns.flatMap(column => coloredBlocks(surface,column,pixels,base).map(box=>({column,box}))).slice(0,90);
  const analyzed = (await Promise.all(blocks.map(({column,box},i) => readBlock(surface,box,`${id}:${page}:block${i}`,page,column.day,axis)))).flat();
  const candidates = analyzed.filter(({row,alternate}) => row.code || alternate.code || row.start || alternate.start || row.kind!=='class');
  const counts = new Map<string,number>();
  for (const {row,alternate} of candidates) for (const code of new Set([row.code,alternate.code])) if (code) counts.set(code,(counts.get(code)??0)+1);
  const locationKey=(name?:string)=>name?.toUpperCase().replace(/[^A-Z0-9]/g,'');
  const written = candidates.filter(({row,split})=>row.start && row.end && !split);
  const aligned = axis && written.filter(({row,box}) => Math.abs(axis(box.y)-minute(row.start!))<=15 && Math.abs(axis(box.y+box.height)-minute(row.end!))<=15);
  // Some portal rows expand to fit text. A verified axis must agree with the
  // majority of written windows before it can infer any other window.
  const usableAxis = axis && (!written.length || aligned!.length >= written.length*.65) ? axis : undefined;
  for (const {row,alternate,box,split} of candidates) {
    const repeated = [...counts].filter(([code,count])=>count >= 2 && count > (counts.get(row.code)??0) && similarCode(row.code,code));
    if (repeated.length===1 && ((counts.get(row.code)??0)===1 || alternate.code===repeated[0][0])) row.code=repeated[0][0];
    else if (alternate.code && row.code && alternate.code!==row.code && !repeated.length && (counts.get(row.code)??0)<=1) row.issues.push('Check the course code against the class block.');
    if (row.location) {
      const sameLocation = candidates.flatMap(item=>[item.row,item.alternate]).filter(item=>item.code===row.code && item.section===row.section && locationKey(item.location)===locationKey(row.location));
      const forms=sameLocation.map(item=>item.location!);
      const preferred=forms.sort((a,b)=>forms.filter(value=>value===b).length-forms.filter(value=>value===a).length||b.length-a.length)[0];
      if (preferred) row.location=preferred;
    }
    const peers = written.filter(other=>other.row.id!==row.id && other.row.day!==row.day);
    const peersAt = (edge:number,which:'start'|'end') => peers.filter(other=>Math.abs(other.box.y+(which==='end'?other.box.height:0)-edge)<=2).map(other=>other.row[which]!);
    const agreed=(times:string[])=>times.length>=2 && new Set(times).size===1 ? times[0] : undefined;
    const peerStart=split?undefined:agreed(peersAt(box.y,'start')),peerEnd=split?undefined:agreed(peersAt(box.y+box.height,'end'));
    if (alternate.start && row.start && (alternate.start!==row.start || alternate.end!==row.end)) {
      if (peerStart===alternate.start && peerEnd===alternate.end) {
        row.start=alternate.start;row.end=alternate.end;row.evidence=alternate.evidence;
      } else if (peerStart!==row.start || peerEnd!==row.end) row.issues.push('Two readings of the printed times disagree.');
    }
    if (row.start && row.end && ((peerStart && Math.abs(minute(peerStart)-minute(row.start))>8) ||
      (peerEnd && Math.abs(minute(peerEnd)-minute(row.end))>8))) row.issues.push('The printed time differs from other blocks aligned with this one.');
    if (row.start && row.end && !split && peers.some(other=>other.row.code===row.code&&other.row.section===row.section&&
      Math.abs(other.box.y-box.y)<=3&&Math.abs(other.box.y+other.box.height-box.y-box.height)<=3&&
      ((other.row.start===row.start&&other.row.end!==row.end)||(other.row.end===row.end&&other.row.start!==row.start)))) {
      row.issues.push('An aligned meeting for this section has a different printed time.');
    }
    if (usableAxis && !split) {
      const start=usableAxis(box.y),end=usableAxis(box.y+box.height);
      if (row.start && row.end && (Math.abs(start-minute(row.start))>20 || Math.abs(end-minute(row.end))>20)) row.issues.push('The printed time differs from the position of this block.');
      else if (!row.start && !writtenRange(row.evidence?.text||'') && start>=0 && end<1440 && end-start>=10 && end-start<=480) {
        row.start=clock(start);row.end=clock(end);row.timing='grid';
        row.issues=row.issues.filter(issue=>!issue.includes('time range'));
        row.issues.push('Time estimated from the grid. Check the block and time axis.');
      }
    }
    row.include=!!(row.code && row.day && row.start && row.end && row.issues.length===0);
  }

  // Border-only and monochrome grids may leave no colored region. Recover
  // explicit text within each identified column, splitting at each course code.
  const firstTick=wordLines(words.filter(word=>word.x+word.width<=columns[0].left+4 && word.y>columns[0].bottom &&
    word.y<columns[0].bottom+surface.height*.14)).flatMap(line=>{
    const time=axisTime(line.map(word=>word.text).join(' '));
    return time?.absolute ? [{...time,y:midY(line[0])}] : [];
  }).sort((a,b)=>a.y-b.y)[0];
  for (const column of columns) {
    let unassigned = words.filter(word=>center(word)>=column.left && center(word)<column.right && word.y>column.bottom+4 &&
      !blocks.some(({column:owner,box})=>owner.day===column.day && midY(word)>=box.y && midY(word)<=box.y+box.height));
    if (!blocks.some(block=>block.column.day===column.day) && unassigned.some(word=>/\d/.test(word.text))) {
      const box={x:Math.max(0,Math.floor(column.left)),y:Math.ceil(column.bottom+2),width:Math.floor(column.right-column.left),height:surface.height-Math.ceil(column.bottom+2)};
      const scale=Math.min(4,300/box.width);
      const local=await ocr(prepare(surface,box,scale,true,12),6,scale,12);
      if (local.length) unassigned=local.map(word=>({...word,x:word.x+box.x,y:word.y+box.y}));
    }
    const lines: Word[][] = [];
    for (const word of unassigned.sort((a,b)=>midY(a)-midY(b))) {
      const last=lines.at(-1);
      if (last && Math.abs(midY(word)-midY(last[0]))<=Math.max(3,word.height*.55)) last.push(word);
      else lines.push([word]);
    }
    const text=lines.map(line=>line.sort((a,b)=>a.x-b.x).map(word=>word.text).join(' ')).join('\n');
    for (const row of listingMeetings(text,`${id}:day${column.day}`,page,column.day)) {
      const indices=row.evidence?.locator?.match(/(\d+)–(\d+)$/);
      if (indices && lines[+indices[1]-1] && lines[+indices[2]-1]) {
        const group=lines.slice(+indices[1]-1,+indices[2]).flat();
        const y=Math.max(0,Math.min(...group.map(word=>word.y))-2);
        const box={x:column.left,y,width:column.right-column.left,height:Math.max(...group.map(word=>word.y+word.height))-y+2};
        row.evidence=boxEvidence(surface,box,row.evidence!.text,page);
      }
      if (firstTick && row.start && minute(row.start)<firstTick.value-30) row.issues.push('The printed start is earlier than the first visible time-axis label.');
      row.include=!!row.start && row.issues.length===0;
      candidates.push({box:bounds,row,alternate:row,split:false});
    }
  }
  const unassigned = words.filter(word=>word.y>columns[0].bottom+12 && !columns.some(column=>center(word)>=column.left && center(word)<column.right));
  const outside=textLines(unassigned);
  if (courseCodeIn(outside) && writtenRange(outside)) warnings.push('Some course text is outside the readable day columns. Check the original for missing meetings.');
  if (!candidates.some(({row})=>row.include)) warnings.push('There is not enough readable information for a reliable import. Try a closer screenshot with day headings and printed times.');
  return {meetings:candidates.map(({row})=>row),warnings,displayedWeek};
}
