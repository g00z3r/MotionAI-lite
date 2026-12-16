import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { extractTimetable } from '../server/features/academic/timetableExtraction';
import type { TimetableMeeting } from '../shared/timetable';

const source=process.argv[2];
if (!source) throw new Error('Pass the original timetable screenshot path as the first argument.');
const original=await readFile(source);
const image=await loadImage(original);
const privateAnnotations=process.env.MOTION_TIMETABLE_ANNOTATIONS || 'data/timetable-eval/mcmaster-expected.json';
const mcmaster: (string|number)[][] = JSON.parse(await readFile(privateAnnotations,'utf8'));
assert.equal(mcmaster.length,15,'The private annotation file must contain all 15 reference meetings.');
assert.ok(mcmaster.every(row=>row.length===7 && typeof row[0]==='number' && row.slice(1).every(value=>typeof value==='string')));
const grandValley = [
  [1,'PED 122','01','class','08:00','08:50','FH 9'],[3,'PED 122','01','class','08:00','08:50','FH 9'],
  [2,'BUS 201','10','class','08:30','09:45','DEV 138E'],[4,'BUS 201','10','class','08:30','09:45','DEV 138E'],
  [1,'MUS 100','01','class','09:00','09:50','PAC 1200'],[3,'MUS 100','01','class','09:00','09:50','PAC 1200'],
  [5,'MUS 100','01','class','09:00','09:50','PAC 1200'],[2,'ACC 212','02','class','10:00','11:15','DEV 107D'],
  [4,'ACC 212','02','class','10:00','11:15','DEV 107D']
];
const sanDiego = [
  [2,'TDTR 10','','lecture','12:30','13:50','YORK 4050A'],[4,'TDTR 10','','lecture','12:30','13:50','YORK 4050A'],
  [2,'BIPN 100','','lecture','14:00','15:20','GH 242'],[4,'BIPN 100','','lecture','14:00','15:20','GH 242'],
  [2,'PSYC 168','','lecture','17:00','18:20','CENTR 101'],[4,'PSYC 168','','lecture','17:00','18:20','CENTR 101'],
  [3,'BICD 100','','tutorial','17:00','17:50','WLH 2113'],
  [2,'BICD 100','','lecture','18:30','19:50','YORK 2722'],[4,'BICD 100','','lecture','18:30','19:50','YORK 2722']
];
const missouriState = [
  ...[1,3].flatMap(day=>[
    [day,'HST 122','001','class','08:00','09:15','STRO 0401'],[day,'GEP 101','968','class','10:10','11:00','KMPT 0101'],
    [day,'ENG 110','011','class','12:30','13:45','SICL 0331'],[day,'MTH 101','001','class','15:00','16:15','STRO 0001']
  ]),
  ...[2,4].map(day=>[day,'MTH 101','001','class','15:30','16:20','STRO 0001'])
];

function variant(scale:number,format:'png'|'jpeg'|'webp',crop=0,dark=false,tilt=0) {
  const width=image.width-crop,height=image.height;
  const canvas=createCanvas(Math.round(width*scale),Math.round(height*scale));
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.imageSmoothingQuality='high';
  if (tilt) ctx.transform(1,tilt,-tilt,1,4,-4);
  ctx.drawImage(image,crop,0,width,height,0,0,canvas.width,canvas.height);
  if (dark) {
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    for (let i=0;i<pixels.data.length;i+=4) for(let c=0;c<3;c++) pixels.data[i+c]=255-pixels.data[i+c];
    ctx.putImageData(pixels,0,0);
  }
  return format==='png' ? canvas.toBuffer('image/png') : format==='webp' ? canvas.toBuffer('image/webp',66) : canvas.toBuffer('image/jpeg',54);
}
const datasets=[
  {name:'original.png', bytes:original, expected:mcmaster},
  {name:'enlarged.png', bytes:variant(1.3,'png'),expected:mcmaster},
  {name:'compressed.jpg', bytes:variant(1,'jpeg'),expected:mcmaster},
  {name:'cropped.png', bytes:variant(1,'png',46),expected:mcmaster},
  {name:'smaller.webp', bytes:variant(.78,'webp'),expected:mcmaster},
  {name:'low-resolution.png', bytes:variant(.56,'png'),expected:mcmaster},
  {name:'dark.png', bytes:variant(1,'png',0,true),expected:mcmaster},
  {name:'mild-skew.jpg', bytes:variant(1,'jpeg',0,false,.016),expected:mcmaster}
];
for (const [index,path] of process.argv.slice(3).entries()) {
  const expected=[grandValley,sanDiego,missouriState][index];
  if (expected) datasets.push({name:path.split(/[\\/]/).at(-1)!,bytes:await readFile(resolve(path)),expected});
}

