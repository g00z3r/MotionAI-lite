import {readFile,writeFile} from 'node:fs/promises';
// Combine only the latest checks for affected sources, retaining each run's
// provenance. Unchanged sources keep their completed integration checks.
const files=['pass35-syllabus-integration-results.json','pass35-syllabus-refined-results.json','pass35-syllabus-final-refinements.json','pass35-syllabus-history-final.json','pass35-syllabus-baseline-results.json'];
const rows=new Map(),runs=[];
for(const file of files){
 const report=JSON.parse(await readFile(`evaluation/${file}`,'utf8'));
 runs.push({file,model:report.model,implementationHash:report.implementationHash,evaluatedAt:report.evaluatedAt});
 for(const row of report.rows)rows.set(`${row.id}/${row.variant||'unavailable'}`,{...row,run:file});
}
const summaries=['baseline','hybrid'].map(variant=>{
 const values=[...rows.values()].filter(r=>r.variant===variant&&!r.error),sum=field=>values.reduce((n,r)=>n+(r[field]||0),0);
 const fields=values.flatMap(r=>r.fields),recurrences=values.flatMap(r=>r.recurrences),tp=sum('truePositives'),extracted=sum('extracted'),expected=sum('expected');
 const times=values.map(r=>r.milliseconds).sort((a,b)=>a-b);
 const mid=Math.floor(times.length/2),median=times.length%2?times[mid]:(times[mid-1]+times[mid])/2;
 return {variant,sources:values.length,expected,extracted,truePositives:tp,falsePositives:extracted-tp,precision:tp/extracted,recall:tp/expected,datesCorrect:fields.filter(f=>f.dateCorrect).length,weightsCorrect:fields.filter(f=>f.weightCorrect).length,fieldDenominator:fields.length,knownDateWhenAnnotatedUnknown:fields.filter(f=>f.expectedDate===null&&f.date!=null).length,knownWeightWhenAnnotatedUnknown:fields.filter(f=>f.expectedWeight===null&&f.weight!=null).length,courseCodesCorrect:values.filter(r=>r.courseCodeCorrect).length,officeFound:sum('officeFound'),officeExpected:sum('officeExpected'),recurrencesCorrect:recurrences.filter(r=>r.found).length,recurrencesExpected:recurrences.length,flagged:sum('flagged'),missingFields:sum('missingFields'),medianMs:median,minMs:times[0],maxMs:times.at(-1)};
});
const report={note:'Incremental final verification: latest affected-source checks replace earlier rows; remaining sources retain completed integration checks. Source bytes are unchanged. Small authored source annotations, not blind generalization. Null counts as correct only when annotated unknown. Office counts do not measure person/time association. Flagged/missing counts are review-effort proxies. Failed/unavailable sources excluded from accuracy.',runs,summary:summaries,rows:[...rows.values()]};
await writeFile('evaluation/pass35-syllabus-final-results.json',JSON.stringify(report,null,2));console.log(JSON.stringify(summaries,null,2));
