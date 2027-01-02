// Dependency-free SDK double: exercises the actual production adapter, never Firebase.
export async function runCloudStoreTests(createStore, realRecords=null){
 const results=[],clone=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
 const assert=(v,msg)=>{if(!v)throw Error(msg)};
 const canonical=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
 function backend(initial){
  const docs=new Map(Object.entries(clone(initial))),reads=[],writes=[];let failBatch=false,failAudit=false,hook=null;
  const path=(...parts)=>parts.map(p=>typeof p==='string'?p:p.path||'').filter(Boolean).join('/');
  const snapshot=p=>({id:p.split('/').pop(),exists:()=>docs.has(p),data:()=>clone(docs.get(p))});
  const sdk={
   doc:(...p)=>({path:path(...p)}),collection:(...p)=>({path:path(...p)}),
   serverTimestamp:()=> 'SERVER_TIME',
   where:(field,operator,value)=>({field,operator,value}),query:(ref,...filters)=>({...ref,filters}),
   orderBy:(field,direction)=>({sort:field,direction}),startAfter:cursor=>({cursor:cursor.id}),limit:count=>({limit:count}),
   getDocFromServer:async ref=>{reads.push(ref.path);return snapshot(ref.path)},
   getDocsFromServer:async ref=>{
    reads.push(ref.path+(ref.filters?' incremental':''));
    let found=[...docs.keys()].filter(p=>p.startsWith(ref.path+'/')&&p.slice(ref.path.length+1).indexOf('/')===-1).map(snapshot);
    for(const f of ref.filters||[]){
     if(f.field)found=found.filter(d=>{
      const current=String(f.field).split('.').reduce((row,key)=>row?.[key],d.data());
      return f.operator==='=='?current===f.value:f.operator==='>'?current>f.value:f.operator==='>='?current>=f.value:current<f.value;
     });
     if(f.sort)found.sort((a,b)=>{
      const x=a.data()[f.sort],y=b.data()[f.sort],order=x<y?-1:x>y?1:a.id.localeCompare(b.id);
      return f.direction==='desc'?-order:order;
     });
     if(f.cursor)found=found.slice(found.findIndex(d=>d.id===f.cursor)+1);
     if(f.limit)found=found.slice(0,f.limit);
    }
    if(hook){const run=hook;hook=null;run()}
    return {docs:found};
   },
   setDoc:async(ref,value)=>{docs.set(ref.path,clone(value));writes.push(ref.path)},
   deleteDoc:async ref=>{docs.delete(ref.path);writes.push(ref.path)},
   writeBatch:()=>{const pending=[];return {set:(ref,v)=>pending.push([ref.path,v]),commit:async()=>{if(failBatch)throw Error('simulated interruption');for(const [p,v]of pending){docs.set(p,clone(v));writes.push(p)}}}},
   runTransaction:async(_,fn)=>{
    const pending=[];let wrote=false;
    const value=await fn({get:async ref=>{assert(!wrote,'transaction read after write');return snapshot(ref.path)},set:(ref,v)=>{wrote=true;pending.push([ref.path,v])}});
    if(failAudit&&pending.some(([p])=>p.startsWith('auditLogs/')))throw Error('audit rejected');
    for(const [p,v]of pending){docs.set(p,clone(v));writes.push(p)}return value;
   }
  };
  return {sdk,docs,reads,writes,interrupt:()=>{failBatch=true},rejectAudit:()=>{failAudit=true},race:fn=>{hook=fn}};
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
 const logs=env=>[...env.docs.entries()].filter(([p])=>p.startsWith('auditLogs/')).map(([,v])=>v);
 await test('Hosted court count and amount survive a fresh read and are audited on removal',async()=>{
  const old=fixture(),env=backend(initial(old)),client=store(env);
  const next=clone(old);Object.assign(next.schedules[0],{mode:'group',groupType:'regular',courtCount:3,hostedAmount:0});
  await client.save('editor',7,next,old);
  const reader=store(env),base=(await reader.read('editor')).data;
  assert(base.records.schedules.find(s=>s.id==='a').courtCount===3,'court count was not persisted');
  assert(base.records.schedules.find(s=>s.id==='a').hostedAmount===0,'zero amount was not persisted');
  const edited=clone(base.records);
  const record=edited.schedules.find(s=>s.id==='a');
  delete record.courtCount;
  delete record.hostedAmount;
  await reader.save('editor',base.revision,edited,base.records);
  const latest=(await store(env).read('editor')).data;
  assert(!Object.hasOwn(latest.records.schedules.find(s=>s.id==='a'),'courtCount'),'removed court count returned');
  assert(!Object.hasOwn(latest.records.schedules.find(s=>s.id==='a'),'hostedAmount'),'removed amount returned');
  assert(logs(env).some(log=>log.items.some(item=>item.ch.some(change=>change.f==='場地數量'&&change.from==='3'&&change.to===''))),'audit did not record the removal');
  assert(logs(env).some(log=>log.items.some(item=>item.ch.some(change=>change.f==='本堂金額'&&change.from==='0'&&change.to===''))),'audit did not record clearing zero');
 });
 await test('Course identity survives repeated edits, date moves and deletion',async()=>{
  const old=fixture(),env=backend(initial(old)),client=store(env);await client.save('editor',7,old,old);
  let base=(await client.read('editor')).data;
  for(const patch of [{notes:'first'},{date:'2027-03-01'},{notes:'third'},null]){
   const next=clone(base.records);next.schedules=patch?next.schedules.map(r=>r.id==='a'?{...r,...patch}:r):next.schedules.filter(r=>r.id!=='a');
   base=await client.save('editor',base.revision,next,base.records);
  }
  const events=logs(env).flatMap(l=>l.items).filter(i=>i.ids.includes('a'));
  assert(events.length===4&&events.map(i=>i.a).join(',')==='update,update,update,delete','course history identity lost');
  assert(events[1].slots[0].date==='2027-03-01'&&events[3].slots[0].date==='2027-03-01','new and deleted slots use the historical schedule state');
 });
 await test('Audit captures actor, server time, hourly rate, identities and deleted values',async()=>{
  const old=fixture();old.coaches[0].hourlyRate=500;
  const env=backend(initial(old)),client=store(env);await client.save('editor',7,old,old);
  const base=(await client.read('editor')).data,next=clone(base.records);
  next.coaches[0].hourlyRate=0;next.schedules[0].participants[0].id='other';next.students=[];
  const saved=await client.save('editor',base.revision,next,base.records,{email:'editor@example.test'}),entries=logs(env);
  assert(entries.length===1,'expected one log per save');const log=entries[0];
  assert(log.uid==='editor'&&log.email==='editor@example.test'&&log.at==='SERVER_TIME'&&log.revision===saved.revision,'actor/time/revision missing');
  assert(log.items.some(i=>i.ch.some(c=>c.f==='時薪'&&c.from==='500'&&c.to==='0')),'hourly rate missing');
  assert(log.items.some(i=>i.a==='delete'&&i.ch.some(c=>c.from==='Student')),'deleted contents missing');
  assert(log.items.some(i=>i.ch.some(c=>c.f==='學生'&&c.to.includes('other'))),'same-name identity change missing');
  const unchanged=await client.save('editor',saved.revision,saved.records,saved.records);
  assert(unchanged.revision===saved.revision&&logs(env).length===1,'no-op writes audit');
 });
 await test('Audit rejection rolls back ordinary save and full restore publication',async()=>{
  for(const replace of [false,true]){
   const old=fixture(),env=backend(initial(old)),client=store(env);await client.save('editor',7,old,old);
   const base=(await client.read('editor')).data,root=canonical(env.docs.get('scheduler/shared')),next=clone(base.records);next.schedules[0].notes='changed';env.rejectAudit();
   let failed=false;try{await client.save('editor',base.revision,next,base.records,{replace})}catch{failed=true}
   assert(failed&&canonical(env.docs.get('scheduler/shared'))===root&&!logs(env).length,'data published without audit');
  }
 });
 await test('Series creates group into one entry; more than 40 independent changes retain all details',async()=>{
  const old=fixture(),env=backend(initial(old)),client=store(env);await client.save('editor',7,old,old);
  const base=(await client.read('editor')).data,next=clone(base.records);
  next.schedules=Array.from({length:20},(_,i)=>({...old.schedules[0],id:'new'+i,date:'2027-02-'+String(i+1).padStart(2,'0')}));
  await client.save('editor',base.revision,next,base.records);
  const series=logs(env)[0].items.find(i=>i.a==='create'&&i.n===20);
  assert(series?.range&&series.slots.length===20&&series.slots.every((slot,i)=>slot.date===next.schedules[i].date&&slot.time===next.schedules[i].time),'series dates or times lost');
  const current=(await client.read('editor')).data,bulk=clone(current.records);bulk.students=Array.from({length:85},(_,i)=>({id:'student'+i,name:'Student '+i}));
  await client.save('editor',current.revision,bulk,current.records);
  const parts=logs(env).filter(l=>l.revision===current.revision+1);
  assert(parts.length===3&&parts.reduce((n,l)=>n+l.items.length,0)===86,'bulk details omitted');
  assert(parts.every(l=>l.parts===3&&l.items.length<=40),'bad chunk metadata');
 });
 await test('Conflicting edits add no false audit entries; pagination reads one bounded page',async()=>{
  const old=fixture(),env=backend(initial(old)),client=store(env);await client.save('editor',7,old,old);
  const base=(await client.read('editor')).data,next=clone(base.records);next.schedules[0].notes='changed';
  await client.save('editor',base.revision,next,base.records);next.schedules[0].notes='stale';
  assert(await client.save('editor',base.revision,next,base.records)===null&&logs(env).length===1,'conflict logged');
  const page=await client.listAuditLogs({pageSize:1});assert(page.rows.length===1&&!page.done,'bad first page');
  const last=await client.listAuditLogs({pageSize:1,cursor:page.cursor});assert(last.rows.length===0&&last.done,'cursor repeated page');
 });
 await test('Today can query earliest operations first and page toward newer operations',async()=>{
  const date='2027-01-02';
  const env=backend({
   'auditLogs/a-later':{at:new Date(date+'T15:00:00').getTime()},
   'auditLogs/z-earlier':{at:new Date(date+'T09:00:00').getTime()},
   'auditLogs/b-outside':{at:new Date('2027-01-03T08:00:00').getTime()}
  }),client=store(env);
  const options={from:date,to:date,pageSize:1,direction:'asc'};
  const earliest=await client.listAuditLogs(options);
  const later=await client.listAuditLogs({...options,cursor:earliest.cursor});
  const latest=await client.listAuditLogs({...options,direction:'desc'});
  const end=await client.listAuditLogs({...options,cursor:later.cursor});
  assert(earliest.rows[0]?.id==='z-earlier'&&later.rows[0]?.id==='a-later'&&latest.rows[0]?.id==='a-later'&&end.done&&!end.rows.length,'audit ordering, today bounds or cursor are incorrect');
 });
 await test('Feature suggestions are stored trimmed and listed newest first',async()=>{
  const env=backend({}),client=store(env);
  await client.submitFeatureSuggestion({text:'  希望週視圖可篩選教練  ',uid:'editor',email:'coach@example.test'});
  await client.submitFeatureSuggestion({text:'管理員內部建議',uid:'owner',email:'owner@example.test',private:true});
  const saved=[...env.docs.entries()].filter(([path])=>path.startsWith('featureSuggestions/'));
  const publicSaved=saved.find(([,row])=>row.text==='希望週視圖可篩選教練'),privateSaved=saved.find(([,row])=>row.text==='管理員內部建議');
  assert(saved.length===2&&publicSaved?.[1].uid==='editor'&&publicSaved[1].private===false&&privateSaved?.[1].private===true,'suggestion was not stored');
  env.docs.set('featureSuggestions/older',{text:'舊建議',uid:'editor',email:'coach@example.test',private:false,at:new Date('2027-01-01T08:00:00')});
  env.docs.set(publicSaved[0],{...publicSaved[1],at:new Date('2027-01-02T08:00:00')});
  env.docs.delete(privateSaved[0]);
  const rows=await client.listFeatureSuggestions({uid:'owner',seePrivate:true});
  assert(rows.length===2&&rows[0].text==='希望週視圖可篩選教練'&&rows[1].text==='舊建議','suggestions were not listed newest first');
  env.docs.set('featureSuggestions/other',{text:'別人的建議',uid:'other',email:'other@example.test',private:false,at:new Date('2027-01-03T08:00:00')});
  env.docs.set('featureSuggestions/secret',{text:'只有我看得到',uid:'owner',email:'owner@example.test',private:true,at:new Date('2027-01-04T08:00:00')});
  const shared=await client.listFeatureSuggestions({uid:'editor'});
  assert(shared.length===3&&shared.some(row=>row.text==='別人的建議')&&!shared.some(row=>row.text==='只有我看得到'),'member missed public suggestions or saw a private one');
  const ownerRows=await client.listFeatureSuggestions({uid:'owner',seePrivate:true});
  assert(ownerRows.some(row=>row.text==='只有我看得到')&&ownerRows.some(row=>row.text==='別人的建議'),'owner did not see every suggestion');
  await client.deleteFeatureSuggestions([rows[0].id]);
  const left=await client.listFeatureSuggestions({uid:'owner',seePrivate:true});
  assert(left.length===3&&left.some(row=>row.text==='舊建議')&&left.some(row=>row.text==='別人的建議')&&left.some(row=>row.text==='只有我看得到')&&!env.docs.has('featureSuggestions/'+rows[0].id),'suggestion was not deleted');
 });
 await test('Member permissions can be listed, created, updated and deleted cleanly',async()=>{
  const env=backend({
   'schedulerMembers/owner':{canEdit:true,admin:true,label:'站長',email:'owner@example.test'},
   'schedulerMembers/coach1':{canEdit:false,label:'王教練'}
  }),client=store(env);
  const initialList=await client.listMembers();
  assert(initialList.length===2&&initialList[0].uid==='owner'&&initialList[0].admin===true&&initialList[1].uid==='coach1'&&initialList[1].canEdit===false,'members were not listed or sorted');
  await client.saveMemberPermission({uid:'coach1',canEdit:true,admin:false,label:'王教練（主訓）',email:'coach1@example.test'});
  await client.saveMemberPermission({uid:'boss',admin:true,canEdit:false,viewAll:false,label:'主管',email:'boss@example.test'});
  await client.saveMemberPermission({uid:'new-uid',canEdit:false,label:'新助教',email:'ta@example.test'});
  const updated=await client.listMembers();
  const coach=updated.find(m=>m.uid==='coach1'),added=updated.find(m=>m.uid==='new-uid');
  const boss=updated.find(m=>m.uid==='boss');
  assert(updated.length===4&&coach?.canEdit===true&&coach?.viewAll===true&&coach?.label==='王教練（主訓）'&&!('privateSuggestions' in (env.docs.get('schedulerMembers/coach1')||{})),'member update failed');
  assert(boss?.admin===true&&boss?.canEdit===true&&boss?.viewAll===true&&env.docs.get('schedulerMembers/boss')?.canEdit===true,'admin should keep the highest edit and view rights');
  assert(added?.label==='新助教'&&added?.canEdit===false&&added?.admin===false&&added?.viewAll===false&&env.docs.get('schedulerMembers/new-uid')?.member===true&&env.docs.get('schedulerMembers/new-uid')?.viewAll===false,'member creation failed');
  await client.deleteMemberPermission('new-uid');
  await client.deleteMemberPermission('boss');
  const afterDelete=await client.listMembers();
  assert(afterDelete.length===2&&!afterDelete.some(m=>m.uid==='new-uid'||m.uid==='boss'),'member deletion failed');
 });
 await test('First login can join as a read-only member with name and signed-in email',async()=>{
  const env=backend({
   'scheduler/shared':{revision:1,records:fixture()},
   'schedulerMembers/editor':{canEdit:true}
  }),client=store(env);
  let missing=false;
  try{await client.read('newbie')}catch(err){missing=err.code==='not-member'}
  assert(missing,'missing member should ask to join');
  let unnamed=false;
  try{await client.joinAsMember({uid:'newbie',email:'coach@example.test',loginEmail:'coach@example.test',label:'  '})}catch(err){unnamed=err.message.includes('名稱')}
  assert(unnamed&&!env.docs.has('schedulerMembers/newbie'),'missing name should not join');
  let coachName=false;
  try{await client.joinAsMember({uid:'newbie',email:'coach@example.test',loginEmail:'coach@example.test',label:'王教練'})}catch(err){coachName=err.message.includes('名稱')}
  assert(coachName&&!env.docs.has('schedulerMembers/newbie'),'first login should not claim a coach name');
  let rejected=false;
  try{await client.joinAsMember({uid:'newbie',email:'other@example.test',loginEmail:'coach@example.test',label:'訪客'})}catch(err){rejected=err.message.includes('登入帳號')}
  assert(rejected&&!env.docs.has('schedulerMembers/newbie'),'mismatched email should not join');
  const joined=await client.joinAsMember({uid:'newbie',email:'Coach@example.test',loginEmail:'coach@example.test',label:' 訪客 ',requestedLabel:' 李教練 '});
  const saved=env.docs.get('schedulerMembers/newbie');
  assert(joined.canEdit===false&&joined.admin===false&&saved?.member===true&&saved.canEdit===false&&saved.admin===false&&saved.email==='coach@example.test'&&saved.label==='訪客'&&saved.requestedLabel==='李教練','self join did not create a pending guest member');
  const again=await client.joinAsMember({uid:'newbie',email:'coach@example.test',loginEmail:'coach@example.test',label:'訪客',requestedLabel:'王教練'});
  assert(again.email==='coach@example.test'&&env.docs.get('schedulerMembers/newbie').canEdit===false&&env.docs.get('schedulerMembers/newbie').requestedLabel==='李教練','repeat join changed membership');
  const reader=await client.read('newbie');
  assert(reader.editable===false&&reader.admin===false&&reader.viewAll===false&&reader.guest===true&&reader.requestedLabel==='李教練','joined member should stay a pending guest');
  assert(reader.data.records.schedules.length===0&&reader.data.records.coaches.length===0&&reader.data.records.students.length===0,'guest should see no schedule data');
 });
 await test('Join options list only remaining coaches and clear requestedLabel upon admin approval',async()=>{
  const records={
   students:[{id:'s1',name:'Student A',contact:'',notes:''}],
   coaches:[{id:'c1',name:'王教練',specialty:'',notes:''},{id:'c2',name:'李教練',specialty:'',notes:''},{id:'c3',name:'陳教練',specialty:'',notes:''}],
   schedules:[{id:'l1',mode:'personal',participants:[{id:'s1',name:'Student A'}],coachId:'c2',coachName:'李教練',durationMinutes:60,date:'2027-01-31',time:'10:00',notes:''}]
  };
  const env=backend({
   'scheduler/shared':{revision:2,records},
   'schedulerMembers/owner':{canEdit:true,admin:true,label:'王教練',email:'owner@example.test'}
  }),client=store(env);
  const initialOptions=await client.syncJoinOptions(records.coaches.map(c=>c.name));
  assert(JSON.stringify(initialOptions)===JSON.stringify(['李教練','陳教練']),'syncJoinOptions did not exclude taken coach names');
  const fetchedOptions=await client.readJoinOptions();
  assert(JSON.stringify(fetchedOptions)===JSON.stringify(['李教練','陳教練']),'readJoinOptions returned unexpected names');
  await client.joinAsMember({uid:'applicant',email:'li@example.test',loginEmail:'li@example.test',label:'訪客',requestedLabel:'李教練'});
  const pendingList=await client.listMembers();
  const pendingRow=pendingList.find(m=>m.uid==='applicant');
  assert(pendingRow?.label==='訪客'&&pendingRow?.requestedLabel==='李教練','pending applicant missing requestedLabel');
  assert((await client.read('applicant')).data.records.schedules.length===0,'unconfirmed applicant saw lessons');
  await client.saveMemberPermission({uid:'applicant',label:'李教練',email:'li@example.test',canEdit:false,admin:false,viewAll:false});
  const approvedDoc=env.docs.get('schedulerMembers/applicant');
  assert(approvedDoc?.label==='李教練'&&!('requestedLabel' in approvedDoc),'approval did not activate coach label or clear requestedLabel');
  const afterApproval=await client.read('applicant');
  assert(afterApproval.guest===false&&afterApproval.data.records.schedules.length===1&&afterApproval.data.records.schedules[0].coachName==='李教練','approved coach could not see own lessons');
  const remaining=await client.syncJoinOptions(records.coaches.map(c=>c.name));
  assert(JSON.stringify(remaining)===JSON.stringify(['陳教練']),'syncJoinOptions did not remove newly approved coach');
 });
 await test('Read-only members see only their own lessons unless viewAll is granted',async()=>{
  const records={
   students:[{id:'s1',name:'Student A',contact:'a',notes:''},{id:'s2',name:'Student B',contact:'b',notes:''}],
   coaches:[{id:'c1',name:'王教練',specialty:'',notes:''},{id:'c2',name:'李教練',specialty:'',notes:''}],
   schedules:[
    {id:'own',mode:'personal',participants:[{id:'s1',name:'Student A'}],coachId:'c1',coachName:'王教練',durationMinutes:60,date:'2027-01-31',time:'10:00',notes:''},
    {id:'other',mode:'personal',participants:[{id:'s2',name:'Student B'}],coachId:'c2',coachName:'李教練',durationMinutes:60,date:'2027-02-01',time:'11:00',notes:''}
   ]
  };
  const env=backend({
   'scheduler/shared':{revision:7,records},
   'schedulerMembers/editor':{canEdit:true},
   'schedulerMembers/coach1':{canEdit:false,label:'王教練'},
   'schedulerMembers/viewer':{canEdit:false,viewAll:true,label:'櫃台'}
  }),editor=store(env),coach=store(env),viewer=store(env);
  await editor.save('editor',7,records,records);
  const own=await coach.read('coach1');
  assert(own.viewAll===false&&own.data.records.schedules.length===1&&own.data.records.schedules[0].id==='own'&&own.data.records.students.length===1&&own.data.records.students[0].id==='s1'&&own.data.records.coaches.length===1&&own.data.records.coaches[0].name==='王教練','read-only member saw another coach lesson');
  env.reads.length=0;
  const again=await coach.read('coach1');
  assert(again.data.records.schedules.length===1&&!env.reads.some(path=>path.includes('/schedules')),'unchanged own-view polling reread lessons');
  const all=await viewer.read('viewer');
  assert(all.viewAll===true&&all.data.records.schedules.length===2&&all.data.records.students.length===2,'viewAll member missed shared lessons');
  const base=(await editor.read('editor')).data,next=clone(base.records);
  next.schedules=next.schedules.filter(row=>row.id!=='own');
  await editor.save('editor',base.revision,next,base.records);
  const afterDelete=await coach.read('coach1');
  assert(afterDelete.data.records.schedules.length===0,'own-view kept a deleted lesson');
 });
 await test('Guest members see nothing and coach names cannot be reused',async()=>{
  const records={
   students:[{id:'s1',name:'Student A',contact:'a',notes:''}],
   coaches:[{id:'c1',name:'王教練',specialty:'',notes:''}],
   schedules:[{id:'own',mode:'personal',participants:[{id:'s1',name:'Student A'}],coachId:'c1',coachName:'王教練',durationMinutes:60,date:'2027-01-31',time:'10:00',notes:''}]
  };
  const env=backend({
   'scheduler/shared':{revision:3,records},
   'schedulerMembers/owner':{canEdit:true,admin:true,label:'站長'},
   'schedulerMembers/coach1':{canEdit:false,label:'王教練'},
   'schedulerMembers/guest1':{canEdit:true,admin:true,viewAll:true,label:'訪客'}
  }),owner=store(env),guest=store(env);
  const seen=await guest.read('guest1');
  assert(seen.guest===true&&seen.editable===false&&seen.admin===false&&seen.viewAll===false&&seen.data.records.schedules.length===0&&seen.data.records.students.length===0&&seen.data.records.coaches.length===0,'guest saw schedule data');
  let blocked=false;
  try{await guest.save('guest1',3,records,records)}catch(err){blocked=err.code==='permission-denied'}
  assert(blocked,'guest saved schedule data');
  let taken=false;
  try{await owner.saveMemberPermission({uid:'guest1',label:'王教練',canEdit:false})}catch(err){taken=err.message.includes('已經有人使用')}
  assert(taken&&env.docs.get('schedulerMembers/guest1').label==='訪客','duplicate coach name was saved');
  await owner.saveMemberPermission({uid:'guest2',label:'訪客',canEdit:true,admin:true,viewAll:true,email:'guest2@example.test'});
  const saved=env.docs.get('schedulerMembers/guest2');
  assert(saved.label==='訪客'&&saved.canEdit===false&&saved.admin===false&&saved.viewAll===false,'guest kept a higher permission');
 });
 if(realRecords)await test('User backup round-trip preserves every field and ID',async()=>{
  const env=backend(initial(realRecords)),client=store(env);await client.save('editor',7,realRecords,realRecords);
  const migrated=(await client.read('editor')).data.records;
  const normalized=r=>({...r,schedules:[...r.schedules].sort((a,b)=>a.id.localeCompare(b.id))});
  assert(canonical(normalized(migrated))===canonical(normalized(realRecords)),'backup fields lost');
 });
 return results;
}
