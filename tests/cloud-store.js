// Dependency-free SDK double: exercises the actual production adapter, never Firebase.
export async function runCloudStoreTests(createStore, realRecords=null){
 const results=[],clone=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
 const assert=(v,msg)=>{if(!v)throw Error(msg)};
 const canonical=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
 function backend(initial){
  const docs=new Map(Object.entries(clone(initial))),reads=[],writes=[];let failBatch=false,hook=null;
  const path=(...parts)=>parts.map(p=>typeof p==='string'?p:p.path||'').filter(Boolean).join('/');
  const snapshot=p=>({id:p.split('/').pop(),exists:()=>docs.has(p),data:()=>clone(docs.get(p))});
  const sdk={
   doc:(...p)=>({path:path(...p)}),collection:(...p)=>({path:path(...p)}),
   where:(field,operator,value)=>({field,operator,value}),query:(ref,filter)=>({...ref,filter}),
   getDocFromServer:async ref=>{reads.push(ref.path);return snapshot(ref.path)},
   getDocsFromServer:async ref=>{
    reads.push(ref.path+(ref.filter?' incremental':''));
    const found=[...docs.keys()].filter(p=>p.startsWith(ref.path+'/')&&p.slice(ref.path.length+1).indexOf('/')===-1)
     .filter(p=>!ref.filter||docs.get(p)[ref.filter.field]>ref.filter.value).map(snapshot);
    if(hook){const run=hook;hook=null;run()}
    return {docs:found};
   },
   setDoc:async(ref,value)=>{docs.set(ref.path,clone(value));writes.push(ref.path)},
   writeBatch:()=>{const pending=[];return {set:(ref,v)=>pending.push([ref.path,v]),commit:async()=>{if(failBatch)throw Error('simulated interruption');for(const [p,v]of pending){docs.set(p,clone(v));writes.push(p)}}}},
   runTransaction:async(_,fn)=>{
    const pending=[];let wrote=false;
    const value=await fn({get:async ref=>{assert(!wrote,'transaction read after write');return snapshot(ref.path)},set:(ref,v)=>{wrote=true;pending.push([ref.path,v])}});
    for(const [p,v]of pending){docs.set(p,clone(v));writes.push(p)}return value;
   }
  };
  return {sdk,docs,reads,writes,interrupt:()=>{failBatch=true},race:fn=>{hook=fn}};
 }
 const fixture=()=>({students:[{id:'s',name:'Student',contact:'',notes:''}],coaches:[{id:'c',name:'Coach',specialty:'',notes:''}],schedules:['a','b'].map((id,i)=>({id,mode:'personal',participants:[{id:'s',name:'Student'}],coachId:'c',coachName:'Coach',durationMinutes:60,date:i?'2027-02-07':'2027-01-31',time:'10:00',notes:'',seriesId:'series'}))});
 const initial=records=>({'scheduler/shared':{revision:7,records},'schedulerMembers/editor':{canEdit:true}});
 let sequence=0;
 const store=(env,options={})=>createStore(env.sdk,{}, {validate:clone,makeId:()=>('gen'+(++sequence)),...options});
 async function test(name,fn){try{await fn();results.push('PASS '+name)}catch(err){results.push('FAIL '+name+': '+err.message)}}
 await test('Legacy migration retains all IDs, series and immutable original archive',async()=>{
  const old=fixture(),env=backend(initial(old)),client=store(env),next=clone(old);next.schedules[0].notes='edited';
  const saved=await client.save('editor',7,next,old);
  assert(saved.records.schedules[0].notes==='edited','edit missing');
  assert(canonical(env.docs.get('scheduler/legacy'))===canonical({revision:7,records:old}),'original archive differs');
  assert(env.docs.get('scheduler/shared').schemaVersion===2&&!env.docs.get('scheduler/shared').records,'root still contains lesson array');
  assert(saved.records.schedules.every(s=>s.seriesId==='series'),'series lost');
 });
 await test('Interrupted staging leaves legacy active and untouched',async()=>{
  const old=fixture(),env=backend(initial(old)),client=store(env);env.interrupt();
  let failed=false;try{await client.save('editor',7,old,old)}catch{failed=true}
  assert(failed&&canonical(env.docs.get('scheduler/shared'))===canonical({revision:7,records:old}),'interrupted migration switched data');
 });
 await test('Independent lesson edits merge; same lesson edits conflict',async()=>{
  const old=fixture(),env=backend(initial(old)),a=store(env);await a.save('editor',7,old,old);
  const b=store(env),baseA=(await a.read('editor')).data,baseB=(await b.read('editor')).data;
  const nextA=clone(baseA.records),nextB=clone(baseB.records);nextA.schedules[0].notes='A';nextB.schedules[1].notes='B';
  await a.save('editor',baseA.revision,nextA,baseA.records);
  const merged=await b.save('editor',baseB.revision,nextB,baseB.records);
  assert(merged&&merged.records.schedules[0].notes==='A'&&merged.records.schedules[1].notes==='B','unrelated edit lost');
  nextB.schedules[0].notes='stale';assert(await b.save('editor',baseB.revision,nextB,baseB.records)===null,'same record overwritten');
 });
 await test('Cross-month move keeps document ID; unchanged lessons are not rewritten',async()=>{
  const old=fixture(),env=backend(initial(old)),client=store(env);await client.save('editor',7,old,old);
  const base=(await client.read('editor')).data,next=clone(base.records);next.schedules[0].date='2027-02-01';env.writes.length=0;
  const moved=await client.save('editor',base.revision,next,base.records);
  assert(moved.records.schedules.find(s=>s.id==='a').date==='2027-02-01','move failed');
  assert(env.writes.filter(p=>p.includes('/schedules/')).length===1,'rewrote untouched lessons');
 });
 await test('Polling with no changes skips lesson queries; deletion is incremental',async()=>{
  const old=fixture(),env=backend(initial(old)),a=store(env);await a.save('editor',7,old,old);
  const b=store(env),base=(await b.read('editor')).data;env.reads.length=0;await b.read('editor');
  assert(!env.reads.some(p=>p.includes('/schedules')),'unchanged polling reads all lessons');
  await a.save('editor',base.revision,{...base.records,schedules:[base.records.schedules[1]]},base.records);
  const latest=await b.read('editor');assert(latest.data.records.schedules.length===1,'deletion missed');
  assert(env.reads.some(p=>p.endsWith('/schedules incremental')),'did not use incremental query');
 });
 await test('Snapshot retries if a writer commits while lessons are being read',async()=>{
  const old=fixture(),env=backend(initial(old)),a=store(env);await a.save('editor',7,old,old);
  const b=store(env);env.race(()=>{const m=env.docs.get('scheduler/shared');env.docs.set('scheduler/shared',{...m,revision:m.revision+1})});
  const latest=await b.read('editor');assert(latest.data.revision===env.docs.get('scheduler/shared').revision,'inconsistent snapshot');
 });
 await test('Large import publishes only verified generation and retains old generation',async()=>{
  const old=fixture(),env=backend(initial(old)),client=store(env);await client.save('editor',7,old,old);
  const base=(await client.read('editor')).data,oldGeneration=env.docs.get('scheduler/shared').generation;
  const next=clone(base.records);next.schedules=Array.from({length:603},(_,i)=>({...old.schedules[0],id:'lesson-'+i}));
  const saved=await client.save('editor',base.revision,next,base.records,{replace:true});
  assert(saved.records.schedules.length===603,'large restore truncated');
  assert(env.docs.get('scheduler/shared').generation!==oldGeneration&&env.docs.has('scheduler/shared/generations/'+oldGeneration),'old generation lost');
  assert(await client.save('editor',base.revision,next,base.records,{replace:true})===null,'stale full restore allowed');
 });
 await test('Roster edits preserve concurrent unrelated lessons',async()=>{
  const old=fixture(),env=backend(initial(old)),a=store(env);await a.save('editor',7,old,old);
  const base=(await a.read('editor')).data,b=store(env),lessonEdit=clone(base.records),rosterEdit=clone(base.records);
  lessonEdit.schedules[1].notes='keep';rosterEdit.students[0].name='renamed';
  await b.save('editor',base.revision,lessonEdit,base.records);
  const saved=await a.save('editor',base.revision,rosterEdit,base.records);
  assert(saved.records.students[0].name==='renamed'&&saved.records.schedules[1].notes==='keep','roster save lost lesson');
 });
 await test('Cancel concurrent-merge review leaves all server records untouched',async()=>{
  const old=fixture(),env=backend(initial(old)),a=store(env);await a.save('editor',7,old,old);
  const base=(await a.read('editor')).data;let reviews=0;
  const b=store(env,{confirmMerge:()=>{reviews++;return false}});
  const remote=clone(base.records);remote.schedules[1].notes='remote';await a.save('editor',base.revision,remote,base.records);
  const local=clone(base.records);local.schedules[0].notes='local';env.writes.length=0;
  assert(await b.save('editor',base.revision,local,base.records)===null,'cancel still saved');
  assert(reviews===1&&env.writes.length===0,'review was skipped or server changed');
 });
 if(realRecords)await test('User backup round-trip preserves every field and ID',async()=>{
  const env=backend(initial(realRecords)),client=store(env);await client.save('editor',7,realRecords,realRecords);
  const migrated=(await client.read('editor')).data.records;
  const normalized=r=>({...r,schedules:[...r.schedules].sort((a,b)=>a.id.localeCompare(b.id))});
  assert(canonical(normalized(migrated))===canonical(normalized(realRecords)),'backup fields lost');
 });
 return results;
}
