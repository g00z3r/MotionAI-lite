import {pipeline} from '@huggingface/transformers';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
const cache=resolve(process.env.NLP_MODEL_CACHE || 'data/evaluation-models');
await pipeline('feature-extraction','Xenova/all-MiniLM-L6-v2',{dtype:'q8',cache_dir:cache});
for(const row of JSON.parse(await readFile('evaluation/model-assets.json','utf8'))) {
 const bytes=await readFile(resolve(cache,...row.file.split('\\')));
 if(createHash('sha256').update(bytes).digest('hex').toUpperCase()!==row.sha256) throw new Error(`Model asset changed: ${row.file}. Review before use.`);
}
console.log('Local MiniLM q8 ready; hashes match the evaluated assets.');
