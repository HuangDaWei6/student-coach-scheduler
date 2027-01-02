// Runs ONLY against a local demo emulator. Never accepts a production hostname/project.
import fs from 'node:fs/promises';
import vm from 'node:vm';
const source=await fs.readFile(new URL('../scheduler-store.js',import.meta.url),'utf8');
const createStore=vm.runInNewContext(source.replace('export function','function')+';createSchedulerStore',{TextEncoder});
export async function runEmulatorTests(createStore){
 const origin='http://127.0.0.1:8085',project='demo-scheduler';
 const db=`${origin}/v1/projects/${project}/databases/(default)`,docs=db+'/documents';
 const full=p=>`projects/${project}/databases/(default)/documents/`+p;
 const clone=v=>JSON.parse(JSON.stringify(v));
 const assert=(v,msg)=>{if(!v)throw Error(msg)};
 const encode=v=>v===null?{nullValue:null}:typeof v?.toISOString==='function'?{timestampValue:v.toISOString()}:typeof v==='boolean'?{booleanValue:v}:typeof v==='number'?(Number.isInteger(v)?{integerValue:String(v)}:{doubleValue:v}):typeof v==='string'?{stringValue:v}:Array.isArray(v)?{arrayValue:{values:v.map(encode)}}:{mapValue:{fields:Object.fromEntries(Object.entries(v).map(([k,x])=>[k,encode(x)]))}};
 const decode=v=>{const [kind,x]=Object.entries(v)[0];return kind==='mapValue'?Object.fromEntries(Object.entries(x.fields||{}).map(([k,v])=>[k,decode(v)])):kind==='arrayValue'?(x.values||[]).map(decode):kind==='integerValue'?Number(x):x};
 // Unsigned emulator-only fixture identity; no real credentials are used.
 const token=uid=>[Buffer.from(JSON.stringify({alg:'none',typ:'JWT'})).toString('base64url'),Buffer.from(JSON.stringify({iss:`https://securetoken.google.com/${project}`,aud:project,email:uid+'@example.test',auth_time:Math.floor(Date.now()/1000),user_id:uid,sub:uid,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+3600,firebase:{sign_in_provider:'password',identities:{}}})).toString('base64url'),''].join('.');
 async function api(url,uid='editor',body,method=body?'POST':'GET'){
  assert(url.startsWith(origin+'/'),'Only local emulator requests permitted');
  const res=await fetch(url,{method,signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json',...(uid?{Authorization:'Bearer '+(uid==='owner'?'owner':token(uid))}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const data=await res.json();
  if(!res.ok)throw Object.assign(Error(`${res.status}: ${data.error?.message||'request failed'}`),{code:res.status===403?'permission-denied':res.status===404?'not-found':res.status===409?'aborted':'error'});
  return data;
 }
 const write=(ref,value)=>{
  const fields={...value},updateTransforms=[];
  for(const [key,v] of Object.entries(fields))if(v?.__serverTimestamp){delete fields[key];updateTransforms.push({fieldPath:key,setToServerValue:'REQUEST_TIME'})}
  return {update:{name:full(ref.path),fields:encode(fields).mapValue.fields},...(updateTransforms.length?{updateTransforms}:{})};
 };
 const snapshot=(ref,data)=>({id:ref.path.split('/').pop(),exists:()=>!!data,data:()=>data?decode({mapValue:{fields:data.fields||{}}}):undefined});
 function sdkFor(uid){
  const path=(...ps)=>ps.map(p=>typeof p==='string'?p:p.path||'').filter(Boolean).join('/');
  const get=async(ref,transaction)=>{
   if(transaction){
    const rows=await api(docs+':batchGet',uid,{documents:[full(ref.path)],transaction});
    return snapshot(ref,rows.find(row=>row.found)?.found);
   }
   try{return snapshot(ref,await api(docs+'/'+ref.path,uid))}catch(e){if(e.code==='not-found')return snapshot(ref);throw e}
  };
  return {
   serverTimestamp:()=>({__serverTimestamp:true}),
   doc:(...p)=>({path:path(...p)}),collection:(...p)=>({path:path(...p)}),where:(field,op,value)=>({field,op,value}),query:(ref,filter)=>({...ref,filter}),
   getDocFromServer:ref=>get(ref),
   getDocsFromServer:async ref=>{
    const pieces=ref.path.split('/'),collectionId=pieces.pop(),parent=pieces.join('/');
    const structuredQuery={from:[{collectionId}]};
    if(ref.filter)structuredQuery.where={fieldFilter:{field:{fieldPath:ref.filter.field},op:ref.filter.op==='=='?'EQUAL':'GREATER_THAN',value:encode(ref.filter.value)}};
    const rows=await api(docs+'/'+parent+':runQuery',uid,{structuredQuery});
    return {docs:rows.filter(x=>x.document).map(x=>snapshot({path:x.document.name.split('/documents/')[1]},x.document))};
   },
   setDoc:(ref,v)=>api(docs+':commit',uid,{writes:[write(ref,v)]}),
   writeBatch:()=>{const writes=[];return {set:(ref,v)=>writes.push(write(ref,v)),commit:()=>api(docs+':commit',uid,{writes})}},
   runTransaction:async(_,fn)=>{
    for(let i=0;i<5;i++){
     const {transaction}=await api(docs+':beginTransaction',uid,{}),writes=[];
     try{
      const result=await fn({get:ref=>get(ref,transaction),set:(ref,v)=>writes.push(write(ref,v))});
      await api(docs+':commit',uid,{transaction,writes});return result;
     }catch(e){await api(docs+':rollback',uid,{transaction}).catch(()=>{});if(e.code!=='aborted'||i===4)throw e}
    }
   }
  };
 }
 const results=[];
 const fixture={students:[{id:'student',name:'Student'}],coaches:[{id:'coach',name:'Coach'}],schedules:[{id:'lesson',date:'2027-01-31',time:'10:00',notes:'',participants:[{id:'student',name:'Student'}],coachId:'coach',coachName:'Coach',durationMinutes:60}]};
 async function seed(records=fixture){
  await api(`${origin}/emulator/v1/projects/${project}/databases/(default)/documents`,'owner',null,'DELETE');
  const sdk=sdkFor('owner');await sdk.setDoc(sdk.doc({},'schedulerMembers','editor'),{canEdit:true});
  await sdk.setDoc(sdk.doc({},'schedulerMembers','reader'),{canEdit:false,viewAll:true,label:'Coach'});
  await sdk.setDoc(sdk.doc({},'schedulerMembers','admin'),{canEdit:true,admin:true});
  await sdk.setDoc(sdk.doc({},'schedulerBackupReaders','backup'),{member:true});
  if(records)await sdk.setDoc(sdk.doc({},'scheduler','shared'),{revision:1,records});
 }
 let counter=0;const store=uid=>{const client=createStore(sdkFor(uid),{}, {validate:clone,makeId:()=>('test-'+(++counter))});return {...client,save:(actor,expected,next,base,options={})=>client.save(actor,expected,next,base,{email:uid+'@example.test',...options})}};
 async function denied(fn){let blocked=false;try{await fn()}catch(e){if(e.code==='permission-denied')blocked=true;else throw e}assert(blocked,'Expected permission denied')}
 async function test(name,fn){try{await seed();await fn();results.push('PASS '+name)}catch(e){results.push('FAIL '+name+': '+e.message+(e.cause?' ('+e.cause.message+')':''))}}
 await test('Editor migrates and updates through actual rules',async()=>{
  const client=store('editor'),next=clone(fixture);next.schedules[0].notes='edited';
  const saved=await client.save('editor',1,next,fixture);assert(saved.records.schedules[0].notes==='edited','edit missing');
  const archived=await sdkFor('backup').getDocFromServer({path:'scheduler/legacy'});assert(archived.data().records.schedules[0].notes==='','archive changed');
 });
 await test('Reader and non-member cannot migrate or write',async()=>{
  await denied(()=>store('reader').save('reader',1,fixture,fixture));
  await denied(()=>store('outsider').read('outsider'));
 });
 await test('Old clients cannot overwrite migrated workspace',async()=>{
  await store('editor').save('editor',1,fixture,fixture);
  const sdk=sdkFor('editor'),meta=(await sdk.getDocFromServer({path:'scheduler/shared'})).data();
  await denied(()=>sdk.setDoc({path:'scheduler/shared'},{revision:meta.revision+1,records:fixture}));
  await denied(()=>sdk.setDoc({path:'scheduler/legacy'},{revision:1,records:fixture}));
 });
 await test('Active lesson writes require metadata transaction; backup has read-only access',async()=>{
  const c=store('editor');await c.save('editor',1,fixture,fixture);
  const sdk=sdkFor('editor'),meta=(await sdk.getDocFromServer({path:'scheduler/shared'})).data();
  const path='scheduler/shared/generations/'+meta.generation+'/schedules/r'+Buffer.from('lesson').toString('hex');
  await denied(()=>sdk.setDoc({path},{revision:meta.revision+1,deleted:true,record:{id:'lesson'}}));
  assert((await sdkFor('backup').getDocFromServer({path})).exists(),'backup cannot read');
  await denied(()=>sdkFor('backup').setDoc({path},{revision:999,deleted:true,record:{id:'lesson'}}));
 });
 await test('Full restore over multiple staging batches remains atomic',async()=>{
  const c=store('editor');await c.save('editor',1,fixture,fixture);const base=(await c.read('editor')).data;
  const next=clone(fixture);next.schedules=Array.from({length:401},(_,i)=>({...fixture.schedules[0],id:'lesson-'+i}));
  const saved=await c.save('editor',base.revision,next,base.records,{replace:true});assert(saved.records.schedules.length===401,'restore incomplete');
 });
 await test('New empty database initializes safely',async()=>{
  await seed(null);const c=store('editor');const saved=await c.save('editor',0,fixture,{students:[],coaches:[],schedules:[]});assert(saved.records.schedules.length===1,'initial import failed');
 });
 await test('Audit is admin-only, append-only, timestamped and atomic with restore',async()=>{
  const c=store('editor'),next=clone(fixture);next.coaches[0].hourlyRate=700;
  const saved=await c.save('editor',1,next,fixture,{replace:true});
  const ref={path:'auditLogs/r'+saved.revision+'-1'},log=(await sdkFor('admin').getDocFromServer(ref)).data();
  assert(log.email==='editor@example.test'&&typeof log.at==='string','server timestamp or actor missing');
  assert((await sdkFor('backup').getDocFromServer(ref)).exists(),'backup cannot read audit');
  for(const uid of ['editor','reader','outsider'])await denied(()=>sdkFor(uid).getDocFromServer(ref));
  await denied(()=>sdkFor('admin').setDoc(ref,{...log,summary:'tampered'}));
  await denied(()=>api(docs+'/'+ref.path,'admin',null,'DELETE'));
  await denied(()=>api(docs+'/'+ref.path,'backup',null,'DELETE'));
  const spoof={...log,at:{__serverTimestamp:true},expireAt:new Date(Date.now()+730*86400000),uid:'someone-else',revision:saved.revision+1};
  await denied(()=>sdkFor('editor').setDoc({path:'auditLogs/r'+spoof.revision+'-1'},spoof));
 });
 await test('Backup may remove expired audit only; failed audit denies publication',async()=>{
  const c=store('editor');await c.save('editor',1,fixture,fixture);const base=(await c.read('editor')).data;
  const next=clone(fixture);next.schedules[0].notes='should rollback';
  await denied(()=>c.save('editor',base.revision,next,base.records,{replace:true,email:'forged@example.test'}));
  assert((await c.read('editor')).data.revision===base.revision,'restore published without valid audit');
  const ref={path:'auditLogs/r0-1'};await sdkFor('owner').setDoc(ref,{expireAt:new Date('2000-01-01T00:00:00Z')});
  await denied(()=>api(docs+'/'+ref.path,'admin',null,'DELETE'));
  await api(docs+'/'+ref.path,'backup',null,'DELETE');
 });
 return results;
}
if(import.meta.url===new URL('file:///'+process.argv[1]?.replaceAll('\\','/')).href){
 const results=await runEmulatorTests(createStore);console.log(results.join('\n'));if(results.some(s=>s.startsWith('FAIL')))process.exitCode=1;
}
