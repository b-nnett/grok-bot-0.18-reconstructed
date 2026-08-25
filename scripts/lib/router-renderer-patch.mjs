import { createHash } from "node:crypto";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const REGISTRY_BEFORE = 'const wDn=[{id:"general",label:"General",icon:"settings-gear"},{id:"usage",label:"Usage & Billing",icon:"chart-bars"},{id:"beta",label:"Updates",icon:"cloud-download"}]';
const REGISTRY_AFTER = 'const wDn=[{id:"general",label:"General",icon:"settings-gear"},{id:"router",label:"Router",icon:"git-branch"},{id:"usage",label:"Usage & Billing",icon:"chart-bars"},{id:"beta",label:"Updates",icon:"cloud-download"}]';
const GENERAL_BEFORE = 'Q=x==="general"?a.jsx(Te,{children:a.jsx(Sa,{auth:t})}):null';
const GENERAL_AFTER = 'Q=x==="general"?a.jsx(Te,{children:a.jsx(Sa,{auth:t})}):x==="router"?a.jsx(RRouterPanel,{}):null';
const USAGE_BEFORE = 'Z=x==="usage"?a.jsx(Te,{children:a.jsx(Na,{})}):null';
const USAGE_AFTER = 'Z=x==="usage"?a.jsx(Te,{children:a.jsx(RRouterUsage,{})}):null';
const COMPONENT_ANCHOR = 'function Sa(s){';
const COMPONENT_SOURCE = String.raw`
const RRouterProviders=[
  {value:"cursor",label:"Cursor",description:"Use your signed-in Cursor account.",kind:"account"},
  {value:"claude-code",label:"Claude Code",description:"Use your existing Claude Code sign-in and Grok Bot's connected plugins.",kind:"local",localKey:"claude-code"},
  {value:"codex",label:"Codex",description:"Use your existing ChatGPT sign-in from Codex with Grok Bot's connected plugins.",kind:"local",localKey:"codex"},
  {value:"openrouter",label:"OpenRouter",description:"Route through your OpenRouter account and selected model.",kind:"key",secret:"OPENROUTER_API_KEY"},
  {value:"astree",label:"Astree",description:"Route through a custom OpenAI-compatible endpoint.",kind:"openai",secret:"ASTREE_API_KEY",baseUrlSecret:"ASTREE_BASE_URL",modelSecret:"ASTREE_MODEL",defaultBaseUrl:"https://endpoint.astree.online:8443/v1",defaultModel:"ox-alpha"}
],RRouterOptions=RRouterProviders.map(s=>({value:s.value,label:s.label})),RRouterEmptyUsage={requests:0,inputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,lastUsedAt:null},RRouterInputClass="sand-9f619 sand-h8yej3 sand-5f5z56 sand-u97haq sand-lrnmfh sand-uve7l6 sand-16b7oty sand-1rgtt3y sand-o7x2bt sand-mkeg23 sand-1y0btm7 sand-qz0629 sand-1043rbw sand-13l7odt sand-1wd3ewq sand-jb2p0i sand-4z9k3i sand-frs9s4 sand-tt52l0 sand-1odjw0f sand-1t137rt sand-ltfok3";
function RRouterCustomEntry(s){return{value:s.value,label:s.label,description:"User-defined OpenAI-compatible endpoint.",kind:"openai",secret:s.value+"_API_KEY",baseUrlSecret:s.value+"_BASE_URL",modelSecret:s.value+"_MODEL",defaultBaseUrl:s.config.baseUrl,defaultModel:s.config.model}}
function RRouterState(){
  const[s,e]=de.useState({provider:"cursor",usage:null,local:null,customProviders:{},error:null});
  const reload=()=>{window.desktop.agent.getInferenceRouter().then(r=>{e({...r,error:null})}).catch(r=>{e(i=>({...i,error:String(r?.message??r)}))})};
  de.useEffect(()=>{let t=!0;const n=r=>{t&&e(r.detail)};window.addEventListener("sand-router-provider-changed",n);window.desktop.agent.getInferenceRouter().then(r=>{t&&e({...r,error:null})}).catch(r=>{t&&e(i=>({...i,error:String(r?.message??r)}))});return()=>{t=!1;window.removeEventListener("sand-router-provider-changed",n)}},[]);
  const t=async n=>{const r=s;e(i=>({...i,provider:n,error:null}));try{const i=await window.desktop.agent.setInferenceRouter(n),o={...i,error:null};e(o);window.dispatchEvent(new CustomEvent("sand-router-provider-changed",{detail:o}))}catch(i){e({...r,error:String(i?.message??i)})}};
  return[s,t,reload]
}
function RRouterSecrets(){const[s,e]=de.useState([]),[t,n]=de.useState(0);de.useEffect(()=>{let r=!0;window.desktop.secrets.list().then(i=>{r&&e(Array.isArray(i?.keys)?i.keys:[])});return()=>{r=!1}},[t]);return[s,()=>n(r=>r+1)]}
function RRouterNumber(s){return new Intl.NumberFormat().format(s)}
function RRouterCredential({provider:s,state:e,keys:t,onSaved:n}){
  const[r,i]=de.useState(""),[o,l]=de.useState(!1),[b,m]=de.useState(s.kind==="openai"?s.defaultBaseUrl:""),[q,p]=de.useState(s.kind==="openai"?s.defaultModel:""),[v,w]=de.useState(!1);
  if(s.kind==="account")return a.jsx(se,{as:"span",color:"secondary",size:"sm",children:"Signed in"});
  if(s.kind==="local"){const c=e.local?.[s.localKey],d=c?.installed&&c?.authenticated;return a.jsx(se,{as:"span",color:d?"primary":"secondary",size:"sm",children:d?"Ready":c?.installed?"Sign in with "+(s.value==="codex"?"codex login":"claude"):"Not installed"})}
  const c=t.includes(s.secret);
  if(s.kind==="openai"){
    const bSet=t.includes(s.baseUrlSecret),mSet=t.includes(s.modelSecret),
      d=async()=>{if(r.trim().length===0)return;l(!0);w(!1);try{const payload={[s.secret]:r.trim()};if(b.trim().length>0)payload[s.baseUrlSecret]=b.trim();if(q.trim().length>0)payload[s.modelSecret]=q.trim();await window.desktop.secrets.upsert(payload),i(""),w(!0),n(),setTimeout(()=>w(!1),4000)}finally{l(!1)}};
    return a.jsxs("div",{className:"sand-9f619 sand-78zum5 sand-dt5ytf",style:{width:360},children:[
      a.jsxs("div",{className:"sand-9f619 sand-78zum5 sand-6s0dn4 sand-h8yej3",children:[a.jsx("input",{"aria-label":s.secret,className:RRouterInputClass,disabled:o,onChange:u=>i(u.currentTarget.value),placeholder:c?"Replace saved key":"Paste API key",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:270},type:"password",value:r}),a.jsx(oe,{disabled:o||r.trim().length===0,onClick:d,shape:"rectangular",size:"sm",variant:"secondary",children:o?"Saving…":"Save"})]}),
      a.jsx("input",{"aria-label":s.baseUrlSecret,className:RRouterInputClass,disabled:o,onChange:u=>m(u.currentTarget.value),placeholder:bSet?"Replace saved base URL":"Base URL",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:"100%"},type:"text",value:b}),
      a.jsx("input",{"aria-label":s.modelSecret,className:RRouterInputClass,disabled:o,onChange:u=>p(u.currentTarget.value),placeholder:mSet?"Replace saved model":"Model id",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:"100%"},type:"text",value:q}),
      v?a.jsx(se,{as:"span",color:"primary",size:"sm",children:"Saved ✓ — key, base URL and model are stored and synced."}):null
    ]})
  }
  const d=async()=>{if(r.trim().length===0)return;l(!0);try{await window.desktop.secrets.upsert({[s.secret]:r.trim()}),i(""),n()}finally{l(!1)}};
  return a.jsxs("div",{className:"sand-9f619 sand-78zum5 sand-6s0dn4 sand-h8yej3",style:{width:360},children:[a.jsx("input",{"aria-label":s.secret,className:RRouterInputClass,disabled:o,onChange:u=>i(u.currentTarget.value),placeholder:c?"Replace saved key":"Paste API key",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:270},type:"password",value:r}),a.jsx(oe,{disabled:o||r.trim().length===0,onClick:d,shape:"rectangular",size:"sm",variant:"secondary",children:o?"Saving…":"Save"})]})
}
function RRouterManage({state:s,reload:e}){
  const[id,i]=de.useState(""),[label,l]=de.useState(""),[baseUrl,n]=de.useState(""),[model,o]=de.useState(""),[busy,r]=de.useState(!1),[error,c]=de.useState(null);
  const custom=s.customProviders??{};
  const save=async updates=>{r(!0);c(null);try{await window.desktop.agent.setCustomProviders(updates);i("");l("");n("");o("");e()}catch(d){c(String(d?.message??d))}finally{r(!1)}};
  const add=()=>{const key=id.trim().toUpperCase();if(!/^[A-Z][A-Z0-9_]{0,31}$/.test(key)||custom[key]!=null){c("Use an unused id: capital letters, digits, underscore.");return}save({...custom,[key]:{label:label.trim()||key,...(baseUrl.trim()===""?{}:{baseUrl:baseUrl.trim()}),...(model.trim()===""?{}:{model:model.trim()})}})};
  return a.jsxs("div",{className:"sand-9f619 sand-78zum5 sand-dt5ytf",style:{width:360,gap:6},children:[
    Object.entries(custom).map(([key,config])=>a.jsxs("div",{className:"sand-9f619 sand-78zum5 sand-6s0dn4 sand-h8yej3",children:[
      a.jsx(se,{as:"span",color:"secondary",size:"sm",children:key+" — "+config.label}),
      a.jsx(oe,{disabled:busy,onClick:()=>{const next={...custom};delete next[key];save(next)},shape:"rectangular",size:"sm",variant:"secondary",children:"Remove"})
    ]},key)),
    a.jsx("input",{"aria-label":"Custom provider id",className:RRouterInputClass,disabled:busy,onChange:u=>i(u.currentTarget.value),placeholder:"Provider id (e.g. MY_GATEWAY)",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:"100%"},type:"text",value:id}),
    a.jsx("input",{"aria-label":"Custom provider label",className:RRouterInputClass,disabled:busy,onChange:u=>l(u.currentTarget.value),placeholder:"Display name",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:"100%"},type:"text",value:label}),
    a.jsx("input",{"aria-label":"Custom provider base URL",className:RRouterInputClass,disabled:busy,onChange:u=>n(u.currentTarget.value),placeholder:"Base URL (optional, can be saved with the key)",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:"100%"},type:"text",value:baseUrl}),
    a.jsx("input",{"aria-label":"Custom provider model",className:RRouterInputClass,disabled:busy,onChange:u=>o(u.currentTarget.value),placeholder:"Model id (optional)",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:"100%"},type:"text",value:model}),
    a.jsx(oe,{disabled:busy||id.trim().length===0,onClick:add,shape:"rectangular",size:"sm",variant:"secondary",children:busy?"Saving…":"Add provider"}),
    error?a.jsx(se,{as:"span",color:"red",size:"sm",children:error}):null
  ]})
}
function RRouterUsageRows({usage:s}){return a.jsxs("div",{children:[a.jsx(ie,{label:"Requests",variant:"card",children:a.jsx(se,{as:"span",color:"secondary",size:"sm",children:RRouterNumber(s.requests)})}),a.jsx(ie,{divided:!0,label:"Input tokens",variant:"card",children:a.jsx(se,{as:"span",color:"secondary",size:"sm",children:RRouterNumber(s.inputTokens)})}),a.jsx(ie,{divided:!0,label:"Output tokens",variant:"card",children:a.jsx(se,{as:"span",color:"secondary",size:"sm",children:RRouterNumber(s.outputTokens)})}),a.jsx(ie,{divided:!0,label:"Cache tokens",variant:"card",children:a.jsx(se,{as:"span",color:"secondary",size:"sm",children:RRouterNumber(s.cacheReadTokens+s.cacheWriteTokens)})}),a.jsx(ie,{divided:!0,label:"Last used",variant:"card",children:a.jsx(se,{as:"span",color:"secondary",size:"sm",children:s.lastUsedAt?new Date(s.lastUsedAt).toLocaleString():"Not used yet"})})]})}
function RBoxDestinations(){const[s,e]=de.useState({gatewayUrl:"",token:"",host:"",port:"22",user:"",passwordOrKeyPath:"",busy:!1,saved:!1,error:null});de.useEffect(()=>{let t=!0;window.desktop.agent.getCustomBoxDestination().then(n=>{if(!t||n==null)return;e(r=>({...r,gatewayUrl:n.gatewayUrl??"",host:n.ssh?.host??"",port:String(n.ssh?.port??22),user:n.ssh?.user??"",passwordOrKeyPath:n.ssh?.passwordOrKeyPath??""}))}).catch(n=>{t&&e(r=>({...r,error:String(n?.message??n)}))});return()=>{t=!1}},[]);const t=(n,r)=>e(i=>({...i,[n]:r,saved:!1,error:null})),n=async()=>{const r={gatewayUrl:s.gatewayUrl.trim(),ssh:{host:s.host.trim(),port:Number(s.port),user:s.user.trim(),passwordOrKeyPath:s.passwordOrKeyPath}},config=r;if(!r.gatewayUrl||!r.ssh.host||!r.ssh.user||!r.ssh.passwordOrKeyPath||!s.token.trim()||!Number.isInteger(r.ssh.port)||r.ssh.port<1||r.ssh.port>65535){e(i=>({...i,error:"Enter the gateway URL, token, and all SSH fields."}));return}e(i=>({...i,busy:!0,error:null}));try{await window.desktop.agent.setCustomBoxDestination({config},s.token.trim()),e(i=>({...i,busy:!1,token:"",saved:!0}))}catch(i){e(o=>({...o,busy:!1,error:String(i?.message??i)}))}};return a.jsxs("div",{className:"sand-9f619 sand-78zum5 sand-dt5ytf",style:{gap:6},children:[a.jsx(se,{as:"p",color:"secondary",size:"sm",children:"Connect Grok Bot to a custom gateway or VPS computer."}),a.jsx("input",{"aria-label":"Custom gateway URL",className:RRouterInputClass,onChange:i=>t("gatewayUrl",i.currentTarget.value),placeholder:"Custom gateway URL",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:"100%"},type:"url",value:s.gatewayUrl}),a.jsx("input",{"aria-label":"Gateway token",className:RRouterInputClass,onChange:i=>t("token",i.currentTarget.value),placeholder:"Gateway token",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:"100%"},type:"password",value:s.token}),a.jsx("input",{"aria-label":"VPS host",className:RRouterInputClass,onChange:i=>t("host",i.currentTarget.value),placeholder:"VPS host",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:"100%"},type:"text",value:s.host}),a.jsxs("div",{className:"sand-9f619 sand-78zum5 sand-h8yej3",style:{gap:6},children:[a.jsx("input",{"aria-label":"VPS port",className:RRouterInputClass,onChange:i=>t("port",i.currentTarget.value),placeholder:"Port",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:90},type:"number",value:s.port}),a.jsx("input",{"aria-label":"VPS user",className:RRouterInputClass,onChange:i=>t("user",i.currentTarget.value),placeholder:"SSH user",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:"100%"},type:"text",value:s.user})]}),a.jsx("input",{"aria-label":"VPS password or key path",className:RRouterInputClass,onChange:i=>t("passwordOrKeyPath",i.currentTarget.value),placeholder:"SSH password or key path",style:{fontSize:13,height:34,minWidth:0,padding:"0 10px",width:"100%"},type:"password",value:s.passwordOrKeyPath}),a.jsx(oe,{disabled:s.busy,onClick:n,shape:"rectangular",size:"sm",variant:"secondary",children:s.busy?"Saving…":"Save"}),s.saved?a.jsx(se,{as:"span",color:"primary",size:"sm",children:"Saved ✓ — token is used for this session and not stored."}):null,s.error?a.jsx(se,{as:"span",color:"red",size:"sm",children:s.error}):null]})}
function RBoxRuntime(){const[s,e]=de.useState({mode:"remote",status:null,error:null,busy:!0});de.useEffect(()=>{let t=!0;window.desktop.agent.getBoxRuntime().then(n=>{t&&e({...n,error:null,busy:!1})}).catch(n=>{t&&e(r=>({...r,error:String(n?.message??n),busy:!1}))});return()=>{t=!1}},[]);const t=s.mode==="local-docker",n=async()=>{const r=t?"remote":"local-docker";e(i=>({...i,mode:r,busy:!0,error:null}));try{const i=await window.desktop.agent.setBoxRuntime(r);e({...i,error:null,busy:!1})}catch(i){e(o=>({...o,mode:t?"local-docker":"remote",error:String(i?.message??i),busy:!1}))}};return a.jsxs("div",{children:[a.jsx(ie,{description:t?(s.status?.detail??"Shell, files and computer use run in a Docker container on this Mac."):"Shell, files and computer use run on Grok Bot's remote computer.",label:"Use local Docker VM",variant:"card",children:a.jsx("button",{"aria-checked":t,"aria-label":"Use local Docker VM",disabled:s.busy,onClick:n,role:"switch",style:{appearance:"none",background:t?"var(--color-accent-primary, #4f8cff)":"rgba(255,255,255,.14)",border:0,borderRadius:999,cursor:s.busy?"wait":"pointer",height:22,opacity:s.busy?0.65:1,padding:2,position:"relative",transition:"background .15s ease",width:38},type:"button",children:a.jsx("span",{style:{background:"white",borderRadius:"50%",boxShadow:"0 1px 3px rgba(0,0,0,.35)",display:"block",height:18,transform:"translateX("+(t?16:0)+"px)",transition:"transform .15s ease",width:18}})})}),s.error?a.jsx(se,{as:"p",color:"red",size:"sm",children:s.error}):null,a.jsx(re,{title:"Computer destinations",children:a.jsx(RBoxDestinations,{})})]})}
function RRouterPanel(){const[s,e,t]=RRouterState(),[n,o]=RRouterSecrets(),r=RRouterProviders.find(i=>i.value===s.provider)??((s.customProviders??{})[s.provider]!=null?RRouterCustomEntry({value:s.provider,label:(s.customProviders??{})[s.provider].label,config:(s.customProviders??{})[s.provider]}):RRouterProviders[0]),i=s.usage?.providers?.[s.provider]??RRouterEmptyUsage,u=[...RRouterOptions,...Object.entries(s.customProviders??{}).map(([key,config])=>({value:key,label:config.label}))],d=r.value==="codex"?"Uses the private ChatGPT login already stored by Codex on this Mac. Requests are made by Grok Bot directly.":r.kind==="local"?"Uses Claude Code's existing login on this Mac.":r.kind==="key"||r.kind==="openai"?"Stored securely with your other Grok Bot secrets.":"Uses the account already connected to Grok Bot.";return a.jsx(Te,{children:a.jsxs("div",{className:k("sand-settings-general","sand-9f619 sand-78zum5 sand-dt5ytf sand-3qzy4x"),children:[a.jsx(re,{title:"Routing",children:a.jsxs("div",{children:[a.jsx(ie,{description:r.description,label:"Provider",variant:"card",children:a.jsx(ye,{"aria-label":"Routing provider",onValueChange:l=>{if(l!==null)void e(l)},options:u,placement:"bottom-end",size:"lg",value:s.provider,variant:"filled"})}),a.jsx(re,{title:"Custom providers",children:a.jsx(RRouterManage,{state:s,reload:t})})]})}),a.jsx(re,{title:"Computer",children:a.jsx(RBoxRuntime,{})}),a.jsx(re,{title:r.kind==="key"||r.kind==="openai"?r.label+" account":"Account",children:a.jsx(ie,{description:d,label:r.kind==="key"?"API key":r.kind==="openai"?"Configuration":"Status",variant:"card",children:a.jsx(RRouterCredential,{key:r.value,provider:r,state:s,keys:n,onSaved:o})})}),s.error?a.jsx(se,{as:"p",color:"red",size:"sm",children:s.error}):null,a.jsx(re,{title:"Usage for "+r.label,children:a.jsx(RRouterUsageRows,{usage:i})})]})})}
function RRouterUsageSummary({provider:s,usage:e,current:t,divided:n}){const r=[RRouterNumber(e.requests)+" requests",RRouterNumber(e.inputTokens)+" input",RRouterNumber(e.outputTokens)+" output",RRouterNumber(e.cacheReadTokens+e.cacheWriteTokens)+" cached"].join(" · "),i=t?"Current route":e.lastUsedAt?new Date(e.lastUsedAt).toLocaleString():"Not used yet";return a.jsx(ie,{divided:n,description:r,label:s,variant:"card",children:a.jsx(se,{as:"span",color:t?"primary":"secondary",size:"sm",children:i})})}
function RRouterUsage(){const[s]=RRouterState(),e=RRouterProviders.find(t=>t.value===s.provider)??RRouterProviders[0],t=RRouterProviders.filter(n=>n.value===s.provider||(s.usage?.providers?.[n.value]?.requests??0)>0),customEntries=Object.keys(s.customProviders??{}).filter(n=>n===s.provider||(s.usage?.providers?.[n]?.requests??0)>0);return a.jsxs("div",{className:k("sand-usage-section","sand-9f619 sand-78zum5 sand-dt5ytf sand-ou54vl"),children:[a.jsx(re,{title:"Current provider",children:a.jsx(ie,{description:e.description,label:e.label,variant:"card",children:a.jsx(se,{as:"span",color:"secondary",size:"sm",children:"Selected"})})}),a.jsx(re,{title:"Tracked activity",children:a.jsxs("div",{children:[t.map((n,r)=>a.jsx(RRouterUsageSummary,{provider:n.label,usage:s.usage?.providers?.[n.value]??RRouterEmptyUsage,current:n.value===s.provider,divided:r>0},n.value)),customEntries.map((n,r)=>a.jsx(RRouterUsageSummary,{provider:n,usage:s.usage?.providers?.[n]??RRouterEmptyUsage,current:n===s.provider,divided:r>0||t.length>0},n))]})}),s.provider==="cursor"?a.jsx(Na,{}):null]})}
`;

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function replaceExactlyOnce(source, before, after, label) {
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + 1) >= 0) throw new Error(`Original renderer ${label} anchor is missing or ambiguous.`);
  return source.slice(0, first) + after + source.slice(first + before.length);
}

