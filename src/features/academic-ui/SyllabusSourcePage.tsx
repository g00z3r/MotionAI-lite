import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import type { SourceEvidence } from '../../../shared/types';

type RenderedPage = { number: number; canvas: HTMLCanvasElement; viewport: ReturnType<PDFPageProxy['getViewport']> };

export function createSyllabusPageCache(document: Pick<PDFDocumentProxy,'getPage'>, createCanvas=()=>window.document.createElement('canvas')) {
 const pages = new Map<number, Promise<RenderedPage>>();
 const active = new Map<number, RenderTask>();
 let closed = false;
 return {
  read(number: number) {
   let result = pages.get(number);
   if (!result) result = document.getPage(number).then(async page => {
    if (closed || pages.get(number)!==result) throw new Error('Page no longer requested.');
    const natural = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(1.75, 1300 / Math.max(natural.width, natural.height)) });
    const canvas = createCanvas();
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const task = page.render({ canvas, viewport });
    active.set(number, task);
    try { await task.promise; return { number, canvas, viewport }; }
    finally { if (active.get(number) === task) active.delete(number); }
   }).catch(error => {
    if (pages.get(number) === result) pages.delete(number);
    throw error;
   });
   pages.delete(number);
   pages.set(number, result);
   if (pages.size > 4) {
    const oldest = pages.keys().next().value!;
    pages.delete(oldest);
    active.get(oldest)?.cancel();
   }
   return result;
  },
  close() { closed = true; active.forEach(task => task.cancel()); pages.clear(); }
 };
}

export function SyllabusSourcePage({file,page,onPage,evidence}:{file:File;page:number;onPage:(page:number)=>void;evidence?:SourceEvidence}){
 const canvas = useRef<HTMLCanvasElement>(null);
 const scroll = useRef<HTMLDivElement>(null);
 const [source, setSource] = useState<{file:File; document:PDFDocumentProxy; cache:ReturnType<typeof createSyllabusPageCache>}>();
 const [shown, setShown] = useState<{file:File; rendered:RenderedPage}>();
 const [failed, setFailed] = useState<{file:File; page?:number}>();
 const document = source?.file === file ? source.document : undefined;
 const cache = source?.file === file ? source.cache : undefined;
 const rendered = shown?.file === file ? shown.rendered : undefined;
 const failedHere = failed?.file === file && (failed.page === undefined || failed.page === page);
 const drawing = !failedHere && rendered?.number !== page;

 useEffect(()=>{
  let alive = true, cancel = ()=>{};
  void (async()=>{
   try {
    const [pdf, worker, bytes] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'), file.arrayBuffer()]);
    if (!alive) return;
    pdf.GlobalWorkerOptions.workerSrc = worker.default;
    const loading = pdf.getDocument({ data: bytes, isEvalSupported: false });
    let cache: ReturnType<typeof createSyllabusPageCache> | undefined;
    cancel = ()=>{cache?.close(); void loading.destroy().catch(()=>undefined);};
    const document = await loading.promise;
    if (alive) { cache = createSyllabusPageCache(document); setSource({file, document, cache}); }
   } catch { if (alive) setFailed({file}); }
  })();
  return ()=>{alive = false; cancel();};
 },[file]);

 useEffect(()=>{
  if (!cache || !document) return;
  let alive = true, timer: number | undefined;
  void cache.read(page).then(rendered=>{
   if (!alive) return;
   setShown({file, rendered});
   setFailed(undefined);
   timer = window.setTimeout(()=>{
    const neighbor = page < document.numPages ? page + 1 : page - 1;
    if (neighbor >= 1) void cache.read(neighbor).catch(()=>undefined);
   },180);
  }).catch(()=>{if (alive) setFailed({file,page});});
  return ()=>{alive = false; window.clearTimeout(timer);};
 },[cache, document, file, page]);

 useLayoutEffect(()=>{
  const target = canvas.current;
  if (!target || !rendered) return;
  target.width = rendered.canvas.width;
  target.height = rendered.canvas.height;
  target.getContext('2d')?.drawImage(rendered.canvas,0,0);
  if (scroll.current) scroll.current.scrollTop = 0;
 },[rendered]);

 let mark;
 if (rendered && rendered.number === evidence?.page && evidence.box) {
  const {x,y,width,height} = evidence.box;
  const {viewport} = rendered;
  const [x1,y1,x2,y2] = viewport.convertToViewportRectangle([x,y,x+width,y+height]);
  mark = {left:`${100*Math.min(x1,x2)/viewport.width}%`,top:`${100*Math.min(y1,y2)/viewport.height}%`,
   width:`${100*Math.abs(x2-x1)/viewport.width}%`,height:`${100*Math.abs(y2-y1)/viewport.height}%`};
 }
 return <>
  <div className="syllabus-actions" aria-label="Source page navigation">
   <button type="button" className="secondary" aria-label="Previous source page" disabled={page<=1} onClick={()=>onPage(page-1)}>Previous</button>
   <span>Page {page}{document?` of ${document.numPages}`:''}</span>
   <button type="button" className="secondary" aria-label="Next source page" disabled={!document||page>=document.numPages} onClick={()=>onPage(page+1)}>Next</button>
  </div>
  <div className="syllabus-page-scroll" ref={scroll} aria-busy={drawing}>
   <div className="syllabus-page">
    <canvas ref={canvas} hidden={!rendered} aria-label={`Original syllabus page ${rendered?.number ?? page}`}/>
    {mark&&<span className="syllabus-page-mark" aria-hidden="true" style={mark}/>}
   </div>
   {(drawing||failedHere)&&<span className="syllabus-page-status" role="status">
    {failedHere?'Page unavailable. Open the original PDF to see it.':'Loading page…'}
   </span>}
  </div>
 </>;
}
