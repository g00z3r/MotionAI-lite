import nlp from 'compromise';
import {fuzzy} from 'fast-fuzzy';

// Full labels outrank shared generic words. A short name can still identify a
// record; close ties and weak fuzzy matches remain candidates, never guesses.
export function recordMatches<T>(text:string,records:T[],labels:(record:T)=>string[]):T[]{
 const tokens=nlp(text).terms().out('array') as string[];
 const stop=new Set(['with','from','this','that','your','have','the','and','for']);
 const exact=(label:string)=>new RegExp('\\b'+label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\b','i').test(text);
 const ranked=records.map(record=>{
  const score=Math.max(0,...labels(record).map(label=>{
   if(exact(label))return 3;
   const words=label.split(/\s+/).filter(w=>w.length>=3&&!stop.has(w.toLowerCase()));
   const candidates=[label,...words];
   const best=Math.max(0,...tokens.filter(t=>t.length>=3&&!stop.has(t.toLowerCase())).flatMap(t=>candidates.map(w=>fuzzy(t,w,{useSellers:false}))));
   const coverage=words.length?words.filter(exact).length/words.length:0;
   return best>=.84?best+coverage*.2:0;
  }));return {record,score};
 }).filter(r=>r.score>=.84).sort((a,b)=>b.score-a.score);
 return ranked.filter(r=>r.score>=ranked[0].score-.04).map(r=>r.record);
}
