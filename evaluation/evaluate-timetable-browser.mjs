import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename,join } from 'node:path';
import { pathToFileURL } from 'node:url';

const screenshot=process.argv[2];
if (!screenshot) throw new Error('Pass the primary PNG screenshot path.');
const {chromium}=await import(process.env.MOTION_EVAL_PLAYWRIGHT ? pathToFileURL(process.env.MOTION_EVAL_PLAYWRIGHT).href : 'playwright');
const temp=await mkdtemp(join(tmpdir(),'motion-timetable-browser-'));
const port=process.env.MOTION_EVAL_PORT||'4412';
const root=`http://127.0.0.1:${port}`;
const server=spawn(process.execPath,['--import','tsx','server/index.ts'],{windowsHide:true,env:{...process.env,NODE_ENV:'production',
  PORT:port,DB_PATH:join(temp,'db.json'),UPLOAD_DIR:join(temp,'uploads'),MOTION_EMPTY_WORKSPACE:'1'}});
let serverError='';
server.stderr.on('data',chunk=>{serverError+=chunk;});
let browser;
try {
  for (let i=0;i<80;i++) {
    if (server.exitCode!==null) throw new Error(serverError);
    if (await fetch(`${root}/api/health`).then(response=>response.ok).catch(()=>false)) break;
    await new Promise(resolve=>setTimeout(resolve,125));
  }
  browser=await chromium.launch({executablePath:process.env.MOTION_EVAL_BROWSER,headless:true});
  const context=await browser.newContext({viewport:{width:390,height:844},permissions:['clipboard-read','clipboard-write']});
  const page=await context.newPage();
  page.setDefaultTimeout(18000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const button=name=>page.getByRole('button',{name,exact:true});
  const call=async(name,data={})=>{
    const response=await context.request.post(`${root}/api/services/${name}`,{data});
    assert.ok(response.ok(),await response.text());
    return (await response.json()).data;
  };
  await call('updateSemester',{label:'Fall 2026',start:'2026-09-01',end:'2026-12-18'});
  await page.goto(root);
  await button('Import a timetable').click();
  const png=await readFile(screenshot), base64=png.toString('base64');
  const fileInput=page.getByLabel('Choose timetable files',{exact:true});
  const preview=async()=>{
    const extraction=page.waitForResponse(response=>response.url().endsWith('/extractTimetable')&&response.ok());
    await button('Preview timetable').click();
    const result=(await (await extraction).json()).data;
    await page.getByRole('heading',{name:'Review your timetable'}).waitFor();
    assert.equal(await page.locator('.timetable-block').count(),15);
    return result;
  };
  await fileInput.setInputFiles(screenshot);
  assert.equal(await page.locator('.timetable-files img').count(),1);
  const byFile=await preview();
  await button('Change files').click();
  await button(`Remove ${basename(screenshot)}`).click();
  await page.evaluate(async data=>{
    const png=Uint8Array.from(atob(data),letter=>letter.charCodeAt(0));
    await navigator.clipboard.write([new ClipboardItem({'image/png':new Blob([png],{type:'image/png'})})]);
    document.querySelector('#timetable-upload').parentElement.tabIndex=-1;
    document.querySelector('#timetable-upload').parentElement.focus();
  },base64);
  await page.keyboard.press('Control+v');
  await page.locator('.timetable-files img').waitFor();
  const byPaste=await preview();
  const fields=({code,day,start,end,kind,section,location,issues,include})=>({code,day,start,end,kind,section,location,issues,include});
  assert.deepEqual(byPaste.meetings.map(fields),byFile.meetings.map(fields));
  assert.equal(byPaste.displayedWeek,'Nov 30 – Dec 6');
  assert.equal(byPaste.meetings.filter(row=>row.include).length,15);
  assert.equal(new Set(byPaste.meetings.map(row=>row.code)).size,6);
  assert.equal(byPaste.meetings.filter(row=>row.kind==='tutorial').length,3);
  await page.getByLabel(/Use the shown meeting pattern/).check();
  await button('Save 15 changes').click();
  await button('Skip for now').click();
  await page.getByRole('heading',{name:'Calendar',exact:true}).waitFor();
  let state=await call('getStudentContext');
  assert.equal(state.courses.length,6);
  assert.equal(state.academicActivities.length,15);
  assert.equal(state.sessions.length,0);
  assert.ok(state.academicActivities.every(row=>row.schedule.startDate<'2026-11-30'&&row.schedule.endDate==='2026-12-18'));

  await page.getByRole('button',{name:'Courses',exact:true}).click();
  await button('Import timetable').click();
  await page.evaluate(async data=>{
    const input=document.createElement('input');input.id='unrelated-paste';document.body.append(input);input.focus();
    await navigator.clipboard.writeText('Ordinary text');
    const png=Uint8Array.from(atob(data),letter=>letter.charCodeAt(0));
    const transfer=new DataTransfer();transfer.items.add(new File([png],'drag.png',{type:'image/png'}));
    document.querySelector('.timetable-drop').dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}));
  },base64);
  await page.keyboard.press('Control+v');
  assert.equal(await page.locator('#unrelated-paste').inputValue(),'Ordinary text');
  await page.locator('#unrelated-paste').evaluate(input=>input.remove());
  assert.equal(await page.locator('.timetable-files img').count(),1);
  const chooserPromise=page.waitForEvent('filechooser');
  await button('Replace drag.png').click();
  await (await chooserPromise).setFiles(screenshot);
  assert.equal(await page.locator('.timetable-files img').count(),1);
  await fileInput.setInputFiles({name:'same.png',mimeType:'image/png',buffer:png});
  assert.equal(await page.locator('.timetable-files img').count(),2);
  await preview();
  await page.getByLabel(/Use the shown meeting pattern/).check();
  await button('Confirm timetable').click();
  await page.getByRole('heading',{name:'Calendar',exact:true}).waitFor();
  state=await call('getStudentContext');
  assert.equal(state.courses.length,6);
  assert.equal(state.academicActivities.length,15);
  assert.deepEqual(errors,[]);
  console.log('Edge verified onboarding and later import at 390 px, actual keyboard image paste, semantic upload equivalence, multiple files, drop, replace, remove, ordinary text paste, and duplicate-safe save.');
} finally {
  await browser?.close();
  server.kill();
  await rm(temp,{recursive:true,force:true});
}