export function patchOriginalSettingsRegistry(source) {
  return replaceExactlyOnce(source, REGISTRY_BEFORE, REGISTRY_AFTER, "settings registry");
}

export function patchOriginalSettingsPanel(source) {
  let patched = replaceExactlyOnce(source, COMPONENT_ANCHOR, `${COMPONENT_SOURCE}${COMPONENT_ANCHOR}`, "component insertion");
  patched = replaceExactlyOnce(patched, GENERAL_BEFORE, GENERAL_AFTER, "Router panel switch");
  patched = replaceExactlyOnce(patched, USAGE_BEFORE, USAGE_AFTER, "Usage panel switch");
  return patched;
}

export async function applyOriginalRendererRouterPatch({ stageRoot }) {
  const assetsRoot = path.join(stageRoot, "dist", "renderer", "assets");
  const registryCandidates = [];
  const panelCandidates = [];
  for (const name of await readdir(assetsRoot)) {
    if (!name.endsWith(".js")) continue;
    const target = path.join(assetsRoot, name);
    const source = await readFile(target, "utf8");
    if (source.includes(REGISTRY_BEFORE)) registryCandidates.push({ name, target, source });
    if (source.includes(COMPONENT_ANCHOR) && source.includes(GENERAL_BEFORE) && source.includes(USAGE_BEFORE)) panelCandidates.push({ name, target, source });
  }
  if (registryCandidates.length !== 1 || panelCandidates.length !== 1) {
    throw new Error(`Expected one original Settings registry and panel chunk, found ${registryCandidates.length}/${panelCandidates.length}.`);
  }
  const changes = [];
  for (const [role, candidate, transform] of [
    ["registry", registryCandidates[0], patchOriginalSettingsRegistry],
    ["panel", panelCandidates[0], patchOriginalSettingsPanel],
  ]) {
    const patched = transform(candidate.source);
    await writeFile(candidate.target, patched);
    changes.push({
      role,
      path: `dist/renderer/assets/${candidate.name}`,
      original: { bytes: Buffer.byteLength(candidate.source), sha256: sha256(candidate.source) },
      patched: { bytes: Buffer.byteLength(patched), sha256: sha256(patched) },
    });
  }
  const record = {
    schemaVersion: 1,
    mode: "original-renderer-settings-extension",
    chunks: changes,
    features: ["settings-router-provider", "settings-custom-providers", "settings-local-docker-vm", "usage-current-provider"],
    transformations: ["settings-registry", "router-panel", "usage-panel"],
  };
  const provenancePath = path.join(stageRoot, "dist", "renderer-router-extension.json");
  await writeFile(provenancePath, `${JSON.stringify(record, null, 2)}\n`);
  return { ...record, provenancePath, provenanceBytes: (await stat(provenancePath)).size };
}
