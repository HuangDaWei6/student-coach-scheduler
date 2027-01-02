// Firestore adapter. UI, JSON backups and offline HTML retain the existing record format.
export function createSchedulerStore(sdk, firestore, {validate, makeId, onMigration=()=>{}, confirmMerge=()=>true}) {
 const root=sdk.doc(firestore,'scheduler','shared');
 const joinOptionsRef=sdk.doc(firestore,'scheduler','joinOptions');
 const empty=()=>({students:[],coaches:[],schedules:[]});
 const copy=value=>JSON.parse(JSON.stringify(value));
 const stable=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 const same=(a,b)=>stable(a)===stable(b);
 const idKey=id=>{
  const bytes=new TextEncoder().encode(id);
  if(!bytes.length||bytes.length>700)throw Error('課程編號過長，未變更原資料。');
  return 'r'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
 };
 const generationRef=g=>sdk.doc(root,'generations',g);
 const collection=g=>sdk.collection(generationRef(g),'schedules');
 const rowRef=(g,id)=>sdk.doc(collection(g),idKey(id));
 let cache=null;
 // Audit chunks share the revision of the successful save they describe.
 const AUDIT_MAX_ITEMS=40,AUDIT_RETENTION_DAYS=730;
 const cut=v=>{const text=String(v??'');return text.length>2000?text.slice(0,2000)+'…（內容過長，已截短）':text};
 const PERSON_FIELDS={students:[['name','姓名'],['contact','聯絡方式'],['notes','備註']],coaches:[['name','姓名'],['specialty','專長'],['hourlyRate','時薪'],['notes','備註']]};
 const LESSON_FIELDS=[['date','日期'],['time','時間'],['durationMinutes','時長(分)'],['courseName','課程名稱'],['coachId','教練編號'],['coachName','教練'],['mode','類型'],['groupType','班別'],['courtCount','場地數量'],['hostedAmount','本堂金額'],['seriesId','系列編號'],['notes','備註']];
 const lessonStudents=r=>r.participants?r.participants.map(p=>p.name+' ['+p.id+']').join('、'):(r.studentName||'')+(r.studentId?' ['+r.studentId+']':'');
 const lessonLabel=r=>[r.date,r.time,r.courseName,r.coachName&&('教練 '+r.coachName),lessonStudents(r)&&('學生 '+lessonStudents(r))].filter(Boolean).join(' ');
 function fieldChanges(fields,a,b,withStudents){
  const out=[];
  for(const [key,name] of fields){const from=a?.[key],to=b?.[key];if(!same(from,to))out.push({f:name,from:cut(from),to:cut(to)})}
  if(withStudents){const from=a&&lessonStudents(a),to=b&&lessonStudents(b);if(from!==to)out.push({f:'學生',from:cut(from),to:cut(to)})}
  return out;
 }
 function buildAudit(baseline,next){
  const raw=[];
  for(const group of ['students','coaches']){
   const t=group==='students'?'student':'coach';
   const oldMap=new Map(baseline[group].map(r=>[r.id,r])),newMap=new Map(next[group].map(r=>[r.id,r]));
   for(const id of new Set([...oldMap.keys(),...newMap.keys()])){
    const a=oldMap.get(id),b=newMap.get(id);
    if(same(a,b))continue;
    const ch=fieldChanges(PERSON_FIELDS[group],a,b);
    raw.push({t,a:!a?'create':!b?'delete':'update',label:cut((b||a).name),id,key:t+id,ch});
   }
  }
  const oldRows=new Map(baseline.schedules.map(r=>[r.id,r])),newRows=new Map(next.schedules.map(r=>[r.id,r]));
  for(const id of new Set([...oldRows.keys(),...newRows.keys()])){
   const a=oldRows.get(id),b=newRows.get(id);
   if(same(a,b))continue;
   const action=!a?'create':!b?'delete':'update';
   const ch=fieldChanges(LESSON_FIELDS,a,b,true);
   const sig=JSON.stringify(action==='update'?ch:ch.filter(c=>c.f!=='日期'));
   const lesson=b||a;
   const slot={date:lesson.date||'',time:lesson.time||'',minutes:lesson.durationMinutes??null,
    name:String(lesson.courseName||lesson.participants?.[0]?.name||lesson.studentName||'').slice(0,120),coach:String(lesson.coachName||'').slice(0,120)};
   raw.push({t:'lesson',a:action,label:cut(lessonLabel(lesson)),id,key:'lesson|'+action+'|'+(lesson.seriesId||id)+'|'+sig,ch,date:lesson.date,slot});
  }
  const groups=new Map(),groupCounts=new Map();
  for(const item of raw){
   const count=groupCounts.get(item.key)||0,key=item.key+'|chunk|'+Math.floor(count/100),g=groups.get(key);
   groupCounts.set(item.key,count+1);
   if(!g)groups.set(key,{...item,n:1,dates:[item.date],ids:[item.id],slots:item.slot?[item.slot]:[]});
   else{g.n++;g.dates.push(item.date);g.ids.push(item.id);if(item.slot)g.slots.push(item.slot)}
  }
  const all=[...groups.values()].map(g=>{
   const item={t:g.t,a:g.a,label:g.label,n:g.n,ch:g.ch,ids:g.ids};
   if(g.slots.length)item.slots=g.slots;
   if(g.n>1){const d=g.dates.filter(Boolean).sort();if(d.length)item.range=d[0]+' ~ '+d[d.length-1]}
   return item;
  });
  const names={student:'學生',coach:'教練',lesson:'課程'},verbs={create:'新增',update:'修改',delete:'刪除'};
  const counts=new Map();
  for(const item of all){const k=verbs[item.a]+names[item.t];counts.set(k,(counts.get(k)||0)+item.n)}
  return {all,summary:[...counts].map(([k,n])=>k+'×'+n).join('、')};
 }
 function auditEntries({email,uid,revision,baseline,next}){
  const {all,summary}=buildAudit(baseline,next);
  const chunks=[];let chunk=[],bytes=0;
  for(const item of all){
   const size=new TextEncoder().encode(JSON.stringify(item)).length;
   if(chunk.length&&(chunk.length>=AUDIT_MAX_ITEMS||bytes+size>240000)){chunks.push(chunk);chunk=[];bytes=0}
   chunk.push(item);bytes+=size;
  }
  if(chunk.length)chunks.push(chunk);
  const expireAt=new Date(Date.now()+AUDIT_RETENTION_DAYS*86400000);
  return chunks.map((items,i)=>({at:sdk.serverTimestamp(),expireAt,uid,email:email||'',revision,summary,items,part:i+1,parts:chunks.length}));
 }
 function writeAudit(tx,context){
  for(const entry of auditEntries(context))tx.set(sdk.doc(firestore,'auditLogs','r'+context.revision+'-'+entry.part),entry);
 }
 async function listAuditLogs({pageSize=50,cursor=null,from='',to='',direction='desc'}={}){
  const cons=[];
  if(from)cons.push(sdk.where('at','>=',new Date(from+'T00:00:00')));
  if(to){const end=new Date(to+'T00:00:00');end.setDate(end.getDate()+1);cons.push(sdk.where('at','<',end))}
  cons.push(sdk.orderBy('at',direction==='asc'?'asc':'desc'));
  if(cursor)cons.push(sdk.startAfter(cursor));
  cons.push(sdk.limit(pageSize));
  const snap=await sdk.getDocsFromServer(sdk.query(sdk.collection(firestore,'auditLogs'),...cons));
  const rows=snap.docs.map(d=>{const v=d.data();return {id:d.id,...v,at:v.at?.toDate?.()||null}});
  return {rows,cursor:snap.docs[snap.docs.length-1]||cursor,done:snap.docs.length<pageSize};
 }
 async function submitFeatureSuggestion({text,uid,email,private:privateSuggestion=false}){
  const clean=String(text||'').trim();
  if(!clean||clean.length>500)throw Error('請輸入 500 字以內的建議。');
  if(!uid)throw Error('請先登入共用排課帳號後再提出建議。');
  await sdk.setDoc(sdk.doc(firestore,'featureSuggestions',makeId()),{
   text:clean,uid,email:email||'',at:sdk.serverTimestamp(),private:privateSuggestion===true
  });
 }
 async function listFeatureSuggestions({uid,seePrivate}={}){
  if(!uid)throw Error('請先登入共用排課帳號後再查看建議。');
  const constraints=seePrivate
   ?[sdk.orderBy('at','desc'),sdk.limit(100)]
   :[sdk.where('private','==',false)];
  const snap=await sdk.getDocsFromServer(sdk.query(sdk.collection(firestore,'featureSuggestions'),...constraints));
  const rows=snap.docs.map(d=>{const v=d.data();return {id:d.id,text:String(v.text||''),email:String(v.email||''),uid:String(v.uid||''),private:v.private===true,at:v.at?.toDate?.()||(v.at instanceof Date?v.at:null)}});
  if(seePrivate)return rows;
  return rows.sort((a,b)=>(b.at?.getTime?.()||0)-(a.at?.getTime?.()||0)).slice(0,100);
 }
 async function deleteFeatureSuggestions(ids){
  const clean=[...new Set((ids||[]).map(id=>String(id||'').trim()).filter(Boolean))];
  if(!clean.length)throw Error('請先勾選要刪除的建議。');
  for(const id of clean)await sdk.deleteDoc(sdk.doc(firestore,'featureSuggestions',id));
 }
 function cleanMemberUid(uid){
  const clean=String(uid||'').trim();
  if(!clean||clean.length>128||clean.includes('/'))throw Error('請輸入有效的成員 UID。');
  return clean;
 }
 async function listMembers(){
  const snap=await sdk.getDocsFromServer(sdk.collection(firestore,'schedulerMembers'));
  return snap.docs.map(d=>{
   const v=d.data()||{};
   const label=String(v.label||'').trim(),guest=label==='訪客';
   const requestedLabel=guest?String(v.requestedLabel||'').trim().slice(0,80):'';
   return {
    uid:d.id,
    canEdit:guest?false:v.admin===true||v.canEdit===true,
    admin:guest?false:v.admin===true,
    viewAll:guest?false:v.admin===true||v.canEdit===true||v.viewAll===true,
    label,
    requestedLabel:requestedLabel==='訪客'?'':requestedLabel,
    email:String(v.email||'')
   };
  }).sort((a,b)=>{
   if(a.admin!==b.admin)return a.admin?-1:1;
   if(a.canEdit!==b.canEdit)return a.canEdit?-1:1;
   return (a.label||a.email||a.uid).localeCompare(b.label||b.email||b.uid,'zh-Hant');
  });
 }
 async function readJoinOptions(){
  const snap=await sdk.getDocFromServer(joinOptionsRef);
  const raw=Array.isArray(snap.data()?.names)?snap.data().names:[];
  return [...new Set(raw.map(name=>String(name||'').trim().slice(0,80)).filter(name=>name&&name!=='訪客'))];
 }
 async function syncJoinOptions(coachNames,members=null){
  const list=members||await listMembers();
  const taken=new Set(list.map(row=>String(row.label||'').trim()).filter(name=>name&&name!=='訪客'));
  const names=[...new Set((coachNames||[]).map(name=>String(name||'').trim().slice(0,80)).filter(name=>name&&name!=='訪客'&&!taken.has(name)))];
  await sdk.setDoc(joinOptionsRef,{names});
  return names;
 }
 async function saveMemberPermission({uid,canEdit=false,admin=false,viewAll=false,label='',email='',requestedLabel=''}={}){
  const cleanUid=cleanMemberUid(uid);
  const name=String(label||'').trim().slice(0,80);
  if(!name)throw Error('請選擇名稱。');
  const guest=name==='訪客';
  if(!guest){
   const members=await listMembers();
   if(members.some(row=>row.uid!==cleanUid&&String(row.label||'').trim()===name))throw Error('這個名稱已經有人使用。');
  }
  const isAdmin=!guest&&admin===true;
  const cleanRequested=guest?String(requestedLabel||'').trim().slice(0,80):'';
  const payload={
   member:true,
   canEdit:isAdmin||(!guest&&canEdit===true),
   admin:isAdmin,
   viewAll:isAdmin||(!guest&&(canEdit===true||viewAll===true)),
   label:name,
   email:String(email||'').trim().slice(0,200),
   ...(cleanRequested&&cleanRequested!=='訪客'?{requestedLabel:cleanRequested}:{})
  };
  await sdk.setDoc(sdk.doc(firestore,'schedulerMembers',cleanUid),payload);
  return {uid:cleanUid,...payload};
 }
 async function deleteMemberPermission(uid){
  const cleanUid=cleanMemberUid(uid);
  await sdk.deleteDoc(sdk.doc(firestore,'schedulerMembers',cleanUid));
 }
 async function joinAsMember({uid,email,loginEmail,label='訪客',requestedLabel=''}={}){
  const cleanUid=cleanMemberUid(uid);
  const typed=String(email||'').trim();
  const signed=String(loginEmail||'').trim();
  const name=String(label||'').trim().slice(0,80);
  const requested=String(requestedLabel||'').trim().slice(0,80);
  if(name!=='訪客')throw Error('請選擇名稱。');
  if(!typed||typed.length>200||!typed.includes('@'))throw Error('請填寫有效的電子郵件。');
  if(!signed||typed.toLowerCase()!==signed.toLowerCase())throw Error('請填寫這個登入帳號的電子郵件。');
  const ref=sdk.doc(firestore,'schedulerMembers',cleanUid);
  const existing=await sdk.getDocFromServer(ref);
  if(existing.exists())return {uid:cleanUid,...(existing.data()||{})};
  const payload={
   member:true,
   canEdit:false,
   admin:false,
   label:name,
   email:signed,
   ...(requested&&requested!=='訪客'?{requestedLabel:requested}:{})
  };
  try{
   await sdk.setDoc(ref,payload);
  }catch(err){
   const again=await sdk.getDocFromServer(ref);
   if(again.exists())return {uid:cleanUid,...(again.data()||{})};
   throw err;
  }
  return {uid:cleanUid,...payload};
 }
 function metadata(snapshot){
  const value=snapshot.data();
  if(!value)return {revision:0,records:empty()};
  if(!Number.isSafeInteger(value.revision)||value.revision<0)throw Error('共用資料版本無效。');
  if(value.schemaVersion!==undefined&&value.schemaVersion!==2)throw Error('請更新程式後再開啟資料。');
  return value;
 }
 function applyRows(rows,docs,revision){
  for(const doc of docs){
   const entry=doc.data();
   if(!Number.isSafeInteger(entry.revision)||entry.revision>revision||typeof entry.deleted!=='boolean'||typeof entry.record?.id!=='string'||doc.id!==idKey(entry.record.id))throw Error('課程文件格式無效。');
   if(entry.deleted)rows.delete(entry.record.id);
   else rows.set(entry.record.id,entry.record);
  }
 }
 function memberAccess(member){
  const data=member.data()||{};
  const label=String(data.label||'').trim();
  if(label==='訪客'){
   const requested=String(data.requestedLabel||'').trim().slice(0,80);
   return {editable:false,admin:false,label,viewAll:false,guest:true,requestedLabel:requested==='訪客'?'':requested};
  }
  const admin=data.admin===true,editable=admin||data.canEdit===true;
  return {editable,admin,label,viewAll:editable||data.viewAll===true,guest:false,requestedLabel:''};
 }
 function scopeRecords(records,access){
  if(access.guest)return empty();
  if(access.viewAll)return records;
  const label=access.label;
  const named=label?records.coaches.filter(row=>String(row.name||'').trim()===label):[];
  const namedIds=new Set(named.map(row=>row.id));
  const schedules=label?records.schedules.filter(row=>String(row.coachName||'').trim()===label||(row.coachId&&namedIds.has(row.coachId))):[];
  const studentIds=new Set(),coachIds=new Set(namedIds);
  for(const row of schedules){
   if(row.coachId)coachIds.add(row.coachId);
   if(Array.isArray(row.participants))for(const person of row.participants){if(person?.id)studentIds.add(person.id)}
   else if(row.studentId)studentIds.add(row.studentId);
  }
  return {students:records.students.filter(row=>studentIds.has(row.id)),coaches:records.coaches.filter(row=>coachIds.has(row.id)),schedules};
 }
 function readResult(revision,records,access,legacy){
  return {data:{revision,records:validate(scopeRecords(records,access))},editable:access.editable,admin:access.admin,viewAll:access.viewAll,label:access.label,guest:access.guest===true,requestedLabel:access.requestedLabel||'',legacy};
 }
 async function read(uid){
  const member=await sdk.getDocFromServer(sdk.doc(firestore,'schedulerMembers',uid));
  if(!member.exists())throw Object.assign(Error('尚未加入共用排課。'),{code:'not-member'});
  const access=memberAccess(member),scope=access.guest?'guest':access.viewAll?'*':access.label;
  if(access.guest){
   cache=null;
   return readResult(0,empty(),access,false);
  }
  for(let attempt=0;attempt<5;attempt++){
   const metaSnap=await sdk.getDocFromServer(root);
   const meta=metadata(metaSnap);
   if(meta.schemaVersion!==2){
    cache=null;
    return readResult(meta.revision,validate(meta.records),access,true);
   }
   if(typeof meta.generation!=='string'||!Array.isArray(meta.students)||!Array.isArray(meta.coaches))throw Error('共用資料格式無效。');
   const incremental=cache?.uid===uid&&cache.generation===meta.generation&&cache.revision<=meta.revision&&cache.scope===scope;
   const unchanged=incremental&&cache.revision===meta.revision;
   const rows=unchanged||(incremental&&access.viewAll)?new Map(cache.rows):new Map();
   let fetched=[];
   if(!unchanged){
    if(access.viewAll){
     const query=incremental?sdk.query(collection(meta.generation),sdk.where('revision','>',cache.revision)):collection(meta.generation);
     fetched=(await sdk.getDocsFromServer(query)).docs;
    }else if(access.label){
     // Tombstones drop coachName, so own-view always reloads the matching live lessons.
     fetched=(await sdk.getDocsFromServer(sdk.query(collection(meta.generation),sdk.where('record.coachName','==',access.label)))).docs;
    }
   }
   if(!unchanged){
    const after=metadata(await sdk.getDocFromServer(root));
    if(after.revision!==meta.revision||after.generation!==meta.generation)continue;
   }
   applyRows(rows,fetched,meta.revision);
   const records=validate({students:meta.students,coaches:meta.coaches,schedules:[...rows.values()].sort((a,b)=>a.id.localeCompare(b.id))});
   cache={uid,generation:meta.generation,revision:meta.revision,rows,scope};
   return readResult(meta.revision,records,access,false);
  }
  throw Error('共用資料正在更新，請稍後再試。');
 }
 async function stage(records,base,audit=null){
  const generation=makeId(),descriptor=generationRef(generation),revision=base.revision+1;
  await sdk.setDoc(descriptor,{ready:false,baseRevision:base.revision});
  for(let offset=0;offset<records.schedules.length;offset+=200){
   const batch=sdk.writeBatch(firestore);
   for(const row of records.schedules.slice(offset,offset+200))batch.set(rowRef(generation,row.id),{revision,deleted:false,record:row});
   await batch.commit();
   onMigration(Math.min(offset+200,records.schedules.length),records.schedules.length);
  }
  // Do not publish a pointer until every staged record has been re-read and compared.
  const verified=new Map();applyRows(verified,(await sdk.getDocsFromServer(collection(generation))).docs,revision);
  if(verified.size!==records.schedules.length||records.schedules.some(row=>!same(verified.get(row.id),row)))throw Error('轉換核對失敗，原資料仍保留。');
  return sdk.runTransaction(firestore,async tx=>{
   const current=metadata(await tx.get(root));
   if(current.revision!==base.revision||current.generation!==base.generation)return false;
   if(current.schemaVersion!==2){
    const archived=sdk.doc(firestore,'scheduler','legacy');
    const previous=await tx.get(archived);
    if(previous.exists()&&!same(previous.data(),current))throw Error('既有封存與來源不同，已停止轉換。');
    if(!previous.exists())tx.set(archived,current);
   }
   tx.set(descriptor,{ready:true,baseRevision:base.revision,count:records.schedules.length});
   tx.set(root,{schemaVersion:2,revision,generation,students:records.students,coaches:records.coaches});
   if(audit)writeAudit(tx,{...audit,revision,next:records});
   return true;
  });
 }
 async function save(uid,expected,next,baseline,options={}){
  const {replace=false,email=''}=options;
  const membership=await sdk.getDocFromServer(sdk.doc(firestore,'schedulerMembers',uid));
  if(String(membership.data()?.label||'').trim()==='訪客'||(membership.data()?.canEdit!==true&&membership.data()?.admin!==true))throw Object.assign(Error('此帳號沒有編輯權限。'),{code:'permission-denied'});
  next=validate(copy(next));baseline=validate(copy(baseline));
  let before=metadata(await sdk.getDocFromServer(root));
  if(before.schemaVersion!==2){
   if(before.revision!==expected)return null;
   // The immutable legacy archive includes the complete ORIGINAL records, before this edit.
   try{
    if(!await stage(validate(before.records),before))return null;
   }catch(err){
    if(err.code==='permission-denied')throw Object.assign(Error('請先發布新版 Firestore 規則，原資料與輸入皆未移除。'),{code:'storage-upgrade-required',cause:err});
    throw err;
   }
   cache=null;
   const migrated=await read(uid);
   return save(uid,migrated.data.revision,next,baseline,options);
  }
  const oldRows=new Map(baseline.schedules.map(row=>[row.id,row]));
  const newRows=new Map(next.schedules.map(row=>[row.id,row]));
  const changed=[...new Set([...oldRows.keys(),...newRows.keys()])].filter(id=>!same(oldRows.get(id),newRows.get(id)));
  const rosterChanged=['students','coaches'].filter(key=>!same(baseline[key],next[key]));
  if(replace||changed.length>350){
   const latest=await read(uid);
   // Full restores/large series edits must not overwrite concurrent changes.
   if(latest.data.revision!==expected)return null;
   const stageBase=metadata(await sdk.getDocFromServer(root));
   if(stageBase.revision!==expected||!await stage(next,stageBase,{email,uid,baseline:latest.data.records}))return null;
  }else{
   if(before.revision!==expected){
    const latest=await read(uid);
    before=metadata(await sdk.getDocFromServer(root));
    if(before.revision!==latest.data.revision)return null;
    const mergedRows=new Map(latest.data.records.schedules.map(row=>[row.id,row]));
    for(const id of changed){if(newRows.has(id))mergedRows.set(id,newRows.get(id));else mergedRows.delete(id)}
    const merged={...latest.data.records,schedules:[...mergedRows.values()]};
    for(const key of rosterChanged)merged[key]=next[key];
    if(!await confirmMerge(changed.map(id=>newRows.get(id)).filter(Boolean),merged,next))return null;
   }
   const success=await sdk.runTransaction(firestore,async tx=>{
    const meta=metadata(await tx.get(root));
    if(meta.schemaVersion!==2||meta.generation!==before.generation||meta.revision!==before.revision)return false;
    const snapshots=[];
    for(const id of changed)snapshots.push(await tx.get(rowRef(meta.generation,id)));
    for(let i=0;i<changed.length;i++){
     const entry=snapshots[i].data();
     const current=entry&&!entry.deleted?entry.record:undefined;
     if(!same(current,oldRows.get(changed[i])))return false;
    }
    for(const key of rosterChanged)if(!same(meta[key],baseline[key]))return false;
    if(!changed.length&&!rosterChanged.length)return true;
    const revision=meta.revision+1;
    for(const id of changed)tx.set(rowRef(meta.generation,id),{revision,deleted:!newRows.has(id),record:newRows.get(id)||{id}});
    const updated={...meta,revision};
    for(const key of rosterChanged)updated[key]=next[key];
    tx.set(root,updated);
    // Same transaction as the data: a change is never saved without its log.
    writeAudit(tx,{email,uid,revision,baseline,next});
    return true;
   });
   if(!success)return null;
  }
  // Return merged server data, including edits to OTHER lessons by another editor.
  return (await read(uid)).data;
 }
 return {read,save,listAuditLogs,submitFeatureSuggestion,listFeatureSuggestions,deleteFeatureSuggestions,listMembers,readJoinOptions,syncJoinOptions,saveMemberPermission,deleteMemberPermission,joinAsMember,reset(){cache=null}};
}
