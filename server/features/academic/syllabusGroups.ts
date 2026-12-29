import type { DraftAssessment, FlexibleAssessment } from '../../../shared/types';
import { academicTitleKey } from '../../../shared/syllabusReview';
import { rowEvidence, type PdfRow } from './pdfLayout';
import type { syllabusDates } from './syllabusDates';

const words = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
const quantity = '(\\d{1,2}|' + words.slice(1).join('|') + ')';
const number = (value: string) => Number(value) || words.indexOf(value.toLowerCase());
const family = (title: string) => title.toLowerCase().replace(/\bquizzes\b/g,'quiz').replace(/(?:ies|s)\b/g, end=>end==='ies'?'y':'').replace(/[^a-z0-9 ]/g,'').trim();
const label = /\b(quizzes|assignments|exercises|reading responses|reflections|discussion posts)\b/i;

export function flexibleAssessments(rows: PdfRow[], assessments: DraftAssessment[], parseDates:(text:string)=>ReturnType<typeof syllabusDates>) {
  for (const [index,row] of rows.entries()) {
    const related = rows.slice(index,index+7).filter(r=>r.column===row.column&&r.heading===row.heading&&(r.page===row.page&&row.box.y-r.box.y<100||r.page===row.page+1)&&r.text.length>4);
    const text = related.map(r=>r.text).join(' ').replace(/\s+/g,' ');
    const named = row.text.match(label)?.[1];
    if (!named || /\b(?:penalt|examples?|missed quiz|academic integrity)\b/i.test(row.text)) continue;
    const titleKey = family(named);
    const countMatch = text.match(new RegExp('(?:\\b(?:complete|submit|attempt|take|count|of)\\s+)?\\b'+quantity+'\\s+(?:online\\s+|short\\s+)?'+named+'\\b','i'));
    const explicitProduct=text.match(new RegExp(quantity+'\\s+(?:online\\s+|short\\s+)?'+named+'\\s*[x×]\\s*(\\d+(?:\\.\\d+)?)\\s*%','i'));
    const eachMatch = text.match(/\b(?:worth\s+)?(\d+(?:\.\d+)?)\s*(?:%|percent)\s*(?:each|apiece)\b|\beach\b.{0,25}?(\d+(?:\.\d+)?)\s*(?:%|percent)/i);
    const weekly = /\b(?:offered|available|opportunit(?:y|ies)|opens?|released|can (?:take|attempt))\b.{0,60}\b(?:weekly|each week|every week)\b|\b(?:weekly|each week|every week)\b.{0,60}\b(?:available|offered|opportunit(?:y|ies)|can (?:take|attempt))\b/i.test(text);
    if (!countMatch || !eachMatch && !explicitProduct && !weekly) continue;
    const count = number(countMatch[1]);
    const itemWeight = explicitProduct?Number(explicitProduct[2]):eachMatch?Number(eachMatch[1]||eachMatch[2]):undefined;
    if (count<1 || itemWeight!==undefined && itemWeight>100) continue;
    const totalMatch = text.match(/\b(?:total(?:ling|ing)?(?: of)?|combined(?: weight)?(?: of)?)\s*:?\s*(\d+(?:\.\d+)?)\s*%|(\d+(?:\.\d+)?)\s*%\s*(?:in total|total)\b/i);
    const labelledTotal = row.text.match(new RegExp('^\\s*(?:\\d+[.)]\\s*)?'+named+'\\s*[:–—]\\s*(\\d+(?:\\.\\d+)?)\\s*%','i'));
    const total = totalMatch ? Number(totalMatch[1]||totalMatch[2]) : labelledTotal ? Number(labelledTotal[1]) : null;
    const interim = text.match(new RegExp('\\b(?:at least|minimum of)\\s+'+quantity+'\\b(?:[^.!?]{0,90}?)\\bbefore\\s+([^.!?;]+)','i'));
    const interimClause=interim||text.match(new RegExp('\\b'+quantity+'\\s+(?:of (?:the |these )?)?'+named+'\\s+(?:must|need to|are required to)\\s+be\\s+(?:completed|submitted|attempted)\\s+before\\s+([^.!?;]+)','i'));
    const before = interimClause && parseDates(interimClause[2]).dates;
    const milestone = interimClause && before?.length===1 && number(interimClause[1])<=count ? {count:number(interimClause[1]),before:before[0]} : undefined;
    const window = weekly && text.match(/\b(?:available|offered|open)\b[^.!?;]{0,45}?\bfrom\s+([^.!?;]+?)\s+(?:through|to|until)\s+([^.!?;]+)/i);
    const opens = window ? parseDates(window[1]).dates : [];
    const closes = window ? parseDates(window[2]).dates : [];
    const flex: FlexibleAssessment = { count, itemWeight, cadence:weekly?'weekly':undefined, milestone,
      opens:opens.length===1?opens[0]:undefined, closes:closes.length===1?closes[0]:undefined,
      notes:weekly?undefined:'Review how often opportunities are offered.' };
    let group = assessments.find(a=>family(a.title)===titleKey||a.aggregate&&family(a.title).endsWith(' '+titleKey));
    if (group?.flexible && (!milestone || group.flexible.milestone)) continue;
    if (!group) {
      group = { title:named[0].toUpperCase()+named.slice(1),dueDate:null,weightPercent:null,aggregate:true };
      assessments.push(group);
    }
    if (group.flexible&&group.flexible.itemWeight!==undefined&&flex.itemWeight===undefined)flex.itemWeight=group.flexible.itemWeight;
    if (group.weightPercent===itemWeight && total!==null && total!==itemWeight) group.weightPercent=null;
    if (total!==null && total<=100 && group.weightPercent!==null && group.weightPercent!==total) {
      group.weightOptions=[group.weightPercent,total];
      group.weightPercent=null;
      group.quality={status:'conflicting',reasons:['The syllabus gives different combined weights. Check the stated total.']};
    } else if (total!==null && total<=100) {
      group.weightPercent=total;
      if(group.weightOptions?.every(weight=>weight===total||weight===itemWeight))group.weightOptions=undefined;
    }
    else if (group.weightPercent===itemWeight && count>1) group.weightPercent=null;
    group.aggregate=true;
    group.flexible=flex;
    group.evidence=[...(group.evidence||[]),...related.map(rowEvidence)].slice(0,30);
    group.optional=/\boptional\s+(?:quiz|assignment|exercise)|\bextra credit\b/i.test(text);
  }
}

