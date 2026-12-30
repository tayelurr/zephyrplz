import {cpSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

mkdirSync('dist', {recursive:true});
cpSync('assets','dist/assets',{recursive:true});
let page = readFileSync('index.html','utf8');
for (const file of ['style.css','script.js','assets/logo.png']) {
  const bytes = readFileSync(file);
  const version = createHash('sha256').update(bytes).digest('hex').slice(0,12);
  const pattern = new RegExp('"' + file.replace('.', '\\.') + '(?:[?]v=[a-f0-9]+)?"');
  if (!pattern.test(page)) throw Error('Missing reference to '+file);
  page = page.replace(pattern, '"'+file+'?v='+version+'"');
  writeFileSync('dist/'+file,bytes);
}
writeFileSync('dist/index.html',page);
