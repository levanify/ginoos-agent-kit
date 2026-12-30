import { version } from "./version.ts";

/** The record view that Kit opens. It asks for the record again whenever it is looked at. */
export const uri = "ui://agent-crm/deal-v1.html";
export const panel = {
  uri,
  name: "CRM record",
  mimeType: "text/html;profile=mcp-app",
};
export const view = `<!doctype html>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>:root{color-scheme:light dark;font:15px/1.5 system-ui}body{margin:1rem}h1{font-size:1.2rem}button{font:inherit;padding:4px 12px}</style>
<main><small>CRM · Record</small><h1>Checking access…</h1><p></p><button disabled>Refresh</button></main>
<script>
const title=document.querySelector('h1'),detail=document.querySelector('p'),refresh=document.querySelector('button');
let id,kind,active=true,ready=false,number=1,timer;
const send=m=>parent.postMessage({jsonrpc:'2.0',...m},'*');
function clear(){clearTimeout(timer);title.textContent='Unavailable';detail.textContent='';refresh.disabled=true}
function read(){
 if(!active||!ready||!id||document.hidden)return;
 clear();title.textContent='Checking access…';
 send({id:++number,method:'tools/call',params:{name:'crm_get',arguments:{kind,id}}});
 timer=setTimeout(()=>{number++;clear();refresh.disabled=false},12000);
}
refresh.onclick=read;
document.addEventListener('visibilitychange',()=>{if(!active)return;number++;clear();if(!document.hidden)read()});
window.addEventListener('message',e=>{
 const m=e.data;
 if(!active||e.source!==parent||m?.jsonrpc!=='2.0')return;
 if(m.method==='ui/resource-teardown'){active=false;clear();id=null;send({id:m.id,result:{}});return}
 if(!ready&&m.id===1&&m.result){ready=true;send({method:'ui/notifications/initialized'});return}
 if(!ready)return;
 if(m.method==='ui/notifications/tool-result'&&!id){
   const args=m.params?.structuredContent?.lookup;
   if(typeof args?.kind==='string'&&typeof args.id==='string'){id=args.id;kind=args.kind;read()}else clear();
 }else if(!m.method&&m.id===number&&id&&!document.hidden){
   number++;clear();refresh.disabled=false;
   const value=m.result?.structuredContent?.value;
   if(m.error||m.result?.isError||value?.id!==id)return;
   title.textContent=value.name;detail.textContent=String(value.stage??kind)+' · Version '+value.version;
   timer=setTimeout(read,30000);
 }
});
send({id:1,method:'ui/initialize',params:{appInfo:{name:'CRM',version:'${version}'},protocolVersion:'2026-01-26',appCapabilities:{}}});
</script>`;
