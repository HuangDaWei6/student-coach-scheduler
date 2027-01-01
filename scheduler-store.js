// Firestore adapter. UI, JSON backups and offline HTML retain the existing record format.
export function createSchedulerStore(sdk, firestore, {validate, makeId, onMigration=()=>{}, confirmMerge=()=>true}) {
 const root=sdk.doc(firestore,'scheduler','shared');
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
 async function read(uid){
  const member=await sdk.getDocFromServer(sdk.doc(firestore,'schedulerMembers',uid));
  for(let attempt=0;attempt<5;attempt++){
   const meta=metadata(await sdk.getDocFromServer(root));
   if(meta.schemaVersion!==2){
    cache=null;
    return {data:{revision:meta.revision,records:validate(meta.records)},editable:member.data()?.canEdit===true,legacy:true};
   }
   if(typeof meta.generation!=='string'||!Array.isArray(meta.students)||!Array.isArray(meta.coaches))throw Error('共用資料格式無效。');
   const incremental=cache?.uid===uid&&cache.generation===meta.generation&&cache.revision<=meta.revision;
   const rows=incremental?new Map(cache.rows):new Map();
   let fetched=[];
   if(!incremental||cache.revision!==meta.revision){
    const query=incremental?sdk.query(collection(meta.generation),sdk.where('revision','>',cache.revision)):collection(meta.generation);
    fetched=(await sdk.getDocsFromServer(query)).docs;
   }
   if(!incremental||cache.revision!==meta.revision){
    const after=metadata(await sdk.getDocFromServer(root));
    if(after.revision!==meta.revision||after.generation!==meta.generation)continue;
   }
   applyRows(rows,fetched,meta.revision);
   const records=validate({students:meta.students,coaches:meta.coaches,schedules:[...rows.values()].sort((a,b)=>a.id.localeCompare(b.id))});
   cache={uid,generation:meta.generation,revision:meta.revision,rows};
   return {data:{revision:meta.revision,records},editable:member.data()?.canEdit===true,legacy:false};
  }
  throw Error('共用資料正在更新，請稍後再試。');
 }
 async function stage(records,base){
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
   return true;
  });
 }
 async function save(uid,expected,next,baseline,{replace=false}={}){
  const membership=await sdk.getDocFromServer(sdk.doc(firestore,'schedulerMembers',uid));
  if(membership.data()?.canEdit!==true)throw Object.assign(Error('此帳號沒有編輯權限。'),{code:'permission-denied'});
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
   return save(uid,migrated.data.revision,next,baseline,{replace});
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
   if(stageBase.revision!==expected||!await stage(next,stageBase))return null;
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
    return true;
   });
   if(!success)return null;
  }
  // Return merged server data, including edits to OTHER lessons by another editor.
  return (await read(uid)).data;
 }
 return {read,save,reset(){cache=null}};
}