const comparable=(row:TimetableMeeting)=>([row.day,row.code,row.section||'',row.kind,row.start||'',row.end||'',row.location||'']);
const recordKey=(row:(string|number|undefined)[])=>JSON.stringify(row.map((item,i)=>i===6?String(item).toUpperCase():item));
for (const set of datasets) {
  const rss=process.memoryUsage().rss,started=performance.now();
  const result=await extractTimetable({filename:set.name,base64:set.bytes.toString('base64')},'America/Toronto');
  const expected = set.expected.map(recordKey);
  const records=result.meetings.map(comparable);
  const matches = new Set(records.map(recordKey).filter(key=>expected.includes(key)));
  const coreMatches=new Set(records.map(row=>JSON.stringify(row.slice(0,6))).filter(key=>set.expected.some(row=>JSON.stringify(row.slice(0,6))===key)));
  const byTime=new Set(records.map(row=>JSON.stringify([row[0],row[4],row[5]])).filter(key=>set.expected.some(row=>JSON.stringify([row[0],row[4],row[5]])===key)));
  const preselected=result.meetings.filter(row=>row.include);
  const preselectedExact=preselected.filter(row=>matches.has(recordKey(comparable(row)))).length;
  const complete=set.expected.length===matches.size && preselectedExact===set.expected.length && result.meetings.length===set.expected.length;
  console.log(JSON.stringify({fixture:set.name,ms:Math.round(performance.now()-started),nodeRssDeltaMB:Math.round((process.memoryUsage().rss-rss)/1048576),
    expected:set.expected.length,candidates:records.length,matchedDaysAndTimes:byTime.size,matchedThroughSectionAndType:coreMatches.size,
    completeRecords:matches.size,distinctCourseCodes:new Set(records.map(row=>row[1]).filter(Boolean)).size,preselected:preselected.length,
    preselectedIncorrect:preselected.length-preselectedExact,correctRecordsFlagged:matches.size-preselectedExact,
    duplicateRows:records.length-new Set(records.map(row=>JSON.stringify(row))).size,complete,displayedWeek:result.displayedWeek,warnings:result.warnings,
    differences:result.meetings.filter(row=>!matches.has(recordKey(comparable(row)))||row.issues.length).map(row=>[...comparable(row),row.issues])}));
  if (set.name==='original.png') {
    assert.ok(complete,'The original screenshot must preselect exactly the 15 annotated meetings with complete records.');
    assert.equal(new Set(records.map(row=>row[1])).size,6);
    assert.equal(result.displayedWeek,'Nov 30 – Dec 6');
    assert.ok(result.meetings.every(row=>row.recurrence===undefined));
  }
}

// A separate layout with a calibrated axis makes the evidence precedence
// observable. The Wednesday block is deliberately drawn one hour too early.
const conflict=createCanvas(870,480);
const context=conflict.getContext('2d');
context.fillStyle='white';context.fillRect(0,0,870,480);
context.font='15px Arial';
for (let hour=8;hour<=13;hour++) {
  const y=57+(hour-8)*75;
  context.fillStyle='#d0d7e2';context.fillRect(82,y,780,1);
  context.fillStyle='#151821';context.fillText(`${hour<=12?hour:hour-12}:00 ${hour<12?'AM':'PM'}`,8,y+5);
}
for (const [index,day] of ['Monday','Tuesday','Wednesday','Thursday','Friday'].entries()) {
  const x=82+index*156;
  context.fillStyle='#d0d7e2';context.fillRect(x,20,1,460);
  context.fillStyle='#151821';context.textAlign='center';context.fillText(day,x+78,36);
  context.fillStyle='#b8d6ec';context.fillRect(x+1,132,153,56);
  context.fillStyle='#151821';context.font='13px Arial';
  context.fillText(`CHEM ${250+index} L01 Lab`,x+78,148);
  if (index<4) context.fillText(index===2?'10:00 AM - 10:45 AM':'9:00 AM - 9:45 AM',x+78,165);
  context.fillText('Room: Science 204',x+78,181);
  context.font='15px Arial';
}
const discrepancy=await extractTimetable({filename:'constructed-grid.png',base64:conflict.toBuffer('image/png').toString('base64')},'America/Toronto');
const offGrid=discrepancy.meetings.find(row=>row.code==='CHEM 252');
const gridOnly=discrepancy.meetings.find(row=>row.code==='CHEM 254');
assert.deepEqual([offGrid?.start,offGrid?.end,offGrid?.include],['10:00','10:45',false]);
assert.ok(offGrid?.issues.some(issue=>/differs/.test(issue)));
assert.deepEqual([gridOnly?.start,gridOnly?.end,gridOnly?.timing,gridOnly?.include],['09:00','09:45','grid',false]);
console.log('Constructed grid verified printed-time precedence, geometry discrepancy review, and review-only grid estimates.');
