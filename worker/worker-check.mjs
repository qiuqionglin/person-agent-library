import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { discover, readConfig, runTool, tick } from './worker.mjs';

// Tiny WASIp1 command. _start asserts argc == 5, env count == 0, fd 3 is not a preopen,
// then echoes stdin via fd_read/fd_write. The four guest flags must not become runtime flags.
const echo=Buffer.from('AGFzbQEAAAABEgNgAn9/AX9gBH9/f38Bf2AAAAK/AQUWd2FzaV9zbmFwc2hvdF9wcmV2aWV3MQ5hcmdzX3NpemVzX2dldAAAFndhc2lfc25hcHNob3RfcHJldmlldzERZW52aXJvbl9zaXplc19nZXQAABZ3YXNpX3NuYXBzaG90X3ByZXZpZXcxDmZkX3ByZXN0YXRfZ2V0AAAWd2FzaV9zbmFwc2hvdF9wcmV2aWV3MQdmZF9yZWFkAAEWd2FzaV9zbmFwc2hvdF9wcmV2aWV3MQhmZF93cml0ZQABAwIBAgUDAQABBxMCBm1lbW9yeQIABl9zdGFydAAFCmIBYABBCEEMEAAaQQgoAgBBBUcEQAALQQhBDBABGkEIKAIABEAAC0EDQRAQAkUEQAALQQBBgAE2AgBBBEGACDYCAEEAQQBBAUEQEAMaQQRBECgCADYCAEEBQQBBAUEQEAQaCw==','base64');
const root = await fs.mkdtemp(path.join(tmpdir(),'relay-worker-check-'));
const runtime = process.argv[2];
assert(runtime && path.isAbsolute(runtime),'provide the absolute Wasmtime executable path');
const token='test-only-device-credential';
const input='A document from another device.\n非 ASCII。\n';
const flags=['--dir','/','--env','RELAY_TEST=visible'];
let pollCount=0, resultCount=0;
const receipts=[];
const server=createServer(async(req,res)=>{
  if (req.headers.authorization !== 'Bearer '+token) {res.writeHead(401).end('{}');return;}
  const chunks=[];for await(const chunk of req) chunks.push(chunk);
  const body=JSON.parse(Buffer.concat(chunks));
  res.setHeader('content-type','application/json');
  if(req.url==='/api/worker/poll'){
    pollCount++;
    if(pollCount===1){
      assert.deepEqual(body.tools,[{id:'echo',description:'isolated echo'}]);
      res.end(JSON.stringify({job:{task_id:'job-1',tool_id:'echo',args:flags,input}}));
    } else {
      assert.deepEqual(body.tools,[]);
      res.end('{"job":null}');
    }
  } else if(req.url==='/api/worker/result'){
    resultCount++;
    receipts.push(body);
    res.writeHead(resultCount===1?503:200).end('{}');
  } else {res.writeHead(404).end('{}');}
});
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const file=path.join(root,'config.json'), tools=path.join(root,'tools');
  await fs.mkdir(tools);
  await fs.writeFile(path.join(tools,'echo.wasm'),echo);
  await fs.writeFile(path.join(tools,'echo.json'),JSON.stringify({description:'isolated echo'}));
  await fs.writeFile(path.join(tools,'library.wasm'),echo.subarray(0,8));
  await fs.symlink(path.join(tools,'echo.wasm'),path.join(tools,'symlink.wasm'));
  await fs.writeFile(file,JSON.stringify({origin,token,wasmtime:runtime,tools_dir:tools}),{mode:0o600});
  await fs.chmod(file,0o644);
  await assert.rejects(readConfig(file),/0600/);
  await fs.chmod(file,0o600);
  const launcher = path.join(root,'linked-worker.mjs');
  await fs.symlink(fileURLToPath(new URL('./worker.mjs',import.meta.url)),launcher);
  const cli = JSON.parse(execFileSync(process.execPath,[launcher,'check',file],{encoding:'utf8'}));
  assert.deepEqual(cli.tools,['echo']);
  const conf=await readConfig(file), catalog=await discover(tools);
  assert.deepEqual([...catalog.keys()],['echo']);
  const local=await runTool(runtime,catalog.get('echo'),flags,input);
  assert.equal(Buffer.from(local.data_base64,'base64').toString(),input);
  assert.equal(local.sha256,createHash('sha256').update(input).digest('hex'));
  await assert.rejects(tick(conf),/503/);
  await fs.unlink(path.join(tools,'echo.wasm')); // Simulate restart plus on-device tool removal.
  assert.equal(await tick(await readConfig(file)),false);
  assert.equal(pollCount,2);assert.equal(resultCount,2);
  assert.deepEqual(receipts,[{task_id:'job-1',output:local},{task_id:'job-1',output:local}]);
  assert.deepEqual(await fs.readdir(conf.outbox),[]);
  console.log('PASS: private config, registry, WASI guest flags and isolation, text hash, durable retry and dynamic removal.');
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  await fs.rm(root,{recursive:true,force:true});
}
