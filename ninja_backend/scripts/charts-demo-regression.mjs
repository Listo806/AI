// Run from repository root with Node 22 and TypeScript available on PATH.
import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {resolve} from 'node:path';
const build=resolve('build');
const modules=['calendar','challenge','decimal','equity-coverage','execution','instrument-approval','pass-evidence','pass-transition','rules'];
function run(cmd,args){const r=spawnSync(cmd,args,{stdio:'inherit',shell:process.platform==='win32'&&cmd==='tsc'});if(r.error)throw r.error;return r.status===0;}
const tests=readdirSync('tests').sort();
if(!run('tsc',['--target','es2022','--module','commonjs','--outDir',build,...modules.map(m=>`src/charts/charts-demo-${m}.ts`)]))process.exit(1);
let failures=0;
for(const f of tests.filter(f=>f.endsWith('.cjs'))){let m='challenge';if(/^(charts-demo-calendar|instrument-cutoff)/.test(f))m='calendar';else if(f.startsWith('charts-demo-challenge-boundary'))m='rules';else if(f.startsWith('charts-demo-conversion'))m='execution';else for(const name of ['equity-coverage','instrument-approval','pass-evidence','pass-transition'])if(f.startsWith(name))m=name;if(!run(process.execPath,[`tests/${f}`,resolve(build,`charts-demo-${m}.js`)]))failures++;}
if(!run(process.execPath,['--test',...tests.filter(f=>f.endsWith('.mjs')).map(f=>`tests/${f}`)]))failures++;
process.exitCode=failures?1:0;
