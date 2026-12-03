import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const socketPath=path.join(process.env.RELAY_DEVICE_HOME || path.join(os.homedir(),'Library/Application Support/Relay Local Browser'),'browser.sock');
const accountId={type:'string',description:'list_accounts 返回的本机账号 ID'};
const role={type:'string',enum:['button','link','textbox','searchbox','checkbox','radio','combobox','tab','menuitem']};
const label={type:'string',description:'页面中控件的准确名称'};
const view={type:'string',enum:['page','session_status'],description:'默认返回页面内容。session_status 仅返回站点域名和是否有可见的登出控件。'};
const tools=[
 ['list_accounts','列出这个 Mac 授权给当前 Agent 的网站账号',{},[]],
 ['open_site','在该账号绑定的日常或专用 Chrome 中打开网站或站内地址',{accountId,path:{type:'string'}},['accountId']],
 ['read_page','读取本机浏览器当前站内页面的可见正文与控件',{accountId,view},['accountId']],
 ['click','点击本机浏览器中指定的可见控件，按账号权限执行',{accountId,role,label},['accountId','role','label']],
 ['fill','向本机网页的普通文本框填写内容，密码和验证码由用户亲自输入',{accountId,role,label,text:{type:'string'}},['accountId','role','label','text']],
].map(([name,description,properties,required])=>({
  name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},
  ...(['list_accounts','read_page'].includes(name) ? {annotations:{readOnlyHint:true}} : {}),
}));
const server=new Server({name:'relay-local-browser',version:'1.0.0'},{capabilities:{tools:{}}});
server.setRequestHandler(ListToolsRequestSchema,()=>({tools}));
server.setRequestHandler(CallToolRequestSchema,async({params})=>{
 try{
  if(!tools.some(t=>t.name===params.name))throw Error('未知本机工具');
  if (params.name==='read_page' && params.arguments?.view!==undefined && !view.enum.includes(params.arguments.view)) throw Error('未知页面视图');
  const answer=await new Promise((resolve,reject)=>{
   const req=http.request({socketPath,path:'/local',method:'POST'},res=>{
    const chunks=[];res.on('data',c=>chunks.push(c));res.on('error',reject);res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString()));}catch(e){reject(e);}});
   });req.on('error',()=>reject(Error('Mac 上的 Relay 本机浏览器服务未运行')));req.setTimeout(125000,()=>req.destroy());req.end(JSON.stringify({name:params.name,args:params.arguments||{}}));
  });
  if(answer.error)throw Error(answer.error);
  let result=answer.result;
  if (params.name==='read_page' && params.arguments?.view==='session_status') {
    const hasLogoutControl=result.controls.some(c=>['button','link','menuitem'].includes(c.role) &&
      /^(?:log\s*out|sign\s*out|退出(?:登录|登陆)?|登出|выйти)$/iu.test(c.label.trim()));
    result={hostname:new URL(result.url).hostname,has_logout_control:hasLogoutControl};
  }
  return {content:[{type:'text',text:JSON.stringify(result)}]};
 }catch(e){return {isError:true,content:[{type:'text',text:e.message}]};}
});
await server.connect(new StdioServerTransport());
