import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { collectInventory, configuredMcpNames, workerInventory } from './inventory.mjs';

const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'relay-inventory-')));
try {
  const apps=path.join(root,'Applications');
  const config=path.join(root,'config.toml');
  const text=[
    '# [mcp_servers.bad]', '[mcp_servers.alpha]', 'url = "https://example.invalid/path?private=unsafe"',
    '[mcp_servers.alpha.env]', 'SECRET = "hidden"', 'text = """', '[mcp_servers.secret_block]', '"""',
    "[mcp_servers.'Fixture Notes'] # ok", '[mcp_servers."example.test"]', '[mcp_servers."unsafe/path"]',
    "other = '''", '[mcp_servers.multiline_value]', "'''", '[mcp_servers.alpha]'
  ].join('\n');
  const expected=['Fixture Notes','alpha','example.test'];
  assert.deepEqual(configuredMcpNames(text),expected);
  await fs.writeFile(config,text);
  await fs.mkdir(path.join(apps,'Drawing.app','Contents'),{recursive:true});
  await fs.mkdir(path.join(root,'Hidden.app'));
  await fs.symlink(path.join(root,'Hidden.app'),path.join(apps,'Linked.app'));
  await fs.writeFile(path.join(apps,'Drawing.app','Contents','Info.plist'),
    '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleDisplayName</key><string>Diagram</string><key>Private</key><string>hidden</string></dict></plist>');
  let out=await collectInventory({applicationRoots:[apps],configFile:config});
  assert.deepEqual(out,{applications:[process.platform==='darwin'?'Diagram':'Drawing'],services:expected});
  await fs.symlink(config,path.join(root,'linked.toml'));
  out=await collectInventory({applicationRoots:[],configFile:path.join(root,'linked.toml')});
  assert.deepEqual(out,{applications:[],services:[]});
  await fs.symlink(apps,path.join(root,'alias'));
  assert.deepEqual((await collectInventory({applicationRoots:[path.join(root,'alias')],configFile:config})).applications,[]);
  await fs.writeFile(config,'[mcp_servers.large]\n#'+'x'.repeat(524288));
  assert.deepEqual((await collectInventory({applicationRoots:[],configFile:config})).services,[]);
  assert.equal(await workerInventory({shareInventory:false}),undefined);
  console.log('PASS: opt-in inventory, local display names, TOML headers, multiline/comment handling, symlink and file size limits.');
} finally {await fs.rm(root,{recursive:true,force:true});}
