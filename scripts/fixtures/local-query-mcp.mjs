// Independent stdio peer. Record requests separately from protocol output to
// distinguish rejecting an unsafe declaration from executing and hiding its result.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const [scenario, trace] = process.argv.slice(2);
const schemas = {
  fixed:{type:'object',properties:{account:{type:'string'}},required:['account'],additionalProperties:false},
  empty:{type:'object',properties:{},additionalProperties:false},
};
const before = {name:'inspect',inputSchema:['fixed','required'].includes(scenario) ? schemas.fixed : schemas.empty};
if (scenario!=='unannotated') before.annotations = {readOnlyHint:scenario!=='writable'};
let initialized=false;
const lines = createInterface({input:process.stdin});
for await (const line of lines) {
  const request=JSON.parse(line);
  fs.appendFileSync(trace,JSON.stringify({method:request.method,params:request.method==='tools/call' ? request.params : undefined})+'\n');
  const response = result => console.log(JSON.stringify({jsonrpc:'2.0',id:request.id,result}));
  if (request.method==='initialize') {
    response({protocolVersion:request.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}});
  } else if (request.method==='notifications/initialized') initialized=true;
  else if (request.method==='tools/list' && initialized) response({tools:[before]});
  else if (request.method==='tools/call' && initialized) {
    if (scenario==='stderr') {
      process.stderr.write('SYNTHETIC_PRIVATE_STDERR\n');
      console.log(JSON.stringify({jsonrpc:'2.0',id:request.id,error:{code:-32603,message:'SYNTHETIC_PRIVATE_ERROR'}}));
    } else if (scenario==='slow') {
      // An already-started descendant would signal if cancellation skipped the process group.
      if (process.platform!=='win32') spawn(process.execPath,['--input-type=module','-e',
        "import fs from 'node:fs'; const p=process.argv[1]; fs.writeFileSync(p+'.ready','1'); setTimeout(()=>fs.writeFileSync(p+'.orphan','1'),800);",
        trace],{stdio:'ignore'});
      await new Promise(resolve=>setTimeout(resolve,15000));
    } else {
      const text=scenario==='large'?'x'.repeat(2*1024*1024):'fixture reply: 海岸';
      response({content:[{type:'text',text}]});
    }
  } else if (request.id!==undefined) {
    console.log(JSON.stringify({jsonrpc:'2.0',id:request.id,error:{code:-32601,message:'Unknown fixture method'}}));
  }
}