export function relateAssessmentGroups(assessments: DraftAssessment[]) {
  const listed = assessments.filter(a=>!a.aggregate&&a.dueDate);
  for (const group of assessments) {
    const name = family(group.title);
    const related = listed.filter(child=>{
      const title = family(child.title);
      return !child.parentTitle && (title.startsWith(name+' ')||title.endsWith(' '+name)) &&
        (/\b(?:\d+|part|phase|component|first|second|draft|final)\b/i.test(child.title)||/\b(?:part|phase|component|combined|cumulative)\b/i.test(group.evidence?.[0]?.text||''));
    });
    const explicit = assessments.filter(child=>child.parentTitle&&academicTitleKey(child.parentTitle)===academicTitleKey(group.title));
    const combined = !group.dueDate && related.length>=2 && group.weightPercent!==null && related.every(child=>child.weightPercent!==null) &&
      Math.abs(related.reduce((sum,child)=>sum+(child.weightPercent??0),0)-group.weightPercent)<.01;
    if (combined || (group.aggregate || !group.dueDate && /\b(?:cumulative|combined|total|phases|parts)\b/i.test(group.evidence?.[0]?.text||'')) && related.length>=2) {
      group.aggregate=true;
      for(const child of related) child.parentTitle=group.title;
    }
    if (explicit.length) group.aggregate=true;
    if (group.aggregate) {
      group.dueDate=null;
      group.start=undefined;
      group.end=undefined;
      group.dateOptions=undefined;
      group.deadlineStatus='unknown';
      if (!group.weightOptions?.length) group.quality={status:group.weightPercent===null?'missing':'confident',reasons:[]};
    }
  }
}
