import {readFile,writeFile,mkdir} from 'node:fs/promises';
const file = p => new URL(p,import.meta.url);
const [html,css,logic,ui] = await Promise.all(['../src/index.html','../src/style.css','../src/planner.js','../src/ui.js'].map(p=>readFile(file(p),'utf8')));
const js = logic.replace(/^export /gm,'')+'\n'+ui.replace(/^import [^\n]+\n/gm,'');
const full = html.replace('/* CSS */',()=>css).replace('/* JS */',()=>js.replaceAll('</script','<\\/script'));
await mkdir(file('../dist/'),{recursive:true});
await writeFile(file('../dist/NamespanAtlas.html'),full);
