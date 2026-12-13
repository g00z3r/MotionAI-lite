import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { SourceEvidence } from '../../../shared/types';

export function SyllabusSourcePage({file,page,onPage,evidence}:{file:File;page:number;onPage:(page:number)=>void;evidence?:SourceEvidence}){
 const canvas=useRef<HTMLCanvasElement>(null);
 const [document,setDocument]=useState<PDFDocumentProxy>(),[notice,setNotice]=useState(''),[drawing,setDrawing]=useState(true);
 const [mark,setMark]=useState<{left:string;top:string;width:string;height:string}>();
 useEffect(()=>{
  let alive=true,cancel=()=>{};
  setDocument(undefined);setNotice('');
  void (async()=>{
   try{
    const [pdf,worker,bytes]=await Promise.all([import('pdfjs-dist'),import('pdfjs-dist/build/pdf.worker.min.mjs?url'),file.arrayBuffer()]);
    if(!alive)return;
    pdf.GlobalWorkerOptions.workerSrc=worker.default;
    const loading=pdf.getDocument({data:bytes,isEvalSupported:false});
    cancel=()=>{void loading.destroy().catch(()=>undefined);};
    const document=await loading.promise;
    if(alive)setDocument(document);
   }catch{if(alive)setNotice('Page preview is unavailable. Open the original PDF or review the extracted text.');}
  })();
  return()=>{alive=false;cancel();};
 },[file]);
 useEffect(()=>{
  if(!document)return;
  let alive=true,cancel=()=>{};
  setDrawing(true);setMark(undefined);setNotice('');
  void (async()=>{
   try{
    const pdfPage=await document.getPage(page);
    if(!alive||!canvas.current)return;
    const natural=pdfPage.getViewport({scale:1});
    const viewport=pdfPage.getViewport({scale:Math.min(1.75,1300/Math.max(natural.width,natural.height))});
    const target=canvas.current;
    target.width=Math.ceil(viewport.width);target.height=Math.ceil(viewport.height);
    const rendering=pdfPage.render({canvas:target,viewport});
    cancel=()=>rendering.cancel();
    await rendering.promise;
    if(!alive)return;
    if(evidence?.page===page&&evidence.box){
     const {x,y,width,height}=evidence.box;
     const [x1,y1,x2,y2]=viewport.convertToViewportRectangle([x,y,x+width,y+height]);
     setMark({left:`${100*Math.min(x1,x2)/viewport.width}%`,top:`${100*Math.min(y1,y2)/viewport.height}%`,width:`${100*Math.abs(x2-x1)/viewport.width}%`,height:`${100*Math.abs(y2-y1)/viewport.height}%`});
    }
    setDrawing(false);
   }catch{if(alive){setNotice('This page could not be displayed. Open the original PDF to inspect it.');setDrawing(false);}}
  })();
  return()=>{alive=false;cancel();};
 },[document,page,evidence]);
 return <>
  <div className="syllabus-actions" aria-label="Source page navigation">
   <button type="button" className="secondary" aria-label="Previous source page" disabled={page<=1} onClick={()=>onPage(page-1)}>Previous</button>
   <span>Page {page}{document?` of ${document.numPages}`:''}</span>
   <button type="button" className="secondary" aria-label="Next source page" disabled={!document||page>=document.numPages} onClick={()=>onPage(page+1)}>Next</button>
  </div>
  {notice?<p role="status">{notice}</p>:<div className="syllabus-page-scroll">
   <div className="syllabus-page" aria-busy={drawing}>
    <canvas ref={canvas} key={page} aria-label={`Original syllabus page ${page}`} />
    {mark&&<span className="syllabus-page-mark" aria-hidden="true" style={mark}/>}
   </div>
  </div>}
 </>;
}
