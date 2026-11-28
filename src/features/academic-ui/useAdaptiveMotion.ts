import {useEffect,useLayoutEffect,useRef,type RefObject} from 'react';

type Snapshot={rect:DOMRect;node:HTMLElement;version:string};
// Measure committed DOM only. An unchanged polling result has the same signature.
export function useAdaptiveMotion(root:RefObject<HTMLElement|null>,signature:string,view=''){
 const previous=useRef(new Map<string,Snapshot>());const last=useRef({signature:'',view});
 useEffect(()=>{
  const measure=()=>root.current?.querySelectorAll<HTMLElement>('[data-motion-id]').forEach(node=>{const saved=previous.current.get(node.dataset.motionId!);if(saved)saved.rect=node.getBoundingClientRect();});
  window.addEventListener('scroll',measure,true);window.addEventListener('resize',measure);
  return()=>{window.removeEventListener('scroll',measure,true);window.removeEventListener('resize',measure);};
 },[]);
 useLayoutEffect(()=>{
  const container=root.current;if(!container)return;
  const next=new Map<string,Snapshot>();
  container.querySelectorAll<HTMLElement>('[data-motion-id]').forEach(node=>next.set(node.dataset.motionId!,{rect:node.getBoundingClientRect(),node:node.cloneNode(true) as HTMLElement,version:node.dataset.motionVersion||''}));
  const old=previous.current;const changed=last.current.signature&&last.current.signature!==signature;
  const sameView=last.current.view===view;
  if(changed&&sameView&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
   container.querySelectorAll<HTMLElement>('[data-motion-id]').forEach(node=>{
    const id=node.dataset.motionId!,before=old.get(id),after=next.get(id)!;
    if(before&&before.version===after.version)return;
    node.dataset.motionState=before?'changed':'added';
    const dx=before?before.rect.left-after.rect.left:0,dy=before?before.rect.top-after.rect.top:10;
    const sx=before&&after.rect.width?before.rect.width/after.rect.width:1,sy=before&&after.rect.height?before.rect.height/after.rect.height:1;
    const animation=node.animate([{transform:`translate(${dx}px,${dy}px) scale(${sx},${sy})`,opacity:before?1:0,boxShadow:'0 0 0 4px #a68ae855'},{transform:'none',opacity:1,boxShadow:'0 0 0 0 #a68ae800'}],{duration:500,easing:'cubic-bezier(.2,.8,.2,1)'});
    node.style.transformOrigin='top left';animation.onfinish=()=>{delete node.dataset.motionState;};
   });
   old.forEach((before,id)=>{
    if(next.has(id)||before.rect.bottom<0||before.rect.top>innerHeight)return;
    const ghost=before.node;ghost.removeAttribute('id');ghost.setAttribute('aria-hidden','true');ghost.classList.add('calendar-exit');
    Object.assign(ghost.style,{position:'fixed',left:`${before.rect.left}px`,top:`${before.rect.top}px`,width:`${before.rect.width}px`,height:`${before.rect.height}px`,margin:'0',zIndex:'20',pointerEvents:'none'});
    document.body.append(ghost);const animation=ghost.animate([{opacity:.8,transform:'scale(1)'},{opacity:0,transform:'scale(.9)'}],{duration:500,easing:'ease-out'});animation.onfinish=()=>ghost.remove();animation.oncancel=()=>ghost.remove();
   });
  }
  previous.current=next;last.current={signature,view};
 },[signature,view]);
}
