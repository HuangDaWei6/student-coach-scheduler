/* Browser regression tests. Loaded only by scheduler.html, never by the app. */
(async()=>{
 const results=[];
 const assert=(value,message)=>{if(!value)throw Error(message)};
 const settle=()=>new Promise(resolve=>setTimeout(resolve,0));
 const fixture=()=>({students:[{id:'s1',name:'測試學生甲',contact:'',notes:''},{id:'s2',name:'測試學生乙',contact:'',notes:''}],coaches:[{id:'c1',name:'測試教練甲',specialty:'',notes:'',hourlyRate:500},{id:'c2',name:'測試教練乙',specialty:'',notes:'',hourlyRate:600}],schedules:[]});
 const lesson=(id,patch={})=>({id,mode:'personal',participants:[{id:'s1',name:'測試學生甲'}],coachId:'c1',coachName:'測試教練甲',date:addDaysIso(today(),1),time:'10:00',durationMinutes:60,notes:'',...patch});
 let prompts=[];
 function reset(){
  cloud=null;cloudUser=null;cloudRevision=null;cloudRead=null;cloudOutdated=false;cloudCanEdit=false;cloudAdmin=false;cloudViewAll=false;cloudGuest=false;auditState=null;
  if($('cloudJoin')){$('cloudJoin').hidden=true;$('cloudJoin').reset();$('cloudAccount').hidden=true;$('cloudStatus').hidden=true;$('cloudStatus').textContent=''}
  sessionOnly=true;saving=false;sideDrafts.clear();delete $('side').dataset.draftKey;$('side').replaceChildren();
  closeModal();db=fixture();tab='overview';groupMode=false;createScheduleType='';resetGroupCampState();
  sideFormOpen={students:false,coaches:false};filters={student:'',coach:'',date:''};
  calendarView='month';calendarDate=today();calendarFullscreen=false;dayShowIdleCoaches=false;
  clearCalendarDrag();calendarDragSuppressClickUntil=0;
  selectedCalendarLessonId='';expandedWeekCluster='';clearLessonMoveDrag();lessonMoveSuppressClickUntil=0;
  lessonPressId='';lessonPressWasSelected=false;undoStack=[];undoApplying=false;
  aiDraft='';aiMessages=[];aiModelOverride='';aiPanelExpanded=false;prompts=[];window.confirm=message=>{prompts.push(message);return true};
  $('workspace').hidden=false;render();
 }
 async function test(name,fn){
  try{reset();await fn();results.push('PASS '+name)}catch(err){results.push('FAIL '+name+'：'+err.message)}
 }
 const click=act=>{const button=document.querySelector('[data-act="'+act+'"]');assert(button,'找不到按鈕 '+act);button.click()};
 const type=(control,value)=>{control.value=value;control.dispatchEvent(new Event('input',{bubbles:true}))};
 function edit(item){openModal('測試編輯',makeForm('schedules',item));const form=$('dialogBody').querySelector('form');form.dataset.baseRecord=JSON.stringify(item);return form}
 await test('教練開團可無學生排多週，並可整批取消開團',async()=>{
  db.students=[];
  const date=addDaysIso(today(),7),side=()=>$('side').querySelector('form');
  createScheduleType='group';
  renderScheduleCreateForm(false,{date,time:'10:00',repeatWeeks:2,courseName:'雙打練習',coachId:'c1'});
  let form=side();
  assert(form.elements.courtCount.disabled&&form.querySelector('[data-hosted-courts]').hidden,'一般團課不應顯示場地');
  assert(form.elements.hostedAmount.disabled,'一般團課不應顯示開團金額');
  form.elements.coachHosted.click();
  assert(!form.elements.courtCount.disabled&&form.elements.courtCount.value==='1','開團應預設 1 面');
  assert(!form.elements.hostedAmount.disabled&&!form.elements.hostedAmount.required,'開團金額應可稍後補填');
  for(const invalid of ['','0','1.5','9007199254740992']){
   type(form.elements.courtCount,invalid);form.requestSubmit();await settle();
   assert(db.schedules.length===0,'無效場地數被接受：'+invalid);
  }
  type(form.elements.courtCount,'3');
  type(form.elements.hostedAmount,'420');
  form.querySelector('[data-pattern="camp"]').click();form=side();
  assert(form.elements.coachHosted.checked&&form.elements.courtCount.value==='3'&&form.elements.hostedAmount.value==='420','切換育樂營不應清掉開團資訊');
  form.querySelector('[data-pattern="regular"]').click();form=side();
  type(form.elements.repeatWeeks,'2');
  saveUpdateDrafts();
  assert(restoreUpdateDrafts(),'草稿還原失敗');form=side();
  assert(!form.querySelector('[data-hosted-courts]').hidden&&form.elements.courtCount.value==='3'&&form.elements.hostedAmount.value==='420','還原草稿遺失場地數或金額');
  assert(form.querySelector('[data-hosted-courts] small').textContent.includes('各堂都會套用'),'連排說明應改為各堂套用金額');
  form.requestSubmit();await settle();
  assert(db.schedules.length===2&&db.schedules.every(s=>s.groupType==='regular'&&s.courtCount===3&&!s.participants.length),'沒有學生名單的多週開團儲存失敗');
  assert(db.schedules.every(s=>s.hostedAmount===420),'多週新增的金額應套用到每一堂');
  assert(db.schedules[1].date===addDaysIso(date,7),'場地數不應增加課堂或改變每週日期');
  assert(readBackup(JSON.stringify(db)).schedules.every(s=>s.courtCount===3),'備份還原遺失場地數');
  const legacy=fixture();legacy.schedules=[lesson('legacy')];
  assert(!Object.hasOwn(validate(legacy).schedules[0],'courtCount'),'舊課程不應被標成開團');
  legacy.schedules[0].courtCount=3;
  let rejected=false;try{validate(legacy)}catch{rejected=true}
  assert(rejected,'個教課不應帶入場地數');
  form=edit(db.schedules[0]);form.elements.coachHosted.click();
  form.requestSubmit();await settle();await modalAction('all');
  assert(db.schedules.every(s=>!Object.hasOwn(s,'courtCount')),'整批取消開團未移除場地數');
 });
 await test('開團金額可逐堂補填或清空，批次修改不覆蓋其他堂',async()=>{
  const date=addDaysIso(today(),7),range=weeklyClasses(lesson('paid',{
   date,mode:'group',groupType:'regular',courtCount:2,hostedAmount:850
  }),2);
  delete range[1].hostedAmount;
  db.schedules=range;
  let form=edit(range[1]);
  assert(form.elements.hostedAmount.value==='','其他日期的金額不能自動帶入');
  for(const invalid of ['-1','1.001','100000000']){
   type(form.elements.hostedAmount,invalid);form.requestSubmit();await settle();
   assert(db.schedules[1].hostedAmount===undefined,'無效金額被接受：'+invalid);
  }
  type(form.elements.hostedAmount,'0');form.requestSubmit();await settle();
  assert(!$('seriesEdit')&&db.schedules[1].hostedAmount===0&&db.schedules[0].hostedAmount===850,'只補本堂金額應直接儲存，0 元不能當成空白');
  form=edit(db.schedules[0]);
  assert(!form.textContent.includes('金額只會更新這一堂'),'編輯表單不應出現金額範圍說明');
  type(form.elements.hostedAmount,'1250.5');type(form.elements.notes,'批次備註');type(form.elements.repeatWeeks,'3');
  form.requestSubmit();await settle();
  assert($('seriesEdit')&&!$('seriesEdit').textContent.includes('金額只會更新這一堂'),'批次確認不應再提示金額只更新這一堂');
  await modalAction('all');
  assert(db.schedules.length===3&&db.schedules.every(s=>s.notes==='批次備註'),'批次更新或延長失敗');
  assert(db.schedules[0].hostedAmount===1250.5&&db.schedules[1].hostedAmount===0&&db.schedules[2].hostedAmount===1250.5,'金額不應覆蓋其他堂，但延長的新堂應套用表單金額');
  assert(readBackup(JSON.stringify(db)).schedules[0].hostedAmount===1250.5,'資料備份遺失金額');
  form=edit(db.schedules[0]);form.elements.coachHosted.click();form.requestSubmit();await settle();await modalAction('all');
  assert(db.schedules[0].hostedAmount===1250.5&&db.schedules[1].hostedAmount===0,'改成一般團課不應刪除已記錄金額');
  form=edit(db.schedules[0]);form.elements.coachHosted.click();type(form.elements.hostedAmount,'');
  form.requestSubmit();await settle();await modalAction('single');
  assert(db.schedules[0].hostedAmount===undefined&&db.schedules[1].hostedAmount===0,'只有編輯中的這堂可以清除金額');
 });
 await test('教練開團可用育樂營，行事曆各檢視都用「零」且保留兩種班別',async()=>{
  db.students=[];
  const date=defaultCampMonday(addDaysIso(today(),7));
  createScheduleType='group';createGroupPattern='camp';
  const form=renderScheduleCreateForm(true,{date,campEndDate:addDaysIso(date,1),time:'10:00',courseName:'特訓',coachId:'c1',coachHosted:true,courtCount:2,hostedAmount:500});
  assert(!form.querySelector('[type=submit]').disabled,'無全站學生名單不應擋住開團育樂營');
  form.requestSubmit();await settle();
  const [a,b]=db.schedules;
  assert(db.schedules.length===2&&[a,b].every(s=>isCampClass(s)&&s.courtCount===2),'育樂營場地數未套用到每天');
  assert(a.hostedAmount===500&&b.hostedAmount===500,'育樂營新增的金額應套用到每一堂');
  assert(lessonKind(a)==='camp'&&calendarKind(a)==='hosted','行事曆類別不能改動原有班別');
  const group=lesson('ordinary',{date,mode:'group',groupType:'regular',coachId:'c2',coachName:'測試教練乙'});
  db.schedules.push(group);
  const colors=coachColors(),day=new Date(date+'T12:00:00'),period={first:day,last:day};
  const root=document.createElement('div');
  document.body.append(root);
  try{
   for(const view of ['month','week','day','list']){
    calendarView=view;
    root.innerHTML=view==='list'?list(db.schedules):calendar(db.schedules,period,true,colors);
    const badges=[...root.querySelectorAll('.hosted')];
    assert(badges.some(badge=>badge.textContent==='零'),view+' 缺少「零」標籤');
    assert(!badges.some(badge=>badge.textContent==='場'),view+' 仍用舊標籤');
    const hosted=badges.find(badge=>badge.textContent==='零');
    const paint=getComputedStyle(hosted);
    assert(paint.backgroundColor==='rgb(243, 209, 138)'&&paint.color==='rgb(107, 63, 8)',view+' 零標籤不是杏黃');
    assert(root.innerHTML.includes('2 面場地'),view+' 缺少場地數');
    if(view!=='list')assert(root.textContent.includes('團'),view+' 未保留一般團課標籤');
   }
  }finally{root.remove()}
  root.innerHTML=detailLessonCard(a,colors,new Date(),today(),true);
  const amount=root.querySelector('[data-hosted-amount]');
  assert(root.textContent.includes('教練開團')&&root.textContent.includes('2 面場地'),'課程明細缺少完整名稱或場地數');
  assert(amount&&amount.value==='500','課程明細應顯示可填的開團金額');
  openScheduleDetailModal({kind:'lesson',id:b.id,onlySelected:true});
  const live=$('dialogBody').querySelector('[data-hosted-amount]');
  assert(live&&live.value==='500','開啟明細後應可看到金額');
  type(live,'880');
  live.dispatchEvent(new Event('change',{bubbles:true}));
  await settle();
  assert(db.schedules.find(s=>s.id===b.id).hostedAmount===880&&db.schedules.find(s=>s.id===a.id).hostedAmount===500,'明細填金額只能改這一堂');
  type(live,'');
  live.dispatchEvent(new Event('change',{bubbles:true}));
  await settle();
  assert(db.schedules.find(s=>s.id===b.id).hostedAmount===undefined,'明細應可清空金額');
  closeModal();
 });
 await test('AI 模型只在目前頁面生效，切換後沿用對話',async()=>{
  const saved=localStorage.getItem(AI_PREFERENCES_KEY),fetchBefore=window.fetch;
  const legacy=JSON.stringify({model:'gpt-6-luna',workerUrl:'https://local-proxy.example'});
  const form=()=>document.querySelector('[data-ai-proxy-form]');
  const model=()=>form().elements.namedItem('model');
  const select=value=>{
   model().value=value;
   model().dispatchEvent(new Event('change',{bubbles:true}));
  };
  const requests=[];
  const respond=data=>({ok:true,status:200,json:async()=>data});
  try{
   localStorage.setItem(AI_PREFERENCES_KEY,legacy);
   const initial=getAiConfig().model;
   assert(initial==='gemini-3.5-flash-lite','載入後不應沿用先前儲存的模型');
   assert(getAiConfig().localUrl==='https://local-proxy.example','本機代理網址應保留');
   openAiProxyModal();
   assert(form().elements.namedItem('workerUrl').readOnly,'共用代理網址不應可編輯');
   assert(model().value===''&&[...model().options].some(o=>o.value==='@cf/openai/gpt-oss-20b'),'缺少網站預設或 Workers AI 選項');
   select('gemini-3.5-flash-lite');
   window.fetch=async(url,params)=>{
    if(url.endsWith('/health'))return respond({ok:true,providers:{gemini:true,openai:false,workersAi:true}});
    const body=JSON.parse(params.body);
    requests.push(body);
    if(requests.length===1){
     openAiProxyModal();
     select('gpt-6-luna');
     form().requestSubmit();
     return respond({model:body.model,candidates:[{content:{parts:[
      {functionCall:{name:'query_schedules',args:{pendingOnly:true}}}
     ]}}]});
    }
    return respond({model:body.model,candidates:[{content:{parts:[{text:'沒有待確認課程。'}]}}]});
   };
   click('testAiProxy');await settle();
   assert($('aiProxyTestResult').textContent.includes('gemini-3.5-flash-lite'),'測試沒有使用尚未儲存的選項：'+$('aiProxyTestResult').textContent);
   assert(getAiConfig().modelOverride==='','測試不應儲存選項');
   form().requestSubmit();
   openAiProxyModal();
   assert(model().value==='gemini-3.5-flash-lite','重新開啟沒有保留模型');
   closeModal();
   cloud={getIdToken:async()=> 'mock-token'};cloudUser='ai-test';
   await askAi('列出待確認課程');
   await askAi('還有其他課程嗎？');
   assert(requests.map(body=>body.model).join()===[
    'gemini-3.5-flash-lite','gemini-3.5-flash-lite','gpt-6-luna'
   ].join(),'同一問題中途換模型，或下一問未切換');
   assert(requests[2].contents.some(content=>content.parts[0].text==='沒有待確認課程。'),'切換後沒有沿用對話');
   openAiProxyModal();
   select('@cf/openai/gpt-oss-20b');
   click('testAiProxy');await settle();
   assert($('aiProxyTestResult').textContent.includes('Workers AI 綁定已就緒'),'測試沒有檢查 Workers AI 綁定');
   form().requestSubmit();
   assert($('aiAssistant').querySelector('.aiModelSuffix').textContent.trim()==='· gpt-oss-20b（Cloudflare）','狀態標籤應顯示模型名稱而非 API ID');
   await askAi('還有別的嗎？');
   assert(requests[3].model==='@cf/openai/gpt-oss-20b','送出的請求未使用 gpt-oss-20b');
   assert(localStorage.getItem(AI_PREFERENCES_KEY)===legacy,'切換模型不應寫入瀏覽器儲存');
   openAiProxyModal();
   select('');
   form().requestSubmit();
   assert(getAiConfig().model===initial,'無法恢復網站預設');
  }finally{
   window.fetch=fetchBefore;
   if(saved===null)localStorage.removeItem(AI_PREFERENCES_KEY);
   else localStorage.setItem(AI_PREFERENCES_KEY,saved);
  }
 });
 await test('AI follow-up deletes only the eight lessons from the previous pending query',async()=>{
  const pending=Array.from({length:8},(_,i)=>lesson('pending-'+i,{
   date:addDaysIso(today(),i-3),coachId:'',coachName:'',
   ...(i>=3?{mode:'group',groupType:'camp',seriesId:'camp'}:{})
  }));
  const assigned=lesson('assigned',{mode:'group',groupType:'camp',seriesId:'camp'});
  db.schedules=[...pending,assigned];
  const proxy=callAiProxy;
  const calls=[
   {functionCall:{name:'query_schedules',args:{pendingOnly:true}}},
   {text:'查到 8 堂待確認課程。'}
  ];
  try{
   cloud={};cloudUser='ai-test';cloudCanEdit=true;
   callAiProxy=async()=>({candidates:[{content:{parts:[calls.shift()||{text:'不應重新查詢'}]}}]});
   await askAi('找出含有待確認的課程');
   assert(aiMessages[1].scheduleQuery?.targets.length===8,'query targets were not saved');
   db.schedules.push(lesson('new-pending',{coachId:'',coachName:''}));
   callAiProxy=async()=>{throw Error('不應再次呼叫模型')};
   await askAi('將其刪除');
   const card=aiMessages[3].drafts?.[0];
   assert(card?.candidates.map(c=>c.lessonId).join()===pending.map(s=>s.id).join(),'card changed the query scope');
   const confirm=document.querySelector('[data-act="aiConfirmDeleteDraft"][data-scope="query"]');
   assert(confirm?.textContent==='確認刪除 8 堂','batch confirmation is missing');
   assert(db.schedules.length===10,'records deleted before confirmation');
   let savedEmail;
   cloudRevision=1;
   cloud={email:()=> 'editor@example.test',save:async(expected,records,baseline,options)=>{
    savedEmail=options.email;
    return {revision:expected+1,records};
   }};
   confirm.click();await settle();
   assert(savedEmail==='editor@example.test','AI 刪除未透過登入帳號送出雲端儲存');
   assert(card.status==='deleted'&&card.deletedCount===8,'batch was not deleted');
   assert(db.schedules.map(s=>s.id).join()==='assigned,new-pending','unqueried lessons were deleted');
  }finally{callAiProxy=proxy}
 });
 await test('AI follow-up refuses missing, truncated and changed query results',async()=>{
  const pending=lesson('pending',{coachId:'',coachName:''});
  const other=lesson('other',{coachId:'',coachName:''});
  db.schedules=[pending,other];
  const drafts=[],context={queries:[]};
  const prepare=()=>executeAiTool('prepare_delete_schedule_draft',{previousQuery:true},drafts,'',context);
  assert(!prepare().ok&&!drafts.length,'missing query should not show a card');
  executeAiTool('query_schedules',{pendingOnly:true,limit:1},null,'',context);
  context.previousQuery=context.queries[0];
  assert(!prepare().ok&&!drafts.length,'truncated query should not show a card');
  executeAiTool('query_schedules',{pendingOnly:true},null,'',context);
  context.previousQuery=context.queries[1];
  assert(prepare().ok,'complete query did not show a card');
  aiMessages=[{role:'assistant',drafts}];
  pending.coachId='c1';
  await confirmAiDeleteDraft(0,drafts[0].id,'query');
  assert(drafts[0].status==='stale'&&db.schedules.length===2,'changed batch was partially deleted');
  assert(!prepare().ok&&drafts.length===1,'changed query still generated a draft');
 });
 await test('Auto-save restores forms without carrying over the AI chat or submitting records',()=>{
  cloudUser='draft-test';const original=JSON.stringify(db);
  click('selectCreateMode');const side=$('side').querySelector('form');
  type(side.elements.notes,'unfinished');addParticipant(side,db.students[0]);
  click('students');click('openSideForm');type($('side').querySelector('[name="name"]'),'new student');
  const item=lesson('editing');db.schedules=[item];const modal=edit(item);type(modal.elements.notes,'edit draft');
  aiDraft='unsent';aiMessages=[{role:'assistant',drafts:[{id:'pending',status:'pending'}]}];
  saveUpdateDrafts();const key=updateDraftKey();assert(sessionStorage.getItem(key),'missing backup');
  const backup=JSON.parse(sessionStorage.getItem(key));
  assert(!('aiMessages' in backup)&&!('aiDraft' in backup),'AI chat was saved in the update backup');
  sessionStorage.setItem(key,JSON.stringify({...backup,aiDraft,aiMessages,aiPanelExpanded:true}));
  reset();cloudUser='draft-test';db.schedules=[item];
  assert(restoreUpdateDrafts(),'nothing restored');
  assert($('side').querySelector('[name="name"]').value==='new student','active form lost');
  assert($('dialogBody').querySelector('[name="notes"]').value==='edit draft','modal lost');
  assert(!aiDraft&&!aiMessages.length&&!aiPanelExpanded,'legacy AI chat was restored');
  closeModal();click('overview');const restored=$('side').querySelector('form');
  assert(restored.elements.notes.value==='unfinished','hidden draft lost');
  assert(new FormData(restored).get('participantId')==='s1','student lost');
  assert(hasUnsavedInput(),'restored draft not marked unsaved');
  assert(db.students.length===2&&db.schedules.length===1,'draft was submitted');
  assert(!sessionStorage.getItem(key),'backup not consumed');
 });
 await test('Draft backup is scoped to account and preserves camp selections and bulk text',()=>{
  cloudUser='camp-owner';createScheduleType='group';createGroupPattern='camp';render();
  let form=$('side').querySelector('form');const day=form.elements.date.value;
  campDateOverrides.set(day,false);type(form.elements.notes,'camp draft');
  openModal('bulk','<form data-bulk-students><textarea name="names"></textarea></form>');
  type($('dialogBody').querySelector('textarea'),'One\nTwo');saveUpdateDrafts();
  reset();cloudUser='someone-else';assert(!restoreUpdateDrafts(),'cross-account restore');
  cloudUser='camp-owner';assert(restoreUpdateDrafts(),'owner draft missing');
  assert(campDateOverrides.get(day)===false,'camp selection lost');
  assert($('dialogBody').querySelector('textarea').value==='One\nTwo','bulk text lost');
 });
 await test('Version update skips confirmation and pauses safely if draft storage fails',async()=>{
  cloudUser='update-test';cloudCanEdit=true;cloudRevision=1;
  cloud={read:async()=>({data:{revision:1,records:fixture()},editable:true})};
  click('selectCreateMode');type($('side').querySelector('[name="notes"]'),'keep');
  const oldCheck=checkAppUpdate,oldReload=reloadLatestApp,oldSet=Storage.prototype.setItem;
  let reloads=0;
  try{
   checkAppUpdate=async()=>({hasUpdate:true,hash:'new'});
   reloadLatestApp=()=>{saveUpdateDrafts();reloads++;return true};
   window.confirm=()=>{throw Error('unexpected confirmation')};
   await refreshCloud(true,true,true);assert(reloads===1,'not updated');
   assert(sessionStorage.getItem(updateDraftKey()),'not saved before update');
   reloadLatestApp=oldReload;Storage.prototype.setItem=()=>{throw Error('full')};
   await refreshCloud(true,true,true);
   assert(!appReloading&&$('side').querySelector('[name="notes"]').value==='keep','storage failure lost draft');
   assert(!$('workspace').inert&&!$('cloudRefresh').disabled,'workspace stayed disabled');
  }finally{checkAppUpdate=oldCheck;reloadLatestApp=oldReload;Storage.prototype.setItem=oldSet;appReloading=false;sessionStorage.removeItem(updateDraftKey())}
 });
 await test('Only actual changes warn; search and reverted input stay clean',()=>{
  assert(!hasCloudDraft(),'initial');click('selectCreateMode');
  let form=$('side').querySelector('form');assert(!hasCloudDraft(),'mode');
  type(form.querySelector('[data-participant-search]'),'search');assert(!hasUnsavedInput(),'search');
  type(form.elements.notes,'draft');assert(hasUnsavedInput(),'notes');
  type(form.elements.notes,'');assert(!hasUnsavedInput(),'reverted notes');
  addParticipant(form,db.students[0]);assert(hasUnsavedInput(),'participant');
  form.querySelector('[data-act="removeParticipant"]').click();assert(!hasUnsavedInput(),'removed participant');
  createScheduleType='group';createGroupPattern='camp';render();
  form=$('side').querySelector('form');assert(!hasUnsavedInput(),'default camp');
  campDateOverrides.set(form.elements.date.value,false);assert(hasUnsavedInput(),'camp date');
  campDateOverrides.set(form.elements.date.value,true);assert(!hasUnsavedInput(),'reverted camp date');
 });
 await test('Unchanged edit dialogs and reverted fields do not warn',()=>{
  const target=lesson('a');db.schedules=[target];const form=edit(target);
  assert(!hasCloudDraft(),'open dialog');type(form.elements.notes,'changed');assert(hasCloudDraft(),'edit');
  type(form.elements.notes,'');assert(!hasCloudDraft(),'reverted notes');
  form.elements.time.value='11:00';assert(hasCloudDraft(),'time');
  form.elements.time.value=target.time;assert(!hasCloudDraft(),'reverted time');
  requestCloseModal();assert(prompts.length===0,'close prompt');
 });
 await test('Real drafts survive mode and tab changes; bulk and AI drafts warn',()=>{
  click('selectCreateMode');type($('side').querySelector('[name="notes"]'),'keep');
  document.querySelector('[data-mode="group"]').click();assert(hasUnsavedInput(),'mode draft');
  click('students');assert(hasUnsavedInput(),'tab draft');sideDrafts.clear();
  click('bulkAddStudents');const form=$('dialogBody').querySelector('form');
  assert(!hasCloudDraft(),'empty bulk');type(form.elements.names,'new student');assert(hasCloudDraft(),'bulk');
  type(form.elements.names,'');assert(!hasCloudDraft(),'cleared bulk');closeModal();
  aiDraft='draft';assert(hasUnsavedInput(),'AI input');aiDraft='';
  aiMessages=[{drafts:[{status:'pending'}]}];assert(hasUnsavedInput(),'AI pending');
 });
 await test('教練、學生重疊分別提醒；相接時段不撞課',()=>{
  const a=lesson('a'),b=lesson('b',{time:'10:30'});
  assert(findDraftConflicts([b],[a]).length===2,'應分別提醒教練與學生');
  assert(findDraftConflicts([lesson('c',{time:'11:00'})],[a]).length===0,'結束時間等於開始時間不應撞課');
  assert(findDraftConflicts([a],[a]).length===0,'編輯不可與自己撞課');
  assert(findDraftConflicts([a,b],[]).length===2,'整批新增需互相比對且不重複');
 });
 await test('跨午夜課程仍可偵測隔日重疊',()=>{
  const a=lesson('a',{time:'23:30',durationMinutes:480});
  const b=lesson('b',{date:addDaysIso(a.date,1),time:'07:00'});
  assert(findDraftConflicts([b],[a]).length===2,'跨日期重疊未偵測');
 });
 await test('撞課取消不寫入，確認後仍可儲存',async()=>{
  db.schedules=[lesson('a')];const next={...db,schedules:[...db.schedules,lesson('b')]};
  window.confirm=message=>{prompts.push(message);return false};
  assert(!await commit(next),'取消後不應成功');assert(db.schedules.length===1,'取消後不應新增');
  window.confirm=()=>true;assert(await commit(next),'確認後應成功');assert(db.schedules.length===2,'確認後未新增');
  assert(prompts[0].includes('仍要儲存'),'缺少確認文字');
 });
 await test('只改備註不重複警告既有撞課',async()=>{
  db.schedules=[lesson('a'),lesson('b')];
  assert(await commit({...db,schedules:db.schedules.map(s=>s.id==='a'?{...s,notes:'補記'}:s)}),'備註儲存失敗');
  assert(prompts.length===0,'只改備註不應再警告');
 });
 await test('昨天的課程修改備註及教練前會跳出過往日期詢問',async()=>{
  const old=lesson('old',{date:addDaysIso(today(),-1)});db.schedules=[old];
  const form=edit(old);assert(form.checkValidity(),'舊日期或舊時間被表單擋住');
  assert(!form.elements.time.selectedOptions[0].disabled,'原時間仍停用');
  type(form.elements.notes,'已完成補記');form.elements.coachId.value='c2';
  let accept=false;window.confirm=msg=>{prompts.push(msg);return accept};
  form.requestSubmit();await settle();
  assert(prompts.length===1&&prompts[0]==='所選日期或時間已經過去，是否仍要加入課程？','修改過往課程應跳出確認詢問');
  assert(db.schedules[0].notes==='','取消詢問不應儲存過往課程修改');
  accept=true;
  form.requestSubmit();await settle();
  assert(prompts.length===2,'再次送出應再次確認');
  assert(db.schedules[0].notes==='已完成補記','備註未儲存');
  assert(db.schedules[0].coachId==='c2','教練未更新');
  assert(db.schedules[0].date===old.date&&db.schedules[0].time===old.time,'原時間被改動');
 });
 await test('既有課程改成另一個已過期時段需確認後才可儲存',async()=>{
  const old=lesson('old',{date:addDaysIso(today(),-1)});db.schedules=[old];
  const form=edit(old);form.elements.time.options[8].disabled=false;form.elements.time.value='11:00';
  let accept=false;window.confirm=msg=>{prompts.push(msg);return accept};
  form.requestSubmit();await settle();
  assert(prompts.length===1&&prompts[0]==='所選日期或時間已經過去，是否仍要加入課程？','過期改期應跳出確認詢問');
  assert(db.schedules[0].time==='10:00','取消過期改期不應成功');
  accept=true;
  form.requestSubmit();await settle();
  assert(db.schedules[0].time==='11:00','確認後應允許過期改期');
 });
 await test('切換頁籤與重新渲染保留表單、學生及育樂營日期設定',()=>{
  click('selectCreateMode');
  let form=$('side').querySelector('form');type(form.elements.notes,'尚未完成');addParticipant(form,db.students[0]);
  campDateOverrides.set(addDaysIso(today(),2),false);campExtraDates.add(addDaysIso(today(),10));
  click('students');click('overview');form=$('side').querySelector('form');
  assert(form.elements.notes.value==='尚未完成','切換頁籤遺失備註');
  assert(form.querySelectorAll('[name="participantId"]').length===1,'學生遺失');
  assert(campExtraDates.size===1&&campDateOverrides.size===1,'日期設定遺失');
  render();assert($('side').querySelector('[name="notes"]').value==='尚未完成','重新渲染遺失輸入');
 });
 await test('取消關閉編輯視窗會保留輸入',()=>{
  const old=lesson('a');db.schedules=[old];const form=edit(old);type(form.elements.notes,'請保留');
  window.confirm=()=>false;requestCloseModal();assert(!$('overlay').hidden,'取消後仍關閉視窗');
  assert(form.elements.notes.value==='請保留','關閉取消後輸入遺失');
 });
 await test('多人版本衝突會更新資料並保留編輯輸入，重送前提示覆寫',async()=>{
  const old=lesson('a');db.schedules=[old];const form=edit(old);type(form.elements.notes,'我的修改');
  const latest={...fixture(),schedules:[{...old,notes:'他人的修改'},lesson('new',{time:'12:00'})]};
  cloudUser='test';cloudCanEdit=true;cloudRevision=1;
  cloud={save:async()=>null,read:async()=>({data:{revision:2,records:latest},editable:true})};
  assert(!await commitCloud({...db,schedules:[{...old,notes:'我的修改'}]}),'衝突不應寫入');
  assert(cloudRevision===2&&db.schedules.length===2,'未取得最新資料');
  assert(!$('overlay').hidden&&form.elements.notes.value==='我的修改','衝突更新遺失編輯輸入');
  assert($('workspace').inert,'編輯視窗開啟時背景不可操作');
  window.confirm=message=>{prompts.push(message);return false};form.requestSubmit();await settle();
  assert(prompts.some(p=>p.includes('其他人修改')),'重送前沒有提示同筆修改');
  assert(db.schedules[0].notes==='他人的修改','取消覆寫仍改變資料');
 });
 await test('手動更新保留側欄與編輯視窗；撤銷權限會清除草稿',async()=>{
  click('selectCreateMode');let side=$('side').querySelector('form');type(side.elements.notes,'側欄草稿');
  const old=lesson('a');db.schedules=[old];const form=edit(old);type(form.elements.notes,'視窗草稿');
  cloudUser='test';cloudCanEdit=true;cloudRevision=1;
  cloud={read:async()=>({data:{revision:2,records:db},editable:true})};
  await refreshCloud(true);assert(form.elements.notes.value==='視窗草稿'&&!$('overlay').hidden,'手動更新丟失編輯視窗');
  assert($('side').querySelector('[name="notes"]').value==='側欄草稿','手動更新丟失側欄');
  cloud.read=async()=>({data:{revision:3,records:db},editable:false});
  await refreshCloud(true);assert($('overlay').hidden&&sideDrafts.size===0&&!$('side').querySelector('form'),'撤銷編輯權限後仍保留可操作表單');
 });
 await test('歷史系列課可修改整批備註',async()=>{
  const a=lesson('a',{date:addDaysIso(today(),-14),seriesId:'series'}),b=lesson('b',{date:addDaysIso(today(),-7),seriesId:'series'});
  db.schedules=[a,b];const form=edit(a);type(form.elements.notes,'整批補記');form.requestSubmit();await settle();
  assert(!!$('seriesEdit'),'未出現系列範圍');modalAction('all');await settle();
  assert(db.schedules.every(s=>s.notes==='整批補記'),'歷史系列未套用');
 });
 await test('手動新增撞課取消保留輸入，確認後成功儲存並清除草稿',async()=>{
  db.schedules=[lesson('existing')];click('selectCreateMode');
  const form=$('side').querySelector('form');addParticipant(form,db.students[0]);
  form.elements.date.value=addDaysIso(today(),1);form.elements.date.dispatchEvent(new Event('change',{bubbles:true}));
  form.elements.time.value='10:00';form.elements.coachId.value='c1';type(form.elements.notes,'手動撞課測試');
  window.confirm=()=>false;form.requestSubmit();await settle();
  assert(db.schedules.length===1&&form.isConnected&&form.elements.notes.value==='手動撞課測試','取消撞課後遺失輸入或仍寫入');
  window.confirm=()=>true;form.requestSubmit();await settle();
  assert(db.schedules.length===2,'確認撞課未儲存');assert(!hasUnsavedInput(),'成功儲存後仍殘留草稿');
 });
 await test('整批修改撞課取消後返回表單並保留輸入',async()=>{
  const a=lesson('a',{seriesId:'series'}),b=lesson('b',{date:addDaysIso(today(),8),seriesId:'series'});
  db.schedules=[a,b,lesson('other',{time:'12:00'})];
  const form=edit(a);form.elements.time.value='12:00';type(form.elements.notes,'整批改期');
  form.requestSubmit();await settle();window.confirm=()=>false;await modalAction('all');
  assert(db.schedules.find(s=>s.id==='a').time==='10:00','取消仍修改課程');
  assert(form.isConnected&&!form.hidden&&form.elements.notes.value==='整批改期','取消後未保留系列輸入');
  window.confirm=()=>true;form.requestSubmit();await settle();await modalAction('all');assert(db.schedules.find(s=>s.id==='a').time==='12:00','確認後整批儲存失敗');
 });
 await test('AI 排課草稿也使用同一個撞課儲存確認',async()=>{
  const target=lesson('existing');db.schedules=[target];
  cloudUser='test';cloudCanEdit=true;cloudRevision=1;let saves=0;
  cloud={save:async()=>{saves++;return 2}};
  const draft={id:'draft',status:'pending',mode:'personal',participants:target.participants,coachId:'c1',date:target.date,time:'10:00',durationMinutes:60,repeatWeeks:1,notes:'AI 測試'};
  aiMessages=[{role:'assistant',text:'排課草稿',drafts:[draft]}];
  window.confirm=()=>false;await confirmAiScheduleDraft(0,'draft');assert(saves===0&&draft.status==='pending','AI 取消撞課後仍寫入');
  window.confirm=()=>true;await confirmAiScheduleDraft(0,'draft');assert(saves===1&&draft.status==='saved','AI 確認撞課後未儲存');
 });
 await test('新版儲存結果保留其他人課程，整份還原會傳遞取代旗標',async()=>{
  const existing=lesson('a'),remote=lesson('remote',{time:'15:00'});db.schedules=[existing];
  cloudUser='test';cloudCanEdit=true;cloudRevision=2;let captured;
  cloud={save:async(expected,next,baseline,options)=>{
   captured={expected,baseline,options};
   return {revision:3,records:{...next,schedules:[...next.schedules,remote]}};
  }};
  assert(await commit({...db,schedules:[{...existing,notes:'changed'}]},true),'新版儲存失敗');
  assert(cloudRevision===3&&db.schedules.some(s=>s.id==='remote'),'他人的課程未保留');
  assert(captured.options.replace===true&&captured.baseline.schedules[0].notes==='','缺少還原旗標或原始資料');
 });
 await test('離開頁面偵測包含暫存頁籤草稿；帳號清除不留下草稿',()=>{
  click('selectCreateMode');type($('side').querySelector('[name="notes"]'),'離開提醒');
  click('students');assert(hasUnsavedInput(),'未偵測暫存頁籤草稿');
  const ev=new Event('beforeunload',{cancelable:true});window.dispatchEvent(ev);assert(!ev.defaultPrevented&&!!sessionStorage.getItem(updateDraftKey()),'離開前未自動保存草稿');sessionStorage.removeItem(updateDraftKey());
  clearCloudWorkspace();assert(!hasUnsavedInput(),'帳號清除後仍殘留草稿');
 });
 await test('操作紀錄直接顯示逐欄前後差異與批次範圍',async()=>{
  cloudAdmin=true;cloudUser='admin';
  cloud={listAuditLogs:async()=>({done:true,rows:[{email:'editor@example.test',at:new Date(),items:[
   {t:'lesson',a:'update',label:'團體課',ids:['l1','l2'],n:2,range:'2027-01-03 ~ 2027-01-10',ch:[
    {f:'時間',from:'10:00',to:'11:00'},{f:'備註',from:'',to:'<b>改期</b>'},
    {f:'時長(分)',from:'60',to:'90'},{f:'學生',from:'測試學生甲 [s1]',to:'測試學生甲 [s1]'},
    {f:'教練編號',from:'old-id',to:'new-id'}
   ]},
   {t:'coach',a:'create',label:'測試教練甲',ch:[{f:'姓名',from:'',to:'測試教練甲'},{f:'備註',from:'',to:''}]},
   {t:'student',a:'delete',label:'測試學生乙',ch:[{f:'姓名',from:'測試學生乙',to:''}]},
   {t:'lesson',a:'update',label:'舊課程'}
  ]}]})};
  openAuditLog();await settle();
  document.querySelector('[data-audit-view="list"]').click();
  const [updated,created,deleted,legacy]=$('auditList').querySelectorAll('.auditItem');
  const edits=updated.querySelector('.auditLessonEdits');
  assert(edits.getClientRects().length&&!edits.closest('details'),'對照仍需展開');
  assert([...edits.querySelectorAll('dt')].map(dt=>dt.textContent).join()==='時間,備註,時長','未依實際異動欄位列出');
  assert(edits.querySelector('del').textContent==='10:00'&&edits.querySelector('ins').textContent==='11:00'&&edits.querySelector('dd').textContent==='10:00 → 11:00','前後值或標籤不正確');
  assert(edits.querySelector('i').textContent==='（空白）'&&!edits.querySelector('b')&&edits.textContent.includes('<b>改期</b>'),'未區分空白或跳脫內容');
  assert(updated.querySelector('.auditBatch').textContent.includes('2 堂 · 2027-01-03 ~ 2027-01-10')&&updated.querySelector('details.auditHistory'),'批次範圍或歷程遺失');
  assert(created.querySelector('.auditChangeTitle').textContent==='新增資料'&&created.querySelectorAll('.auditValues dd').length===1,'新增顯示空白欄位或標示不正確');
  assert(deleted.querySelector('.auditChangeTitle').textContent==='刪除前資料'&&deleted.querySelector('.auditValues dd').textContent==='測試學生乙','未顯示刪除前的資料');
  assert(legacy.textContent.includes('沒有可顯示的欄位明細'),'舊紀錄缺少差異時沒有替代說明');
 });
 await test('課程操作紀錄用精簡課卡顯示上課時段與歷史資料',async()=>{
  cloudAdmin=true;cloudUser='admin';
  const snapshot={'日期':'2027-01-01','時間':'14:00','時長(分)':'60','類型':'group','班別':'regular'};
  const item=(a,fields,label,ids)=>({t:'lesson',a,ids,label,ch:Object.entries(fields).map(([f,v])=>({f,from:a==='delete'?v:'',to:a==='create'?v:''}))});
  cloud={listAuditLogs:async()=>({done:true,rows:[
   {revision:3,email:'editor@example.test',summary:'刪除課程×1',items:[item('delete',snapshot,'2027-01-01 14:00',['l1'])]},
   {revision:2,items:[item('create',{...snapshot,'時間':'23:30','課程名稱':'<b>夜間班</b>','教練':'小白','學生':'甲 [s1]'},'2027-01-01 23:30 夜間班',['l1'])]},
   {revision:1,items:[item('delete',{'時間':'09:00'},'舊版課程')]}
  ]})};
  openAuditLog();await settle();
  document.querySelector('[data-audit-view="list"]').click();
  const [removed,added,legacy]=$('auditList').querySelectorAll('.auditLessonItem');
  assert(removed.querySelector('.auditBadge').textContent==='刪除課程'&&removed.querySelector('h4').textContent==='2027-01-01 14:00–15:00','刪除摘要未直接顯示日期與起訖時間');
  assert(removed.textContent.includes('團體課')&&removed.textContent.includes('常態班')&&!removed.querySelector('.auditValues'),'班別遺失或仍使用欄位格');
  assert(!removed.closest('.auditCard').textContent.includes('刪除課程×1'),'重複顯示單筆操作摘要');
  assert(added.querySelector('h4').textContent==='2027-01-01 23:30–次日 00:30','跨日摘要時段錯誤');
  assert(added.textContent.includes('<b>夜間班</b>')&&!added.querySelector('.auditLesson b')&&added.textContent.includes('教練：小白')&&added.textContent.includes('學生：甲')&&!added.textContent.includes('[s1]'),'課名或人員未正確顯示');
  assert(legacy.querySelector('h4').textContent==='09:00'&&legacy.textContent.includes('舊版課程'),'舊紀錄補造了時長或遺失課名');
  const history=removed.querySelector('.auditHistory');
  assert(!history.open&&history.querySelector('summary').textContent==='課程歷程 · 2 筆','歷程未預設收合');
  history.open=true;
  assert(history.querySelector('li h4').textContent===added.querySelector('h4').textContent,'展開後未顯示較早的課程異動');
  assert($('auditList').scrollWidth<=$('auditList').clientWidth,'摘要卡造成橫向溢出');
 });
 await test('操作週曆左右鍵依操作順序逐筆切換，跨週跳過空週',async()=>{
  cloudAdmin=true;cloudUser='admin';
  const monday='2027-03-08',next=addDaysIso(monday,7),sparse=addDaysIso(monday,-35);
  const slot=(date,time,name)=>({date,time,minutes:60,name,coach:'小白'});
  const calls=[];
  cloud={listAuditLogs:async options=>{
   calls.push(options);
   if(options.cursor)return {done:true,rows:[{at:new Date(2026,11,31,9),items:[{t:'lesson',a:'create',label:monday+' 16:00 分頁課程'}]}]};
   return {done:false,cursor:'next',rows:[{uid:'actor',email:'editor@example.test',at:new Date(2027,0,2,9,16),items:[
    {t:'lesson',a:'delete',n:2,slots:[slot(monday,'14:00','刪除班'),slot(next,'14:00','下週刪除班')]},
    {t:'student',a:'create',label:'學生甲'},{t:'lesson',a:'delete',label:'時間未記錄'}
   ]},{email:'editor@example.test',at:new Date(2027,0,2,9,15),items:[
    {t:'lesson',a:'update',slots:[slot(monday,'14:30','<b>改期班</b>')],ch:[{f:'日期',from:'2027-03-07',to:monday},{f:'時間',from:'10:00',to:'14:30'}]}
   ]},{at:new Date(2027,0,2,9,14),items:[
    {t:'lesson',a:'update',label:monday+' 23:30 舊班',ch:[{f:'備註',from:'',to:'晚一點'}]}
   ]},{at:new Date(2027,0,1,9),items:[{t:'lesson',a:'update',slots:[slot(sparse,'10:00','較早操作班')]}]}]}
  }};
  openAuditLog();await settle();
  document.querySelector('[data-audit-days="7"]').click();await settle();
  const firstPageCount=calls.length;
  const cards=()=>[...$('auditWeekCalendar').querySelectorAll('[data-audit-slot]')];
  assert(!$('auditWeekView').hidden&&$('auditList').hidden&&cards().length===2,'未預設顯示有異動的週曆');
  assert(!$('auditWeekView').querySelector('input[type=date]')&&$('auditFrom').type==='date'&&$('auditTo').type==='date','週次跳轉應移除，操作日期篩選應保留');
  const [group,legacy]=cards();
  assert(group.textContent.includes('14:00')&&group.textContent.includes('2 筆'),'重疊異動未合併在原時段');
  assert(group.querySelector('.auditStackCount.delete').textContent.includes('1')&&group.querySelector('.auditStackCount.update').textContent.includes('1')&&group.title.includes('修改｜<b>改期班</b>')&&!group.querySelector('b'),'合併卡應按動作計數，完整課名留在明細');
  assert(legacy.textContent.includes('23:30')&&!legacy.textContent.includes('次日'),'不應推測舊紀錄的時長');
  group.click();
  const entries=[...$('auditWeekDetail').querySelectorAll('ol.auditWeekEntries > li')];
  assert(!$('auditWeekDetail').querySelector('select')&&entries.length===2,'重疊明細應全部列出，不使用下拉選單');
  assert(entries[0].textContent.includes('09:15')&&entries[0].textContent.includes('改期班')&&entries[1].textContent.includes('09:16')&&entries[1].textContent.includes('2027-03-08 14:00–15:00'),'重疊異動應依操作時間由舊到新列出');
  entries[0].querySelector('[data-audit-entry-pick]').click();
  const activeDetail=()=>$('auditWeekDetail').querySelector('.auditWeekEntry[aria-current="true"]')||$('auditWeekDetail');
  const detail=activeDetail();
  assert(detail.textContent.includes('2027-03-07 10:00–11:00')&&detail.textContent.includes('2027-03-08 14:30–15:30'),'未顯示改期前後時段');
  assert(detail.textContent.includes('editor@example.test')&&detail.textContent.includes('09:15')&&detail.textContent.includes('<b>改期班</b>')&&!detail.querySelector('.auditWeekName b'),'操作者或操作時間遺失，或內容未跳脫');
  assert(!detail.querySelector('.auditLessonEdits')&&detail.textContent.split('14:30–15:30').length===2,'已呈現的改期資訊不應再顯示一次');
  assert($('auditWeekOther').textContent.includes('學生甲')&&$('auditWeekOther').textContent.includes('時間未記錄'),'無法定位的異動沒有保留');
  const scroller=()=>$('auditWeekCalendar').querySelector('.auditWeekScroll');
  assert(scroller().querySelectorAll('.auditWeekLane').length===7&&scroller().scrollWidth<=scroller().clientWidth,'週曆必須在同一畫面顯示七天，不能橫向捲動');
  const arrow=(target,key)=>target.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  const range=()=>$('auditWeekRange').textContent;
  const heading=()=>activeDetail().querySelector('.auditWeekSlot').textContent;
  assert(arrow($('auditFrom'),'ArrowRight')&&heading().startsWith(monday+' 14:30'),'日期欄內的方向鍵誤切異動');
  scroller().focus();
  assert(!arrow(scroller(),'ArrowRight')&&heading().startsWith(monday+' 14:00')&&range().includes('03/08'),'右鍵必須切到同週較新的異動，不應切到下週');
  assert(getComputedStyle(activeDetail()).borderTopColor==='rgb(183, 78, 96)'&&getComputedStyle(group).borderTopColor==='rgb(183, 78, 96)','鍵盤選到刪除時，週曆卡和該筆明細應一起切換刪除色');
  const batchPicker=activeDetail().querySelector('.auditWeekBatch'),position=$('auditWeekPosition').textContent;
  batchPicker.open=true;
  const batchButtons=batchPicker.querySelectorAll('[data-audit-batch-slot]');
  assert(batchButtons.length===2&&batchButtons[0].textContent.startsWith(monday),'批次時段應以按時間排列的清單呈現');
  batchButtons[1].click();
  assert(heading().startsWith(next+' 14:00')&&$('auditWeekPosition').textContent===position,'批次的其他時段應可查看，且不算成另一筆異動');
  scroller().focus();
  assert(!arrow(scroller(),'ArrowLeft')&&heading().startsWith(monday+' 14:30')&&document.activeElement===scroller(),'左鍵應回到上一個事件並保留鍵盤焦點');
  $('auditPrevEvent').click();
  assert(heading().startsWith(monday+' 23:30'),'畫面箭頭應與鍵盤一致，切到同週的前一筆');
  assert(!arrow(scroller(),'ArrowLeft')&&heading().startsWith(sparse+' 10:00')&&range().includes('02/01'),'應按操作順序直接跳過中間空週');
  assert(calls.length===firstPageCount&&$('auditFrom').value===addDaysIso(today(),-6),'瀏覽已載入的異動不應更動操作日期查詢');
  $('auditNextEvent').click();
  assert(heading().startsWith(monday+' 23:30'),'下一筆應返回原先較新的異動');
  $('auditPrevEvent').click();$('auditPrevEvent').click();await settle();
  assert(cards().length===3&&calls[firstPageCount].cursor==='next'&&heading().startsWith(monday+' 16:00'),'抵達已載入邊界時，應讀取並選取較早的異動');
  assert($('auditPrevEvent').getAttribute('aria-disabled')==='true','沒有更早異動時應停在邊界');
  $('auditAction').value='delete';$('auditAction').dispatchEvent(new Event('change'));await settle();
  assert(cards().length===1&&cards()[0].classList.contains('delete')&&!$('auditWeekOther').textContent.includes('學生甲'),'動作篩選未排除同單其他動作');
 });
 await test('重疊課卡只顯示一次時間，依動作計數並提示重點變更',async()=>{
  cloudAdmin=true;cloudUser='admin';
  const date='2027-01-21';
  const item=(a,name,coach,day=date)=>({t:'lesson',a,slots:[{date:day,time:'09:00',minutes:180,name,coach}],
   ch:a==='update'?[{f:'教練',from:'',to:coach}]:[]});
  cloud={listAuditLogs:async()=>({done:true,rows:[{items:[
   item('create','課程',''),item('update','教練 小白','小白'),item('create','教練 小黑','小黑'),
   item('create','週五甲','',addDaysIso(date,1)),item('create','週五乙','',addDaysIso(date,1)),item('create','週六','',addDaysIso(date,2))
  ]}]})};
  openAuditLog();await settle();
  const card=$('auditWeekCalendar').querySelector('.auditWeekEvent');
  assert(card.textContent.split('09:00').length===2&&card.querySelector('.auditStackTotal').textContent==='3 筆','重疊卡應只顯示一次上課時間及總數');
  assert(card.getAttribute('aria-label').includes('新增 2 筆、修改 1 筆')&&card.querySelectorAll('.auditStackCount').length===2,'應按動作彙總，不逐筆重複動作');
  const contexts=[...card.querySelectorAll('.auditStackContext')].map(el=>el.textContent);
  assert(contexts.join('|')==='修改：教練|教練：小白、小黑'&&!card.textContent.includes('教練 小白'),'教練姓名應與欄位摘要分開');
  const sameAction=$('auditWeekCalendar').querySelectorAll('.auditStackEvent')[1];
  const ordinary=$('auditWeekCalendar').querySelector('.auditWeekEvent.create');
  assert(sameAction&&ordinary&&getComputedStyle(card).backgroundColor===getComputedStyle(sameAction).backgroundColor&&getComputedStyle(card).backgroundColor!==getComputedStyle(ordinary).backgroundColor,'多筆同類或混合異動都應使用專屬底色');
  card.click();
  assert($('auditWeekDetail').querySelectorAll('ol.auditWeekEntries > li').length===3,'點卡仍須看到三筆完整異動');
  assert(card.getAttribute('aria-pressed')==='true'&&getComputedStyle(card).boxShadow.includes('0px 0px 0px 3px'),'選中的重疊異動應加粗內框');
  const panel=$('auditWeekDetail');
  const selectedEntry=()=>panel.querySelector('.auditWeekEntry[aria-current="true"]');
  const hasEntryFrame=color=>getComputedStyle(selectedEntry()).borderTopColor===color&&getComputedStyle(selectedEntry()).boxShadow.includes(color);
  const unselectedClear=()=>[...panel.querySelectorAll('.auditWeekEntry[aria-current="false"]')].every(el=>getComputedStyle(el).boxShadow==='none');
  const createdEntry=selectedEntry();
  assert(getComputedStyle(card).borderTopColor==='rgb(46, 139, 103)'&&hasEntryFrame('rgb(46, 139, 103)')&&unselectedClear()&&getComputedStyle(panel).boxShadow==='none','選到新增時只框週曆卡與該筆明細，不框整個明細區');
  panel.querySelector('.auditWeekEntryPick:has(.auditBadge.update)').click();
  const updatedFrame=getComputedStyle(card).borderTopColor;
  assert(updatedFrame==='rgb(172, 119, 31)'&&hasEntryFrame(updatedFrame)&&selectedEntry()!==createdEntry&&unselectedClear()&&getComputedStyle(panel).boxShadow==='none','切到修改時，框線應移到該筆明細並切換修改色');
  assert(getComputedStyle(card).backgroundColor===getComputedStyle(sameAction).backgroundColor,'切換異動時多筆卡的底色仍應保持一致');
  ordinary.click();
  assert(getComputedStyle(card).boxShadow==='none'&&getComputedStyle(ordinary).boxShadow.includes('0px 0px 0px 3px'),'加粗框應隨選取切換到單筆異動');
  assert(hasEntryFrame(getComputedStyle(ordinary).borderTopColor)&&getComputedStyle(panel).boxShadow==='none','單筆異動也只框事件本身');
 });
 await test('重疊異動的其他歷程不重複列出同組紀錄',async()=>{
  cloudAdmin=true;cloudUser='admin';
  const date='2027-01-21',at=new Date(2027,0,2,0,14);
  const slot=(date,time)=>({date,time,minutes:120,name:'團體班',coach:'小白'});
  const created={t:'lesson',a:'create',ids:['l1','l2'],n:2,slots:[slot(date,'09:00')]};
  const edited={t:'lesson',a:'update',ids:['l1'],slots:[slot(date,'09:00')],ch:[{f:'教練',from:'',to:'小白'}]};
  const outside={t:'lesson',a:'update',ids:['l1','l2'],n:2,slots:[slot('2027-01-29','14:00')],ch:[{f:'備註',from:'',to:'補充備註'}]};
  const unrelated={...outside,ids:['other'],ch:[{f:'備註',from:'',to:'無關課程'}]};
  cloud={listAuditLogs:async ({cursor})=>cursor?
   {done:true,rows:[{at,revision:3,items:[outside,unrelated]}]}:
   {done:false,cursor:'next',rows:[{at,revision:1,items:[created]},{at,revision:2,items:[edited]}]}};
  openAuditLog();await settle();
  const detail=()=>$('auditWeekDetail');
  assert(detail().querySelectorAll('ol.auditWeekEntries > li').length===2&&detail().textContent.includes('小白'),'應顯示新增與修改兩筆同時段的異動');
  assert(!detail().querySelector('.auditWeekHistory'),'其他歷程不應重複顯示清單內的新增與修改');
  $('auditMore').click();await settle();
  const histories=detail().querySelectorAll('.auditWeekHistory'),history=histories[0];
  assert(histories.length===1&&history.previousElementSibling.matches('.auditWeekEntries'),'未顯示在清單的歷程應在底部合併一處');
  assert(!history.open&&history.querySelector('summary').textContent==='其他歷程 · 1 筆','跨批次共用的同一筆歷程應只算一次，並預設收合');
  assert(history.querySelectorAll('li').length===1&&history.textContent.includes('補充備註')&&!history.textContent.includes('無關課程'),'不應只依操作時間或課名判定相關紀錄');
 });
 await test('今日操作預設及再次按今天都跳到最早異動，向右載入較新的紀錄',async()=>{
  cloudAdmin=true;cloudUser='admin';
  const calls=[],day=today(),first='2027-07-26',later='2027-05-03';
  const row=(at,date,time,name)=>({at:new Date(day+'T'+at+':00'),items:[{t:'lesson',a:'update',slots:[{date,time,minutes:60,name}]}]});
  cloud={listAuditLogs:async options=>{
   calls.push(options);
   return options.cursor?{rows:[row('16:00',later,'08:00','較晚異動')],done:true}:
    {rows:[row('08:00',first,'16:00','最早異動')],cursor:'newer',done:false};
  }};
  openAuditLog();await settle();
  const detail=()=>$('auditWeekDetail').textContent;
  assert(calls[0].from===day&&calls[0].to===day&&calls[0].direction==='asc','預設今天必須向雲端從早到晚查詢');
  assert(detail().includes('最早異動')&&detail().includes(first)&&$('auditPrevEvent').getAttribute('aria-disabled')==='true','起點是最早的操作，不是最早的上課時段');
  $('auditNextEvent').click();await settle();
  assert(calls[1].cursor==='newer'&&calls[1].direction==='asc'&&detail().includes('較晚異動'),'今日查詢向右時未載入較新的操作');
  document.querySelector('[data-audit-days="1"]').click();await settle();
  assert(calls[2].direction==='asc'&&!calls[2].cursor&&detail().includes('最早異動'),'按今天未重設到當日最早異動');
 });
 await test('週曆側欄不重複時段與本次操作，只展開其他課程歷程',async()=>{
  cloudAdmin=true;cloudUser='admin';
  const date='2027-01-01',email='admin@example.test';
  const removed={t:'lesson',a:'delete',ids:['l1'],label:date+' 14:00',ch:[
   {f:'時間',from:'14:00',to:''},{f:'時長(分)',from:'60',to:''},{f:'類型',from:'group',to:''},{f:'班別',from:'regular',to:''},
   {f:'教練',from:'測試教練',to:''},{f:'學生',from:'品彥 [s1]',to:''}
  ]};
  cloud={listAuditLogs:async ({cursor})=>cursor?
   {done:true,rows:[{revision:1,at:new Date(2026,11,30,9,10),email:'older@example.test',items:[
    {t:'lesson',a:'create',ids:['l1'],label:date+' 16:00',slots:[{date,time:'16:00',minutes:60,name:'兒童團體班',coach:'小白'}],
     ch:[{f:'課程名稱',from:'',to:'兒童團體班'},{f:'學生',from:'',to:'<b>甲</b> [s1]、乙 [s2]'}]}
   ]}]}:{done:false,cursor:'next',rows:[{revision:2,at:new Date(2027,0,2,0,25),email,items:[removed]}]}};
  openAuditLog();await settle();
  const detail=()=>$('auditWeekDetail');
  const occurrences=text=>detail().textContent.split(text).length-1;
  const meta=detail().querySelector('.auditWeekEntry[aria-current="true"]').firstElementChild;
  assert(meta.matches('.auditWeekMeta')&&meta.firstElementChild.textContent.includes(email)&&meta.lastElementChild.textContent.includes('00:25'),'先顯示操作者及操作時間，再顯示課程');
  assert(occurrences(date+' 14:00–15:00')===1&&occurrences(email)===1,'側欄重複目前時段或操作者');
  assert(occurrences('團體課')===1&&occurrences('常態班')===1&&!detail().querySelector('.auditLesson,.auditWeekHistory,.auditWeekName'),'應保留班別，並隱藏重複課卡、通用名稱與單筆歷程');
  const student=detail().querySelector('.auditWeekStudents');
  assert(student.textContent==='學生：品彥'&&student.previousElementSibling.matches('.auditWeekTags')&&occurrences('品彥')===1,'學生姓名應在班別與教練下方獨立顯示');
  $('auditMore').click();await settle();
  const history=detail().querySelector('.auditWeekHistory');
  assert(history&&!history.open&&history.querySelectorAll('li').length===1,'較早操作應預設收合且只顯示其他紀錄');
  history.open=true;
  assert(history.textContent.includes('older@example.test')&&history.textContent.includes('新增')&&!history.textContent.includes(email)&&!history.textContent.includes('刪除'),'歷程重複本次操作或缺少先前紀錄');
  const added=$('auditWeekCalendar').querySelector('.auditWeekEvent.create');added.click();
  assert(detail().querySelector('.auditWeekName').textContent==='兒童團體班'&&detail().querySelector('.auditWeekStudents').textContent==='學生：<b>甲</b>、乙'&&!detail().querySelector('.auditWeekStudents b'),'課名和多人姓名須分開，且不得顯示編號或 HTML');
 });
 await test('每筆刪除和課程歷程都標示自己的帳號，不誤認其他操作者',async()=>{
  cloudAdmin=true;cloudUser='current-user';
  cloud={listAuditLogs:async()=>({done:true,rows:[
   {uid:'current-user',email:'editor@example.test',at:new Date(2027,0,2,0,14,51),revision:3,items:[
    {t:'lesson',a:'delete',label:'第一堂',ids:['l1']},{t:'lesson',a:'delete',label:'第二堂',ids:['l2']}
   ]},
   {uid:'other-user',revision:2,items:[{t:'lesson',a:'update',label:'第一堂',ids:['l1']}]},
   {revision:1,items:[{t:'lesson',a:'create',label:'第一堂',ids:['l1']}]}
  ]})};
  openAuditLog();await settle();
  document.querySelector('[data-audit-view="list"]').click();
  const [first,second,other,unknown]=$('auditList').querySelectorAll('.auditItem');
  for(const item of [first,second]){
   const actor=item.querySelector(':scope > .auditItemActor');
   assert(actor?.getClientRects().length&&actor.querySelector('.auditSelf')?.textContent==='你'&&actor.textContent.includes('editor@example.test'),'單筆刪除未直接顯示目前登入帳號');
  }
  const history=first.querySelector('details.auditHistory');history.open=true;
  assert(history.querySelector('.auditSelf')?.getClientRects().length,'展開課程歷程後未顯示自己的操作');
  const cardTime=first.closest('.auditCard').querySelector('.auditTime').textContent;
  const historyMeta=history.querySelector('.auditSelf').closest('.auditHistoryMeta').textContent;
  assert(/\b00:14$/.test(cardTime)&&/\b00:14(?!:)/.test(historyMeta),'操作紀錄及課程歷程應只顯示時分');
  assert(!other.querySelector(':scope > .auditItemActor .auditSelf')&&other.querySelector(':scope > .auditItemActor').textContent.includes('other-user'),'其他帳號被誤標為你或沒有後備識別');
  assert(unknown.querySelector(':scope > .auditItemActor').textContent==='操作者：未記錄','缺少身分的紀錄被錯誤歸屬');
 });
 await test('操作紀錄每次只讀一頁，動作與對象必須符合相同項目',async()=>{
  const calls=[];cloudAdmin=true;cloudUser='admin';
  cloud={listAuditLogs:async options=>{calls.push(options);return {rows:[{email:'editor@example.test',at:new Date(),summary:'test',items:[{t:'student',a:'delete',label:'<img src=x onerror=alert(1)>'},{t:'coach',a:'update',label:'Coach'}]}],cursor:'next',done:false}}};
  openAuditLog();await settle();assert(calls.length===1,'一次查詢讀取超過一頁');
  document.querySelector('[data-audit-view="list"]').click();
  assert(!$('auditList').querySelector('img'),'未跳脫紀錄中的 HTML');
  assert(!$('auditSearch'),'仍顯示查詢紀錄按鈕');
  $('auditAction').value='delete';$('auditType').value='coach';
  $('auditAction').dispatchEvent(new Event('change'));$('auditType').dispatchEvent(new Event('change'));await settle();await settle();
  assert(auditState.rows.length===0&&calls.length>=2,'不同項目被混合篩選');
  assert($('auditAccount').tagName==='SELECT'&&$('auditAccount').options.length===2,'帳號未使用紀錄選單');
  $('auditAccount').value='editor@example.test';$('auditAccount').dispatchEvent(new Event('change'));await settle();
  assert(auditState.filters.account==='editor@example.test','帳號條件未自動查詢');
  const moreAt=calls.length;$('auditMore').click();await settle();
  assert(calls[moreAt].cursor==='next'&&auditState.filters.account==='editor@example.test','分頁未沿用已套用條件');
  $('auditFrom').value='2027-02-01';$('auditTo').value='2027-01-01';
  const invalidAt=calls.length;await loadAuditRows(true);await settle();
  assert(calls.length===invalidAt&&$('auditStatus').textContent.includes('不可晚於'),'無效日期仍讀取');
 });
 await test('操作紀錄每次開啟只查今天，仍可切換日期或清除篩選',async()=>{
  const calls=[];cloudAdmin=true;cloudUser='admin';
  cloud={listAuditLogs:async options=>{calls.push(options);return {rows:[],done:true,cursor:null}}};
  const openToday=async()=>{
   const before=calls.length;
   openAuditLog();await settle();
   assert(calls.length===before+1&&calls[before].from===today()&&calls[before].to===today(),'初次查詢未限定今天');
   assert($('auditFrom').value===today()&&$('auditTo').value===today()&&$('auditTo').min===today(),'日期欄位未預填今天');
   assert($('dialogBody').querySelector('[data-audit-days="1"]').getAttribute('aria-pressed')==='true','今天未標示為選取');
  };
  await openToday();
  $('dialogBody').querySelector('[data-audit-days="7"]').click();await settle();
  assert(calls[1].from===addDaysIso(today(),-6)&&calls[1].to===today(),'近 7 天未查詢正確日期');
  $('auditReset').click();await settle();
  assert(calls[2].from===''&&calls[2].to==='','清除條件後沒有解除日期限制');
  closeModal();await openToday();
 });
 await test('操作紀錄日期下限、自動修正及重設保持一致',async()=>{
  const calls=[];cloudAdmin=true;cloudUser='admin';
  cloud={listAuditLogs:async options=>{calls.push(options);return {rows:[],done:true,cursor:null}}};
  openAuditLog();await settle();
  const from=$('auditFrom'),to=$('auditTo');
  to.value='2026-12-15';from.value='2026-12-17';from.dispatchEvent(new Event('change'));await settle();
  assert(to.min==='2026-12-17'&&to.value==='2026-12-17','開始日更動未限制與修正結束日');
  assert(calls.length===2&&calls[1].from==='2026-12-17'&&calls[1].to==='2026-12-17','日期變更未自動查詢');
  to.value='2026-12-14';to.dispatchEvent(new Event('change'));await settle();
  assert(to.value===from.value,'手動輸入較早結束日未修正');
  $('auditReset').click();await settle();assert(to.min===''&&from.value===''&&to.value==='','清除後仍有日期限制');
  $('dialogBody').querySelector('[data-audit-days="7"]').click();await settle();
  assert(to.min===from.value&&to.value>=from.value,'快捷日期未更新下限');
 });
 await test('關閉重開操作紀錄後，舊請求不可污染新視窗',async()=>{
  let resolveOld,calls=0;cloudAdmin=true;cloudUser='admin';
  cloud={listAuditLogs:()=>++calls===1?new Promise(resolve=>{resolveOld=resolve}):Promise.resolve({rows:[],cursor:null,done:true})};
  openAuditLog();closeModal();openAuditLog();await settle();
  resolveOld({rows:[{summary:'stale',items:[{t:'student',a:'delete'}]}],cursor:'old',done:false});await settle();
  assert(auditState.rows.length===0&&auditState.done,'舊請求改寫新視窗');
 });
 await test('Past selections ask before applying and can be cancelled or accepted',async()=>{
  createScheduleType='personal';openModal('Create lesson',makeForm('schedules'));
  const form=$('dialogBody').querySelector('form'),date=form.elements.date,time=form.elements.time;
  assert(!form.elements.allowBackfill,'Backfill checkbox should be removed');
  const yesterday=addDaysIso(today(),-1),originalConfirm=window.confirm;
  let questions=0,accept=false;window.confirm=()=>{questions++;return accept};
  const openDate=()=>date.closest('.pickerWrap').querySelector('[data-picker-open]').click();
  const openTime=()=>time.closest('.pickerWrap').querySelector('[data-picker-open]').click();
  try{
   openDate();const originalDate=date.value;
   const day=$('pickerBody').querySelector('[data-picker-date="'+yesterday+'"]');
   assert(day&&!day.disabled,'Past date should be clickable');day.click();
   assert(questions===1&&date.value===originalDate&&activePicker?.kind==='date','Cancel must keep date and picker');
   accept=true;day.click();
   assert(questions===2&&date.value===yesterday&&!activePicker&&date.checkValidity(),'Accept must apply a valid past date');
   openTime();const option=$('pickerBody').querySelector('[data-picker-opt="07:00"]'),originalTime=time.value;
   accept=false;option.click();
   assert(questions===3&&time.value===originalTime&&activePicker?.kind==='select','Cancel must keep time and picker');
   accept=true;option.click();
   assert(questions===4&&time.value==='07:00'&&!activePicker&&time.checkValidity(),'Accept must apply past time');
   addParticipant(form,db.students[0]);
   form.requestSubmit();await settle();
   assert(db.schedules.length===1&&db.schedules[0].date===yesterday&&db.schedules[0].time==='07:00','Accepted past lesson must save');
  }finally{window.confirm=originalConfirm;closePicker()}
 });
 await test('Only past times ask, including today within the previous hour',()=>{
  const NativeDate=window.Date,originalConfirm=window.confirm;let questions=0,accept=false;
  window.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[2027,0,15,12,0,0]))}};
  window.confirm=()=>{questions++;return accept};
  try{
   createScheduleType='personal';openModal('Create lesson',makeForm('schedules'));
   const form=$('dialogBody').querySelector('form'),time=form.elements.time;
   time.closest('.pickerWrap').querySelector('[data-picker-open]').click();
   $('pickerBody').querySelector('[data-picker-opt="11:30"]').click();
   assert(questions===1&&time.value===''&&activePicker,'Earlier today must ask before applying');
   accept=true;$('pickerBody').querySelector('[data-picker-opt="07:00"]').click();
   assert(questions===2&&time.value==='07:00'&&!activePicker,'Accepted disabled native option must become selectable');
   time.closest('.pickerWrap').querySelector('[data-picker-open]').click();
   $('pickerBody').querySelector('[data-picker-opt="12:30"]').click();
   assert(questions===2&&time.value==='12:30'&&!activePicker,'Future time should apply without asking');
   form.elements.date.closest('.pickerWrap').querySelector('[data-picker-open]').click();
   $('pickerBody').querySelector('[data-picker-date="'+today()+'"]').click();
   assert(questions===2&&!activePicker,'Today with future time should not ask');
  }finally{window.Date=NativeDate;window.confirm=originalConfirm;closePicker()}
 });
 await test('Live lessons stay upcoming until their exact end time, with ended lessons in the middle',()=>{
  const NativeDate=window.Date;
  let clock=new NativeDate(2027,0,15,18,30).getTime();
  window.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[clock]))}};
  try{
   upcomingPanelExpanded=true;upcomingSoonExpanded=true;upcomingEndedExpanded=true;upcomingFutureExpanded=true;
   db.schedules=[
    lesson('ended',{date:today(),time:'14:00',durationMinutes:60}),
    lesson('live',{date:today(),time:'18:30',durationMinutes:120}),
    lesson('later',{date:today(),time:'21:00'}),
    lesson('untimed',{date:today(),time:''}),
    lesson('tomorrow'),lesson('day-after',{date:addDaysIso(today(),2)}),
    lesson('outside',{date:addDaysIso(today(),3)}),
    lesson('yesterday',{date:addDaysIso(today(),-1)})
   ];
   const sections=()=>[...$('upcoming').querySelectorAll('.upcomingSection')];
   const ids=section=>[...section.querySelectorAll('[data-act="viewLesson"]')].map(row=>row.dataset.id).join(',');
   renderUpcoming();let blocks=sections();
   assert(blocks.length===3,'Expected three sections');
   ['即將到來的課程','已結束的課程','未來的課程'].forEach((title,i)=>assert(blocks[i].querySelector('.upcomingSecHead').textContent.startsWith(title),'Wrong section order'));
   assert(ids(blocks[0])==='live,later,untimed','Live, later and untimed lessons must stay upcoming');
   assert(ids(blocks[1])==='ended','Only today’s ended lessons belong in the middle');
   assert(ids(blocks[2])==='tomorrow,day-after','Future section must contain only tomorrow and the day after');
   const groups=[...blocks[2].querySelectorAll('.upcomingDateGroup')];
   assert(groups.length===2&&groups.every(group=>group.querySelectorAll('.upcomingDateHead').length===1),'Each future date needs one group heading');
   assert(ids(groups[0])==='tomorrow'&&ids(groups[1])==='day-after','Lessons must belong to the correct date');
   assert(getComputedStyle(groups[1]).borderTopWidth==='4px','Date groups need a strong divider');
   assert([...blocks[2].querySelectorAll('.upcomingTimeTag')].every(el=>el.textContent==='10:00–11:00'),'Future rows should display time without repeating dates');
   assert(new Set(blocks.map(block=>getComputedStyle(block.querySelector('.upcomingSecHead')).backgroundColor)).size===3,'Course sections need distinct header colors');
   for(let i=0;i<5;i++)db.schedules.push(lesson('extra-'+i));
   upcomingFutureExpanded=false;renderUpcoming();
   assert(sections()[2].querySelectorAll('.upcomingDateHead').length===1,'Collapsed list should only label visible dates');
   click('toggleUpcomingFuture');
   assert(sections()[2].querySelectorAll('.upcomingDateHead').length===2,'Expanding must restore both date headings');
   assert(sections()[2].querySelectorAll('[data-act="viewLesson"]').length===7,'Expanded date groups must retain every lesson');
   assert(!blocks[0].querySelector('.dayBreak'),'Same-day lessons must not have date dividers');
   clock=new NativeDate(2027,0,15,20,30).getTime();renderUpcoming();blocks=sections();
   assert(ids(blocks[0])==='later,untimed','Lesson must leave upcoming at exact end');
   assert(ids(blocks[1])==='ended,live','Ended lessons must be sorted from earliest to latest');
   db.schedules.push(lesson('long',{date:today(),time:'13:00',durationMinutes:180}));renderUpcoming();
   assert(ids(sections()[1])==='long,ended,live','Ended lessons must sort by start time even when end times differ');
   db.schedules=[lesson('overnight',{date:addDaysIso(today(),-1),time:'23:30',durationMinutes:120})];
   clock=new NativeDate(2027,0,15,0,30).getTime();renderUpcoming();
   assert(ids(sections()[0])==='overnight','An ongoing overnight lesson must stay upcoming');
   db.schedules=[];renderUpcoming();
   assert(sections().every(section=>section.querySelector('.upcomingEmpty')),'Empty sections must have an empty state');
  }finally{
   window.Date=NativeDate;upcomingPanelExpanded=false;upcomingSoonExpanded=false;upcomingEndedExpanded=false;upcomingFutureExpanded=false;
  }
 });
 await test('Clicking a month calendar day opens add-lesson with that date only',()=>{
  const date=addDaysIso(today(),10);
  calendarDate=date;calendarView='month';render();
  const day=$('content').querySelector('.day[data-act="createFromCalendar"][data-date="'+date+'"]');
  assert(day,'找不到月曆日期格');
  day.click();
  assert(!$('overlay').hidden&&$('dialogTitle').textContent==='新增課程','未跳出新增課程');
  const form=$('dialogBody').querySelector('form');
  assert(form.elements.namedItem('mode')?.value==='personal','點擊後應預設個教課');
  assert(form.elements.date.value===date,'月曆未帶入日期');
  assert(form.elements.time.value==='','月曆不應預填時間');
  const asked=[];window.confirm=message=>{asked.push(message);return false};
  requestCloseModal();
  assert($('overlay').hidden&&asked.length===0,'新增課程關閉不應詢問');
  window.confirm=message=>{prompts.push(message);return true};
  $('content').querySelector('.day[data-date="'+date+'"] [data-act="openDay"]').click();
  assert(calendarView==='day'&&calendarDate===date,'點日期數字仍應進入日檢視');
 });
 await test('Clicking a week timeline slot prefills date and snapped time',()=>{
  const date=addDaysIso(today(),10);
  calendarDate=date;calendarView='week';render();
  const lane=$('content').querySelector('.weekDayLane[data-date="'+date+'"]');
  const slot=lane?.querySelector('.weekHourSlot[data-time="10:30"]');
  assert(slot,'找不到週檢視 10:30 時段格');
  slot.click();
  const first=$('dialogBody').querySelector('form');
  assert(!$('overlay').hidden&&first.elements.namedItem('mode')?.value==='personal','點擊後應預設個教課');
  assert(first.elements.namedItem('date').value===date,'週檢視未帶入日期');
  assert(first.elements.namedItem('time').value==='10:30','週檢視應依點擊位置帶入最接近的半點時間');
  const form=first;
  form.elements.time.value='14:00';
  syncPickerLabel(form.elements.time);
  assert(form.elements.time.value==='14:00','預填時間仍可調整');
  closeModal();
  const pastDate=addDaysIso(today(),-3);
  calendarDate=pastDate;calendarView='week';render();
  const pastSlot=$('content').querySelector('.weekDayLane[data-date="'+pastDate+'"] .weekHourSlot[data-time="13:00"]');
  assert(pastSlot,'找不到過去日期的 13:00 時段格');
  pastSlot.click();
  const pastForm=$('dialogBody').querySelector('form');
  assert(pastForm.elements.date.value===pastDate&&pastForm.elements.time.value==='13:00','點擊過去時段格也應直接帶入時間');
  closeModal();
  assert(!allowBackfill,'關閉視窗後應重設補登旗標');
 });
 await test('Today is visually highlighted in both month and week views',()=>{
  const cur=today(),other=addDaysIso(cur,1);
  calendarDate=cur;calendarView='month';render();
  const mToday=$('content').querySelector('.day.isToday[data-date="'+cur+'"]');
  const mOther=$('content').querySelector('.day[data-date="'+other+'"]');
  assert(mToday&&mOther,'月檢視應標記今日格');
  assert(getComputedStyle(mToday).backgroundColor!==getComputedStyle(mOther).backgroundColor,'月檢視今日背景色應與他日不同');
  calendarView='week';render();
  const wHead=$('content').querySelector('.weekDayHead.isToday');
  const wLane=$('content').querySelector('.weekDayLane.isToday[data-date="'+cur+'"]');
  const wOther=$('content').querySelector('.weekDayLane:not(.isToday)');
  assert(wHead&&wLane&&wOther,'週檢視表頭與日欄應標記今日');
  assert(getComputedStyle(wLane).backgroundColor!==getComputedStyle(wOther).backgroundColor,'週檢視今日背景色應與他日不同');
 });
 await test('Dragging down on week timeline prefills start time and duration',()=>{
  const date=addDaysIso(today(),10);
  calendarDate=date;calendarView='week';render();
  const lane=$('content').querySelector('.weekDayLane[data-date="'+date+'"]');
  const slot13=lane?.querySelector('.weekHourSlot[data-time="13:00"]');
  assert(lane&&slot13,'找不到週檢視 13:00 時段格');
  lane.getBoundingClientRect=()=>({top:0,left:0,right:100,bottom:600,width:100,height:600,x:0,y:0,toJSON(){}});
  slot13.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,buttons:1,clientX:50,clientY:210}));
  document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,button:0,buttons:1,clientX:50,clientY:285}));
  const ghost=lane.querySelector('.calendarDragGhost');
  assert(ghost&&ghost.textContent.includes('13:00–15:00'),'拖曳時應顯示起訖時間預覽');
  document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,buttons:0,clientX:50,clientY:285}));
  assert(!lane.querySelector('.calendarDragGhost'),'放開滑鼠後應清除預覽框');
  const form=$('dialogBody').querySelector('form');
  assert(!$('overlay').hidden&&form.elements.mode.value==='personal','拖曳放開應開啟預設個教課新增視窗');
  assert(form.elements.date.value===date,'拖曳應帶入日期');
  assert(form.elements.time.value==='13:00','拖曳應帶入開始時間 13:00');
  assert(form.elements.durationMinutes.value==='120','13:00 拖到 15:00 應帶入 120 分鐘（2 小時）');
  closeModal();
  calendarDragSuppressClickUntil=0;
  slot13.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,buttons:1,clientX:50,clientY:210}));
  document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,button:0,buttons:1,clientX:50,clientY:560}));
  document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,buttons:0,clientX:50,clientY:560}));
  assert($('dialogBody').querySelector('form').elements.durationMinutes.value==='240','拖曳超過 4 小時應自動夾在最大時數 240 分鐘');
  closeModal();
  calendarDragSuppressClickUntil=0;
  slot13.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,buttons:1,clientX:50,clientY:210}));
  document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,button:0,buttons:1,clientX:50,clientY:260}));
  document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,buttons:0,clientX:50,clientY:260}));
  assert($('overlay').hidden&&!lane.querySelector('.calendarDragGhost'),'按 Escape 應取消拖曳不開視窗');
 });
 await test('日檢視拖曳帶入日期、起始時間、時數與起始欄的教練',()=>{
  const date=addDaysIso(today(),-3);
  calendarDate=date;calendarView='day';dayShowIdleCoaches=true;render();
  const slot=(coach,time)=>$('content').querySelector('.dayHourSlot[data-coach-id="'+coach+'"][data-time="'+time+'"]');
  const mouse=(target,event,x,y,buttons)=>target.dispatchEvent(new MouseEvent(event,{bubbles:true,button:0,buttons,clientX:x,clientY:y}));
  const first=slot('c2','13:00'),last=slot('c1','15:00');
  assert(first&&last,'日檢視應有各教練的半小時格');
  const lane=first.closest('.dayCoachLane');
  const start=first.getBoundingClientRect(),end=last.getBoundingClientRect();
  const x=start.left+start.width/2,endX=end.left+end.width/2;
  mouse(first,'mousedown',x,start.top+1,1);
  mouse(last,'mousemove',endX,end.top+1,1);
  const ghost=lane.querySelector('.calendarDragGhost');
  assert(ghost?.textContent.includes('13:00–15:00')&&ghost.textContent.includes('2 小時'),'預覽應對齊半小時邊界，並留在原本教練欄');
  mouse(last,'mouseup',endX,end.top+1,0);
  mouse(last,'click',endX,end.top+1,0);
  const form=()=>$('dialogBody').querySelector('form');
  const checkDraft=()=>{
   const fields=form()?.elements;
   assert(!$('overlay').hidden&&$('dialogTitle').textContent==='新增課程','放開應開啟新增課程');
   assert(fields.date.value===date&&fields.time.value==='13:00'&&fields.durationMinutes.value==='120','應帶入日期、13:00 和 120 分鐘');
   assert(fields.coachId.value==='c2'&&fields.coachId.selectedOptions[0].textContent==='測試教練乙','應預選起始欄的教練姓名');
  };
  assert(!lane.querySelector('.calendarDragGhost'),'完成拖曳應移除預覽');
  checkDraft();
  form().querySelector('[data-mode="group"]').click();
  checkDraft();
  closeModal();
  assert(!allowBackfill,'關閉視窗後應重設補登旗標');

  const later=slot('c2','15:00');
  mouse(later,'mousedown',x,end.top+1,1);
  mouse(first,'mousemove',x,start.top+1,1);
  mouse(first,'mouseup',x,start.top+1,0);
  mouse(first,'click',x,start.top+1,0);
  checkDraft();
  closeModal();
  mouse(first,'mousedown',x,start.top+1,1);
  mouse(first,'mousemove',x,start.top+12,1);
  document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  mouse(first,'mouseup',x,start.top+12,0);
  mouse(first,'click',x,start.top+12,0);
  assert($('overlay').hidden&&!lane.querySelector('.calendarDragGhost'),'Escape 應取消拖曳，放開也不應開啟表單');
 });
 await test('手機觸控在週檢視與日檢視可長按拖曳新增課程',async()=>{
  const fireTouch=(target,type,x,y)=>{
   const ev=new Event(type,{bubbles:true,cancelable:true});
   const pt={clientX:x,clientY:y};
   Object.defineProperty(ev,'touches',{value:type==='touchend'||type==='touchcancel'?[]:[pt]});
   Object.defineProperty(ev,'changedTouches',{value:[pt]});
   target.dispatchEvent(ev);
   return ev;
  };
  const date=addDaysIso(today(),10);
  calendarDate=date;calendarView='week';render();
  const weekLane=$('content').querySelector('.weekDayLane[data-date="'+date+'"]');
  const slot13=weekLane?.querySelector('.weekHourSlot[data-time="13:00"]');
  assert(weekLane&&slot13,'找不到週檢視 13:00 時段格');
  weekLane.getBoundingClientRect=()=>({top:0,left:0,right:100,bottom:600,width:100,height:600,x:0,y:0,toJSON(){}});
  fireTouch(slot13,'touchstart',50,210);
  fireTouch(document,'touchmove',50,285);
  fireTouch(document,'touchend',50,285);
  assert(!calendarDrag&&$('overlay').hidden,'週檢視未長按直接滑動不應誤啟動拖曳新增');
  fireTouch(slot13,'touchstart',50,210);
  await new Promise(resolve=>setTimeout(resolve,TOUCH_DRAG_HOLD_MS+60));
  assert(calendarDrag?.isTouch&&weekLane.querySelector('.calendarDragGhost')?.textContent.includes('13:00–14:00'),'週檢視長按後應啟動拖曳並顯示預設時段預覽');
  const moveEv=fireTouch(document,'touchmove',50,285);
  assert(moveEv.defaultPrevented,'週檢視觸控拖曳中應阻止頁面捲動');
  assert(weekLane.querySelector('.calendarDragGhost')?.textContent.includes('13:00–15:00'),'週檢視觸控向下拖曳應更新起訖時間預覽');
  fireTouch(document,'touchend',50,285);
  assert(!weekLane.querySelector('.calendarDragGhost'),'週檢視放開手指後應移除預覽');
  const weekForm=$('dialogBody').querySelector('form');
  assert(!$('overlay').hidden&&weekForm?.elements.date.value===date&&weekForm.elements.time.value==='13:00'&&weekForm.elements.durationMinutes.value==='120','週檢視觸控拖曳放開應帶入日期、13:00 與 120 分鐘');
  closeModal();
  slot13.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,clientX:50,clientY:285}));
  assert($('overlay').hidden,'觸控拖曳放開後的合成 click 應被抑制');
  calendarDragSuppressClickUntil=0;
  fireTouch(slot13,'touchstart',50,210);
  await new Promise(resolve=>setTimeout(resolve,TOUCH_DRAG_HOLD_MS+60));
  fireTouch(document,'touchcancel',50,210);
  assert(!calendarDrag&&!weekLane.querySelector('.calendarDragGhost')&&$('overlay').hidden,'touchcancel 應取消週檢視觸控拖曳');

  const dayDate=addDaysIso(today(),4);
  calendarDate=dayDate;calendarView='day';dayShowIdleCoaches=true;render();
  const daySlot=(coach,time)=>$('content').querySelector('.dayHourSlot[data-coach-id="'+coach+'"][data-time="'+time+'"]');
  const first=daySlot('c2','13:00'),last=daySlot('c1','15:00'),later=daySlot('c2','15:00');
  assert(first&&last&&later,'日檢視應有各教練的半小時格');
  const dayLane=first.closest('.dayCoachLane');
  first.scrollIntoView({block:'center'});
  const start=first.getBoundingClientRect(),end=last.getBoundingClientRect();
  const x=start.left+start.width/2,endX=end.left+end.width/2;
  fireTouch(first,'touchstart',x,start.top+1);
  fireTouch(document,'touchmove',x,end.top+1);
  fireTouch(document,'touchend',x,end.top+1);
  assert(!calendarDrag&&$('overlay').hidden,'日檢視未長按直接滑動不應誤啟動拖曳新增');
  fireTouch(first,'touchstart',x,start.top+1);
  await new Promise(resolve=>setTimeout(resolve,TOUCH_DRAG_HOLD_MS+60));
  assert(calendarDrag?.isTouch&&dayLane.querySelector('.calendarDragGhost'),'日檢視長按後應啟動拖曳並顯示預覽');
  const dayMoveEnd=last.getBoundingClientRect();
  const dayMoveEv=fireTouch(document,'touchmove',dayMoveEnd.left+dayMoveEnd.width/2,dayMoveEnd.top+1);
  assert(dayMoveEv.defaultPrevented,'日檢視觸控拖曳中應阻止頁面捲動');
  const dayGhost=dayLane.querySelector('.calendarDragGhost');
  assert(dayGhost?.textContent.includes('13:00–15:00')&&dayGhost.textContent.includes('2 小時'),'日檢視觸控拖曳預覽應留在原本教練欄並顯示 13:00–15:00');
  fireTouch(document,'touchend',dayMoveEnd.left+dayMoveEnd.width/2,dayMoveEnd.top+1);
  const dayFields=$('dialogBody').querySelector('form')?.elements;
  assert(!$('overlay').hidden&&dayFields?.date.value===dayDate&&dayFields.time.value==='13:00'&&dayFields.durationMinutes.value==='120'&&dayFields.coachId.value==='c2','日檢視觸控拖曳放開應帶入日期、13:00、120 分鐘與起始欄教練');
  closeModal();
  calendarDragSuppressClickUntil=0;
  const upStart=later.getBoundingClientRect();
  const upX=upStart.left+upStart.width/2;
  fireTouch(later,'touchstart',upX,upStart.top+1);
  await new Promise(resolve=>setTimeout(resolve,TOUCH_DRAG_HOLD_MS+60));
  const upEnd=first.getBoundingClientRect();
  fireTouch(document,'touchmove',upX,upEnd.top+1);
  fireTouch(document,'touchend',upX,upEnd.top+1);
  const upFields=$('dialogBody').querySelector('form')?.elements;
  assert(!$('overlay').hidden&&upFields?.date.value===dayDate&&upFields.time.value==='13:00'&&upFields.durationMinutes.value==='120'&&upFields.coachId.value==='c2','日檢視觸控向上拖曳也應帶入 13:00、120 分鐘與起始欄教練');
  closeModal();
 });
 await test('日檢視可以點空堂新增，既有課程開啟課程詳情',()=>{
  const date=addDaysIso(today(),3);
  db.schedules=[lesson('assigned',{date}),lesson('pending',{date,coachId:'',coachName:''})];
  calendarDate=date;calendarView='day';render();
  for(const coachId of ['c1','']){
   const slot=$('content').querySelector('.dayHourSlot[data-coach-id="'+coachId+'"][data-time="11:00"]');
   assert(slot,'找不到空堂時間格');
   slot.click();
   const fields=$('dialogBody').querySelector('form')?.elements;
   assert(fields?.date.value===date&&fields.time.value==='11:00'&&fields.coachId.value===coachId,'教練欄應預選教練，待確認欄應留白');
   closeModal();
  }
  const block=$('content').querySelector('.dayLessonBlock[data-id="assigned"]');
  block.click();
  assert(!$('overlay').hidden&&$('dialogBody').querySelector('.detailWrap')&&$('dialogBody').querySelector('[data-act="edit"][data-id="assigned"]')&&$('dialogBody').querySelector('[data-act="delete"][data-id="assigned"]'),'點擊既有課程應開啟課程詳情與編輯／刪除操作');
  assert(getComputedStyle(block).outlineStyle==='none','點擊後課程卡片不應顯示選取外框');
 });
 await test('週檢視與日檢視可按下課程後直接拖曳改時間',async()=>{
  let date=addDaysIso(today(),7);
  while(new Date(date+'T12:00:00').getDay()!==3)date=addDaysIso(date,1);
  const nextDate=addDaysIso(date,1);
  db.schedules=[
   lesson('solo',{date,time:'10:00',durationMinutes:60}),
   lesson('lin',{date,time:'18:00',coachId:'c1',coachName:'測試教練甲',participants:[{id:'s1',name:'測試學生甲'}]}),
   lesson('chen',{date,time:'18:00',coachId:'c2',coachName:'測試教練乙',participants:[{id:'s2',name:'測試學生乙'}]})
  ];
  const waitSave=async()=>{await settle();await settle();await new Promise(resolve=>setTimeout(resolve,280));lessonMoveSuppressClickUntil=0;if(!$('overlay').hidden)closeModal()};
  const drag=async(el,toX,toY)=>{
   const rect=el.getBoundingClientRect();
   const fromX=rect.left+Math.min(12,rect.width/2),fromY=rect.top+Math.min(10,rect.height/2);
   el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,buttons:1,clientX:fromX,clientY:fromY}));
   document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,button:0,buttons:1,clientX:toX,clientY:toY}));
   document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,buttons:0,clientX:toX,clientY:toY}));
   await waitSave();
  };
  calendarDate=date;calendarView='week';render();
  const solo=$('content').querySelector('.weekBlock[data-id="solo"]');
  assert(solo,'找不到單堂週課程');
  const lane=$('content').querySelector('.weekDayLane[data-date="'+date+'"]');
  const nextLane=$('content').querySelector('.weekDayLane[data-date="'+nextDate+'"]');
  assert(lane&&nextLane,'週檢視應同時顯示相鄰兩天');
  const hourH=parseFloat(getComputedStyle($('content').querySelector('.weekBoardGrid')).getPropertyValue('--hour-h'))||50;
  const soloRect=solo.getBoundingClientRect();
  solo.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,buttons:1,clientX:soloRect.left+12,clientY:soloRect.top+10}));
  assert(selectedCalendarLessonId==='solo'&&solo.classList.contains('isSelected'),'按下課程應立即鎖定');
  document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,button:0,buttons:1,clientX:soloRect.left+12,clientY:soloRect.top+10+hourH}));
  assert($('content').querySelector('.calendarDragGhost'),'尚未放開滑鼠就應能開始拖曳');
  document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,buttons:0,clientX:soloRect.left+12,clientY:soloRect.top+10+hourH}));
  assert(db.schedules.find(s=>s.id==='solo').time==='11:00'&&$('content').querySelector('.weekBlock[data-id="solo"]'),'放開後應立刻更新時段');
  await waitSave();
  assert(db.schedules.find(s=>s.id==='solo').time==='11:00'&&db.schedules.find(s=>s.id==='solo').durationMinutes===60,'拖曳應只改開始時間並保留時數');
  document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true}));
  assert(db.schedules.find(s=>s.id==='solo').time==='10:00','按 Ctrl+Z 應立刻復原上一步拖曳');
  await waitSave();
  assert(db.schedules.find(s=>s.id==='solo').time==='10:00','按 Ctrl+Z 應復原上一步拖曳');
  const realClick=(el,dx=12,dy=10)=>{
   const r=el.getBoundingClientRect();
   const x=r.left+Math.min(dx,r.width/2),y=r.top+Math.min(dy,r.height/2);
   el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,buttons:1,clientX:x,clientY:y}));
   document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,buttons:0,clientX:x,clientY:y}));
   assert(el.isConnected,'放開滑鼠未拖曳時不應重建 DOM，否則瀏覽器不會觸發 click');
   el.dispatchEvent(new MouseEvent('click',{bubbles:true,button:0,clientX:x,clientY:y}));
  };
  const soloClick=$('content').querySelector('.weekBlock[data-id="solo"]');
  realClick(soloClick);
  assert(!$('overlay').hidden&&$('dialogBody').querySelector('.detailWrap')&&$('dialogBody').querySelector('[data-act="edit"][data-id="solo"]')&&$('dialogBody').querySelector('[data-act="delete"][data-id="solo"]')&&$('dialogBody').textContent.includes('同時段重疊的其他教練'),'週檢視點擊課程應開啟課程詳情與編輯／刪除操作');
  closeModal();
  const cluster=$('content').querySelector('.weekBlock.slotGroup');
  assert(cluster,'同時段多堂應合併顯示');
  const clusterHead=cluster.querySelector('.slotGroupHead');
  assert(clusterHead,'同時段卡片應有標題列');
  const headRect=clusterHead.getBoundingClientRect();
  clusterHead.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,buttons:1,clientX:headRect.left+8,clientY:headRect.top+4}));
  document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,button:0,buttons:1,clientX:headRect.left+8,clientY:headRect.top+4+hourH}));
  assert(!lessonMoveDrag&&!$('content').querySelector('.calendarDragGhost'),'未選到單一教練或課程條時，拖曳同時段卡片不應移動任何課程');
  document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,buttons:0,clientX:headRect.left+8,clientY:headRect.top+4+hourH}));
  assert(db.schedules.find(s=>s.id==='lin').time==='18:00'&&db.schedules.find(s=>s.id==='chen').time==='18:00','拖曳同時段外框後各堂時間應維持不變');
  realClick(cluster);
  assert(!$('overlay').hidden&&$('dialogBody').querySelector('.detailWrap')&&$('dialogTitle').textContent.includes('課程明細')&&$('dialogBody').querySelector('[data-act="edit"][data-id="lin"]')&&$('dialogBody').querySelector('[data-act="edit"][data-id="chen"]'),'點擊同時段卡片應開啟課程明細畫面');
  closeModal();
  const linPill=$('content').querySelector('.slotCoachPill[data-id="lin"]');
  assert(linPill,'同時段應顯示可點選的教練');
  const pillRect=linPill.getBoundingClientRect();
  linPill.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,buttons:1,clientX:pillRect.left+8,clientY:pillRect.top+4}));
  assert(selectedCalendarLessonId==='lin'&&linPill.classList.contains('isSelected'),'按下教練名稱應立即鎖定該堂');
  assert(!$('content').querySelector('.slotCoachPill[data-id="chen"]').classList.contains('isSelected'),'其他同時段課程不應一起被選取');
  document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,buttons:0,clientX:pillRect.left+8,clientY:pillRect.top+4}));
  assert(linPill.isConnected,'點選教練名稱放開後原按鈕應保留在 DOM 中');
  linPill.dispatchEvent(new MouseEvent('click',{bubbles:true,button:0,clientX:pillRect.left+8,clientY:pillRect.top+4}));
  assert(!$('overlay').hidden&&$('dialogBody').querySelector('.detailWrap')&&$('dialogBody').querySelector('[data-act="edit"][data-id="lin"]')&&$('dialogBody').textContent.includes('測試學生甲')&&$('dialogBody').textContent.includes('同時段重疊的其他教練'),'點擊教練名稱應開啟該堂詳情畫面');
  closeModal();
  const selectedPill=$('content').querySelector('.slotCoachPill[data-id="lin"]');
  const dest=$('content').querySelector('.weekDayLane[data-date="'+nextDate+'"]').getBoundingClientRect();
  await drag(selectedPill,dest.left+dest.width/2,pillRect.top+Math.min(10,pillRect.height/2)+hourH);
  const moved=db.schedules.find(s=>s.id==='lin'),stayed=db.schedules.find(s=>s.id==='chen');
  assert(moved.date===nextDate&&moved.time==='19:00','鎖定課程應可拖到其他日期與時間，實際為 '+moved.date+' '+moved.time);
  assert(stayed.date===date&&stayed.time==='18:00','同時段其他課程應留在原處');
  calendarView='day';calendarDate=date;render();
  const dayBlock=$('content').querySelector('.dayLessonBlock[data-id="chen"]');
  assert(dayBlock,'日檢視應顯示課程');
  realClick(dayBlock);
  assert(!$('overlay').hidden&&$('dialogBody').querySelector('.detailWrap')&&$('dialogBody').querySelectorAll('.detailCard').length===1&&$('dialogBody').querySelector('[data-act="edit"][data-id="chen"]')&&$('dialogBody').querySelector('[data-act="delete"][data-id="chen"]')&&$('dialogBody').textContent.includes('測試學生乙')&&!$('dialogBody').textContent.includes('同時段重疊的其他教練'),'日檢視點擊課程應只顯示該堂課程詳情');
  closeModal();
  const dayHourH=parseFloat(getComputedStyle($('content').querySelector('.dayBoardInner')).getPropertyValue('--hour-h'))||76;
  const dayRect=dayBlock.getBoundingClientRect();
  dayBlock.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0,buttons:1,clientX:dayRect.left+12,clientY:dayRect.top+10}));
  assert(selectedCalendarLessonId==='chen'&&dayBlock.classList.contains('isSelected'),'日檢視按下課程應立即鎖定');
  document.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,button:0,buttons:1,clientX:dayRect.left+12,clientY:dayRect.top+10-2*dayHourH}));
  document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,buttons:0,clientX:dayRect.left+12,clientY:dayRect.top+10-2*dayHourH}));
  await waitSave();
  assert(db.schedules.find(s=>s.id==='chen').time==='18:00','按 Escape 應取消拖曳');
  const ready=$('content').querySelector('.dayLessonBlock[data-id="chen"]');
  assert(ready.classList.contains('isSelected'),'取消拖曳後應維持選取');
  const readyRect=ready.getBoundingClientRect();
  await drag(ready,readyRect.left+12,readyRect.top+Math.min(10,readyRect.height/2)-2*dayHourH);
  assert(db.schedules.find(s=>s.id==='chen').time==='16:00'&&db.schedules.find(s=>s.id==='chen').date===date,'日檢視拖曳應更新該堂時間');
  assert(!selectedCalendarLessonId&&!$('content').querySelector('.dayLessonBlock[data-id="chen"]').classList.contains('isSelected'),'拖曳放開後課程應恢復一般顯示狀態');
  const undoToast=$('toasts').querySelector('.toast.hasAction.actionOnly');
  const undoBtn=undoToast?.querySelector('.toastAction');
  assert(undoToast&&undoBtn&&undoBtn.textContent==='復原'&&!undoToast.querySelector('.toastMsg'),'拖曳移動後下方應只顯示「復原」選項，不帶其他文字');
  undoBtn.click();
  assert(db.schedules.find(s=>s.id==='chen').time==='18:00','點擊提示條「復原」應立刻還原上一步');
  await waitSave();
  assert(db.schedules.find(s=>s.id==='chen').time==='18:00','點擊提示條「復原」後應保持還原結果');
  const fireTouch=(target,type,x,y)=>{
   const ev=new Event(type,{bubbles:true,cancelable:true});
   const pt={clientX:x,clientY:y};
   Object.defineProperty(ev,'touches',{value:type==='touchend'?[]:[pt]});
   Object.defineProperty(ev,'changedTouches',{value:[pt]});
   target.dispatchEvent(ev);
  };
  const touchCard=$('content').querySelector('.dayLessonBlock[data-id="chen"]');
  const tr=touchCard.getBoundingClientRect();
  fireTouch(touchCard,'touchstart',tr.left+12,tr.top+10);
  fireTouch(document,'touchmove',tr.left+12,tr.top+10-2*dayHourH);
  fireTouch(document,'touchend',tr.left+12,tr.top+10-2*dayHourH);
  await waitSave();
  assert(db.schedules.find(s=>s.id==='chen').time==='18:00'&&!lessonMoveDrag,'觸控未長按直接滑動不應誤拖曳課程');
  const holdCard=$('content').querySelector('.dayLessonBlock[data-id="chen"]');
  const hr=holdCard.getBoundingClientRect();
  fireTouch(holdCard,'touchstart',hr.left+12,hr.top+10);
  await new Promise(resolve=>setTimeout(resolve,TOUCH_DRAG_HOLD_MS+60));
  assert(lessonMoveDrag&&$('content').querySelector('.calendarDragGhost'),'觸控長按後應啟動拖曳並顯示預覽');
  fireTouch(document,'touchmove',hr.left+12,hr.top+10-2*dayHourH);
  fireTouch(document,'touchend',hr.left+12,hr.top+10-2*dayHourH);
  assert(db.schedules.find(s=>s.id==='chen').time==='16:00','觸控長按拖曳放開應更新課程時間');
  await waitSave();
  const touchUndoBtn=$('toasts').querySelector('.toast.hasAction .toastAction');
  assert(touchUndoBtn,'觸控拖曳完成後應顯示復原按鈕');
  touchUndoBtn.click();
  await waitSave();
  assert(db.schedules.find(s=>s.id==='chen').time==='18:00','觸控拖曳後點復原應還原原時間');
  db.schedules=[
   lesson('am',{date,time:'18:30',coachId:'c1',coachName:'測試教練甲',participants:[{id:'s1',name:'測試學生甲'}]}),
   lesson('pm',{date,time:'18:30',coachId:'c1',coachName:'測試教練甲',participants:[{id:'s2',name:'測試學生乙'}]})
  ];
  calendarView='week';calendarDate=date;render();
  const sameCoachPill=$('content').querySelector('.slotCoachPill[data-id="pm"]');
  assert(sameCoachPill,'同一教練同時段應列出各堂');
  sameCoachPill.click();
  assert(!$('overlay').hidden&&$('dialogBody').querySelector('.detailWrap')&&$('dialogBody').querySelector('[data-act="edit"][data-id="pm"]')&&$('dialogBody').textContent.includes('測試學生乙'),'同一教練同時段點擊應直接開啟該堂詳情畫面');
  closeModal();
 });
 await test('Arrow keys move the calendar to the previous or next period',()=>{
  const press=key=>document.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
  const start=today();
  calendarDate=start;calendarView='month';tab='overview';render();
  click('next');const nextMonth=calendarDate;
  calendarDate=start;render();
  press('ArrowRight');
  assert(calendarDate===nextMonth,'月檢視按右鍵應切到下一個月');
  press('ArrowLeft');
  assert(calendarDate===start,'月檢視按左鍵應回到原本月份');
  calendarView='week';calendarDate=start;render();
  click('next');const nextWeek=calendarDate;
  calendarDate=start;render();
  press('ArrowRight');
  assert(calendarDate===nextWeek,'週檢視按右鍵應切到下一週');
  calendarView='day';calendarDate=start;render();
  press('ArrowRight');
  assert(calendarDate===addDaysIso(start,1),'日檢視按右鍵應切到下一天');
  press('ArrowLeft');
  assert(calendarDate===start,'日檢視按左鍵應回到當天');
  tab='schedules';view='list';render();
  press('ArrowRight');
  assert(calendarDate===start,'列表檢視按左右鍵不應切換行事曆');
  tab='overview';view='calendar';calendarView='month';filterOpen=true;render();
  const field=$('content').querySelector('.filters input,.filters select');
  assert(field,'找不到篩選欄位');
  field.focus();
  field.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  assert(calendarDate===start,'在篩選欄位按左右鍵不應切換行事曆');
  filterOpen=false;render();
  const day=$('content').querySelector('.day[data-act="createFromCalendar"]');
  assert(day,'找不到月曆日期格');
  day.click();
  assert(!$('overlay').hidden,'應開啟新增課程視窗');
  press('ArrowRight');
  assert(calendarDate===start,'開啟視窗時按左右鍵不應切換行事曆');
  closeModal();
 });
 await test('Number keys switch day week month views and T jumps to today',()=>{
  const press=key=>document.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
  calendarView='month';calendarDate=addDaysIso(today(),10);tab='overview';view='calendar';render();
  press('1');
  assert(calendarView==='day'&&$('content').querySelector('.calendar.daily'),'按 1 應切到日檢視');
  press('2');
  assert(calendarView==='week'&&$('content').querySelector('.weekDayLane'),'按 2 應切到週檢視');
  press('3');
  assert(calendarView==='month'&&$('content').querySelector('.calendar .day'),'按 3 應切到月檢視');
  press('t');
  assert(calendarDate===today(),'按 T 應跳回今天');
  tab='schedules';view='list';calendarView='month';render();
  press('2');
  assert(view==='calendar'&&calendarView==='week','在列表按 2 應切到週檢視行事曆');
  tab='overview';view='calendar';calendarView='month';calendarDate=addDaysIso(today(),10);filterOpen=true;render();
  const field=$('content').querySelector('.filters input,.filters select');
  assert(field,'找不到篩選欄位');
  field.focus();
  field.dispatchEvent(new KeyboardEvent('keydown',{key:'1',bubbles:true}));
  assert(calendarView==='month','在篩選欄位按 1 不應切換檢視');
  field.dispatchEvent(new KeyboardEvent('keydown',{key:'t',bubbles:true}));
  assert(calendarDate===addDaysIso(today(),10),'在篩選欄位按 T 不應跳回今天');
  filterOpen=false;calendarDate=addDaysIso(today(),10);render();
  const day=$('content').querySelector('.day[data-act="createFromCalendar"]');
  assert(day,'找不到月曆日期格');
  day.click();
  assert(!$('overlay').hidden,'應開啟新增課程視窗');
  press('1');
  assert(calendarView==='month','開啟視窗時按 1 不應切換檢視');
  press('t');
  assert(calendarDate===addDaysIso(today(),10),'開啟視窗時按 T 不應跳回今天');
  closeModal();
 });
 await test('指定教練可匯出該月個教、團體課與育樂營明細',()=>{
  const month=today().slice(0,7);
  const day=month+'-10';
  coachHoursMonth=month;
  db.schedules=[
   lesson('p1',{date:day,time:'18:00',durationMinutes:60}),
   lesson('g1',{date:day,time:'16:00',durationMinutes:90,mode:'group',courseName:'初階班',participants:[{id:'s1',name:'測試學生甲'},{id:'s2',name:'測試學生乙'}]}),
   lesson('camp1',{date:day,time:'09:00',durationMinutes:180,mode:'group',groupType:'camp',courseName:'寒假營',seriesId:'ser1',participants:[{id:'s1',name:'測試學生甲'},{id:'s2',name:'測試學生乙'}]}),
   lesson('other',{date:day,time:'11:00',coachId:'c2',coachName:'測試教練乙'})
  ];
  const detail=coachHoursDetail('c1');
  assert(detail.rows.length===3,'應列出該教練三堂課');
  assert(detail.kinds.personal.count===1&&detail.kinds.group.count===1&&detail.kinds.camp.count===1,'育樂營應單獨統計');
  assert(detail.minutes===330,'時數應加總個教、團體課與育樂營');
  assert(detail.amount===payFromMinutes(500,330),'總金額應與總表同一算法');
  assert(detail.rows.some(row=>row.kind==='camp'&&row.subject.includes('寒假營')&&row.subject.includes('2 人')),'育樂營應含課名與人數');
  assert(detail.rows.some(row=>row.kind==='personal'&&row.subject==='測試學生甲'),'個教應列學生姓名');
  const all=coachHoursForMonth().find(entry=>entry.id==='c1');
  assert(all.amount===detail.amount,'指定教練合計應與總表該列相同');
  assert(all.personalMinutes===60&&all.groupMinutes===90&&all.campMinutes===180,'總表應拆開個教、團體課、育樂營時數');
  tab='coaches';render();
  const allBtn=document.querySelector('[data-act="exportCoachHours"]');
  const pickBtn=document.querySelector('[data-act="exportCoachHoursPick"]');
  assert(allBtn&&allBtn.textContent.includes('匯出全部'),'總表按鈕應改為匯出全部');
  assert(pickBtn&&pickBtn.textContent.includes('匯出指定教練'),'應有匯出指定教練按鈕');
  const saved=downloadFile;
  const files=[];
  downloadFile=(file,name)=>files.push({file,name});
  try{
   allBtn.click();
   assert(files[0]?.name==='教練時數-'+month+'.xlsx','匯出全部檔名應含月份');
   pickBtn.click();
   const form=$('dialogBody').querySelector('form[data-export-coach-hours]');
   assert(form,'應開啟指定教練視窗');
   form.requestSubmit();
   assert(files[1]?.name==='教練時數-測試教練甲-'+month+'.xlsx','指定教練檔名應含教練與月份');
   assert(files.every(item=>item.file.type.includes('spreadsheet')),'應為 Excel 檔');
  }finally{
   downloadFile=saved;
   closeModal();
  }
 });
 await test('兩種 Excel 逐堂使用開團金額，只有未填金額的 0 標紅',async()=>{
  const month=today().slice(0,7),day=month+'-10';
  coachHoursMonth=month;
  const hosted=(id,time,patch={})=>lesson(id,{date:day,time,mode:'group',groupType:'regular',courseName:id,courtCount:2,...patch});
  db.coaches[0].name='大維';
  delete db.coaches[1].hourlyRate;
  db.schedules=[
   lesson('ordinary',{date:day,time:'08:00'}),
   hosted('開團已填','10:00',{hostedAmount:1234.5}),
   hosted('開團未填','12:00',{groupType:'camp'}),
   hosted('開團填零','14:00',{hostedAmount:0}),
   hosted('無時薪教練開團','16:00',{coachId:'c2',coachName:'測試教練乙',hostedAmount:700}),
   lesson('noRate',{date:day,time:'18:00',coachId:'c2',coachName:'測試教練乙'})
  ];
  const report=coachHoursReport(),detail=coachHoursDetail('c1');
  assert(report.amount===2434.5&&report.hostedAmount===1934.5&&report.hostedMinutes===240,'總表應加上輸入金額，不以時薪計算開團');
  assert(report.campMinutes===0&&detail.kinds.hosted.count===3&&detail.kinds.camp.count===0,'育樂營模式的開團也應獨立分類');
  assert(detail.amount===1734.5&&coachHoursDetail('c2').amount===700,'沒有時薪的教練仍應計入開團金額');
  const files=[],saved=downloadFile;
  downloadFile=blob=>files.push(blob);
  try{exportCoachHours();exportCoachHoursDetail('c1')}finally{downloadFile=saved}
  async function unpack(blob){
   const bytes=new Uint8Array(await blob.arrayBuffer()),view=new DataView(bytes.buffer),decoder=new TextDecoder();
   const files=new Map();
   for(let p=0;view.getUint32(p,true)===0x04034b50;){
    const size=view.getUint32(p+18,true),len=view.getUint16(p+26,true),extra=view.getUint16(p+28,true);
    const start=p+30+len+extra;
    const path=decoder.decode(bytes.subarray(p+30,p+30+len));
    const doc=new DOMParser().parseFromString(decoder.decode(bytes.subarray(start,start+size)),'application/xml');
    assert(!doc.querySelector('parsererror'),path+' XML 格式錯誤');
    files.set(path,doc);p=start+size;
   }
   const sheet=files.get('xl/worksheets/sheet1.xml'),styles=files.get('xl/styles.xml');
   const find=text=>[...sheet.querySelectorAll('c')].find(cell=>cell.textContent===text);
   const rowCell=(text,col)=>find(text)?.parentElement.querySelector('c[r="'+col+find(text).getAttribute('r').slice(1)+'"]');
   const value=cell=>cell?.querySelector('v')?.textContent;
   const color=cell=>{
    const fontId=styles.querySelector('cellXfs').children[Number(cell.getAttribute('s'))].getAttribute('fontId');
    return styles.querySelector('fonts').children[Number(fontId)].querySelector('color').getAttribute('rgb');
   };
   return {find,rowCell,value,color};
  }
  for(const [idx,file] of files.entries()){
   const {find,rowCell,value,color}=await unpack(file),moneyCol=idx===0?'H':'G';
   const missing=rowCell('開團未填（1 人）',moneyCol),zero=rowCell('開團填零（1 人）',moneyCol);
   assert(missing&&value(missing)==='0'&&color(missing)==='FFB91C1C','未填金額必須是紅字的數值 0');
   assert(zero&&value(zero)==='0'&&color(zero)!=='FFB91C1C','主動填寫 0 不應標紅');
   assert(value(rowCell('開團已填（1 人）',moneyCol))==='1234.5','應原樣輸出輸入金額，不可乘時薪');
   if(idx===0){
    assert(find('開團時數')&&find('開團金額'),'總表缺少開團欄');
    assert(value(rowCell('大維','I'))==='3'&&value(rowCell('大維','J'))==='1234.5','教練開團時數或金額錯誤');
    assert(value(rowCell('測試教練乙','H'))==='700','未填時薪不可使已填開團金額消失');
   }else{
    assert(find('教練開團')&&value(rowCell('合計','G'))==='1734.5','指定教練總金額錯誤');
   }
  }
  assert(files.length===2,'應輸出兩種工作簿');
 });
 await test('成員可送出功能建議，管理員可用 Gemini 3.5 Flash-Lite 產生摘要',async()=>{
  const submitted=[],fetchBefore=window.fetch;
  cloudUser='member';
  const suggestions=[
   {id:'f1',text:'希望週視圖可以只顯示一位教練的課。',email:'member@example.test',uid:'member',private:false,at:new Date('2027-01-02T12:00:00')},
   {id:'f2',text:'畫面乾淨',email:'other@example.test',uid:'other',private:false,at:new Date('2027-01-02T13:00:00')},
   {id:'f3',text:'只有我看得到',email:'owner@example.test',uid:'owner',private:true,at:new Date('2027-01-02T14:00:00')}
  ];
  cloud={
   submitFeatureSuggestion:async text=>{submitted.push(text)},
   listFeatureSuggestions:async()=>suggestions.filter(row=>cloudAdmin||row.private!==true),
   deleteFeatureSuggestions:async ids=>{for(const id of ids){const index=suggestions.findIndex(row=>row.id===id);if(index>=0)suggestions.splice(index,1)}},
   getIdToken:async()=>'mock-token'
  };
  openFeatureFeedback();
  const feedbackPanel=$('dialogBody').querySelector('.featureFeedback');
  assert($('dialogTitle').textContent==='功能建議'&&feedbackPanel?.querySelector('form[data-feature-feedback]'),'沒有開啟功能建議');
  assert(parseFloat(getComputedStyle(feedbackPanel).paddingLeft)>=16,'功能建議面板太靠近外框');
  assert($('dialogBody').querySelector('[data-act="openFeatureAdmin"]')&&!$('dialogBody').querySelector('[data-act="deleteSelectedFeatureSuggestions"]')&&!$('dialogBody').querySelector('[data-act="summarizeFeatureSuggestions"]'),'一般成員應能查看建議，但不應看到刪除或摘要');
  $('dialogBody').querySelector('[data-act="openFeatureAdmin"]').click();
  await settle();
  assert($('featureSuggestionList').textContent.includes('只顯示一位教練')&&$('featureSuggestionList').textContent.includes('畫面乾淨')&&!$('featureSuggestionList').textContent.includes('只有我看得到'),'一般成員應看到公開建議，且看不到私人建議');
  assert(!$('dialogBody').querySelector('[data-feature-suggestion]')&&!$('dialogBody').querySelector('[data-act="deleteAllFeatureSuggestions"]'),'一般成員不應看到刪除建議');
  const form=$('dialogBody').querySelector('form');
  const field=form.elements.text;
  field.value='第一行';
  field.selectionStart=field.selectionEnd=field.value.length;
  field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',shiftKey:true,bubbles:true,cancelable:true}));
  await settle();
  assert(field.value==='第一行\n'&&!submitted.length,'Shift+Enter 應換行且不送出');
  field.value='週視圖如果可以依教練篩選，就能更快找到我要看的課。';
  field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  await settle();
  assert(submitted[0]==='週視圖如果可以依教練篩選，就能更快找到我要看的課。','按 Enter 沒有送出建議');
  closeModal();
  cloudAdmin=true;
  cloudUser='owner';
  let requestedModel='';
  window.fetch=async(url,params)=>{
   const body=JSON.parse(params.body);
   requestedModel=body.model;
   return {ok:true,json:async()=>({model:body.model,candidates:[{content:{parts:[{text:'週視圖依教練篩選 · 1 則'}]}}]})};
  };
  try{
   openFeatureFeedback();
   $('dialogBody').querySelector('[data-act="openFeatureAdmin"]').click();
   await settle();
   assert($('featureSuggestionList').textContent.includes('只顯示一位教練')&&$('featureSuggestionList').textContent.includes('畫面乾淨')&&$('featureSuggestionList').textContent.includes('只有我看得到'),'管理員沒有看到原始建議');
   assert($('dialogBody').querySelector('[data-act="deleteSelectedFeatureSuggestions"]')&&$('dialogBody').querySelector('[data-act="deleteAllFeatureSuggestions"]'),'管理員沒有看到刪除按鍵');
   assert(!$('featureSuggestionSelectAll')&&!$('featureSuggestionList').textContent.includes('全選'),'不應出現全選');
   window.confirm=()=>true;
   $('dialogBody').querySelector('[data-feature-suggestion="f1"]').checked=true;
   $('dialogBody').querySelector('[data-act="deleteSelectedFeatureSuggestions"]').click();
   await settle();await settle();
   assert(!$('featureSuggestionList').textContent.includes('只顯示一位教練')&&$('featureSuggestionList').textContent.includes('畫面乾淨'),'勾選的建議沒有刪除');
   $('dialogBody').querySelector('[data-act="deleteAllFeatureSuggestions"]').click();
   await settle();await settle();
   assert($('featureSuggestionList').textContent.includes('目前沒有建議'),'全部建議沒有刪除');
   suggestions.push({id:'f1',text:'希望週視圖可以只顯示一位教練的課。',email:'member@example.test',uid:'member',private:false,at:new Date('2027-01-02T12:00:00')});
   await openFeatureAdmin();
   $('dialogBody').querySelector('[data-act="summarizeFeatureSuggestions"]').click();
   await settle();await settle();
   assert(requestedModel==='gemini-3.5-flash-lite','摘要沒有使用 Gemini 3.5 Flash-Lite：'+requestedModel);
   assert($('featureSummary').textContent.includes('週視圖依教練篩選'),'沒有顯示 AI 摘要');
  }finally{window.fetch=fetchBefore}
 });
 await test('行事曆新增、編輯與移動至過往日期皆需跳出確認詢問',async()=>{
  const pastDate=addDaysIso(today(),-2),futureDate=addDaysIso(today(),1);
  let accept=false;
  const asked=[];
  window.confirm=msg=>{asked.push(msg);return accept};
  calendarDate=pastDate;calendarView='week';render();
  const pastSlot=$('content').querySelector('.weekDayLane[data-date="'+pastDate+'"] .weekHourSlot[data-time="13:00"]');
  assert(pastSlot,'找不到過去日期的週檢視時段格');
  pastSlot.click();
  assert(asked.length===1&&asked[0]==='所選日期或時間已經過去，是否仍要加入課程？'&&$('overlay').hidden,'行事曆點擊過去時段格取消時不應開啟新增視窗');
  accept=true;
  pastSlot.click();
  assert(asked.length===2&&!$('overlay').hidden,'行事曆點擊過去時段格確認後應開啟新增視窗');
  const createForm=$('dialogBody').querySelector('form');
  addParticipant(createForm,db.students[0]);
  createForm.requestSubmit();await settle();
  assert(asked.length===2&&db.schedules.length===1&&db.schedules[0].date===pastDate,'已於行事曆確認過後送出不應重複詢問');
  const future=lesson('fut',{date:futureDate,time:'10:00'});
  db.schedules=[future];
  const editForm=edit(future);
  editForm.elements.date.closest('.pickerWrap').querySelector('[data-picker-open]').click();
  const pastDayBtn=$('pickerBody').querySelector('[data-picker-date="'+pastDate+'"]');
  assert(pastDayBtn&&!pastDayBtn.disabled,'編輯課程時過往日期應可點選');
  accept=false;
  pastDayBtn.click();
  assert(asked.length===3&&asked[2]==='所選日期或時間已經過去，是否仍要加入課程？'&&editForm.elements.date.value===futureDate,'編輯選取過往日期取消時應維持原日期');
  accept=true;
  pastDayBtn.click();
  assert(asked.length===4&&editForm.elements.date.value===pastDate&&!activePicker,'編輯選取過往日期確認後應套用日期');
  editForm.requestSubmit();await settle();
  assert(asked.length===4&&db.schedules[0].date===pastDate,'編輯確認過往日期後應儲存且不重複詢問');
  closeModal();
  const moveLesson=lesson('mv',{date:futureDate,time:'10:00'});
  db.schedules=[moveLesson];
  accept=false;
  await commitLessonMove('mv',pastDate,'11:00');
  assert(asked.length===5&&asked[4]==='所選日期或時間已經過去，是否仍要加入課程？','移動課程至過往日期應跳出確認詢問');
  assert(db.schedules[0].date===futureDate&&db.schedules[0].time==='10:00','取消移動至過往日期時應維持原日期與時間');
  accept=true;
  await commitLessonMove('mv',pastDate,'11:00');
  assert(asked.length===6&&db.schedules[0].date===pastDate&&db.schedules[0].time==='11:00','確認移動至過往日期後應更新日期與時間');
  accept=false;
  await commitLessonMove('mv',futureDate,'12:00');
  assert(asked.length===7&&asked[6]==='所選日期或時間已經過去，是否仍要加入課程？'&&db.schedules[0].date===pastDate,'移動過往日期課程時取消不應變更');
 });
 await test('後台按鈕僅管理員可見，內含操作紀錄、權限與功能建議',async()=>{
  const membersMap=new Map([
   ['owner',{uid:'owner',canEdit:true,admin:true,label:'站長',email:''}],
   ['coach1',{uid:'coach1',canEdit:false,admin:false,label:'',email:''}]
  ]);
  cloudUser='owner';cloudAdmin=false;
  cloud={
   read:async()=>({data:{revision:1,records:empty()},editable:true,admin:false}),
   email:()=>'owner@example.test',
   listAuditLogs:async()=>({rows:[{uid:'coach1',email:'coach@example.test'}],done:true,cursor:null}),
   listMembers:async()=>[...membersMap.values()],
   saveMemberPermission:async m=>{membersMap.set(m.uid,{...m});return m},
   deleteMemberPermission:async uid=>{membersMap.delete(uid)},
   listFeatureSuggestions:async()=>[{id:'f1',text:'希望週視圖可以只顯示一位教練的課。',email:'coach@example.test',uid:'coach1',private:false,at:new Date('2027-01-02T12:00:00')}]
  };
  await refreshCloud(true);
  assert($('cloudAdmin').hidden,'一般成員不應看到後台按鈕');
  assert(!$('cloudAudit'),'舊的獨立操作紀錄按鈕應已移入後台');
  cloud.read=async()=>({data:{revision:2,records:empty()},editable:true,admin:true});
  await refreshCloud(true);
  db={...db,coaches:[{id:'c1',name:'王教練',specialty:'',notes:''},{id:'c2',name:'新助教',specialty:'',notes:''},{id:'c3',name:'可編輯助教',specialty:'',notes:''}]};
  assert(!$('cloudAdmin').hidden,'管理員應看到後台按鈕');
  openAdminPanel();
  assert($('overlay').querySelector('.dialog').classList.contains('wide')&&$('adminHub')&&$('dialogBody').querySelector('[data-act="openAdminAudit"]')&&$('dialogBody').querySelector('[data-act="openAdminPermissions"]')&&$('dialogBody').querySelector('[data-act="openAdminFeedback"]'),'後台彈窗應包含操作紀錄、權限與功能建議');
  $('dialogBody').querySelector('[data-act="openAdminAudit"]').click();
  await settle();
  assert($('dialogTitle').textContent==='操作紀錄'&&$('dialogBody').querySelector('[data-act="openAdminPanel"]'),'應可從後台進入操作紀錄並提供返回後台');
  $('dialogBody').querySelector('[data-act="openAdminPanel"]').click();
  $('dialogBody').querySelector('[data-act="openAdminFeedback"]').click();
  await settle();
  assert($('dialogTitle').textContent==='功能建議'&&$('featureSuggestionList').textContent.includes('只顯示一位教練')&&$('dialogBody').querySelector('[data-act="openAdminPanel"]'),'應可從後台查看功能建議並返回');
  $('dialogBody').querySelector('[data-act="openAdminPanel"]').click();
  $('dialogBody').querySelector('[data-act="openAdminPermissions"]').click();
  await settle();
  assert($('dialogTitle').textContent==='權限'&&$('permissionList').querySelectorAll('form[data-member-perm]').length===2,'權限頁應列出成員清單');
  assert($('dialogBody').textContent.includes('新成員預設為唯讀 · 只看自己')&&$('dialogBody').textContent.includes('管理員')&&$('dialogBody').textContent.includes('可編輯')&&$('dialogBody').textContent.includes('唯讀 · 看全部')&&$('dialogBody').textContent.includes('唯讀 · 只看自己')&&$('dialogBody').textContent.includes('最高權限')&&$('dialogBody').textContent.includes('建議僅管理員可見'),'權限頁應說明四種模式與新成員預設只看自己');
  const ownerForm=$('permissionList').querySelector('form[data-uid="owner"]');
  const ownerAdmin=ownerForm.querySelector('input[name="mode"][value="admin"]');
  assert(ownerAdmin.disabled&&ownerAdmin.checked&&[...ownerForm.querySelectorAll('input[name="mode"]')].map(input=>input.value).join(',')==='admin,edit,viewAll,own'&&!ownerForm.querySelector('[data-act="deleteMemberPermission"]'),'權限模式應依管理員、可編輯、看全部、只看自己排列，且目前管理員不可改掉自己的模式或刪除自己');
  assert(ownerForm.querySelector('.permTitleWrap strong').textContent==='站長'&&ownerForm.elements.email.value==='owner@example.test'&&ownerForm.querySelector('.permEmailLabel .permUid').textContent.includes('owner')&&ownerForm.querySelector('.permEmailLabel').textContent.includes('電子郵件')&&ownerForm.querySelector('.permUid').compareDocumentPosition(ownerForm.elements.email)&Node.DOCUMENT_POSITION_FOLLOWING&&!ownerForm.querySelector('.permCardFoot .permUid')&&!ownerForm.querySelector('.permTitleWrap .permUid'),'權限卡應在電子郵件同一列顯示 UID');
  const coachForm=$('permissionList').querySelector('form[data-uid="coach1"]');
  const nameOptions=select=>[...select.options].map(option=>option.value);
  assert(coachForm.querySelector('.permTitleWrap strong').textContent==='未填名稱'&&coachForm.elements.email.value==='coach@example.test'&&coachForm.elements.label.tagName==='SELECT'&&nameOptions(coachForm.elements.label).includes('王教練')&&nameOptions(coachForm.elements.label).includes('訪客')&&!$('permCoachNames')&&coachForm.querySelector('.field span').textContent==='名稱','未填名稱時應只能從名單選擇，並帶入電子郵件');
  assert(ownerForm.elements.label.value==='站長'&&!nameOptions(ownerForm.elements.label).includes('訪客')&&!nameOptions(coachForm.elements.label).includes('站長'),'既有名稱應留在自己的選單，目前管理員不可改成訪客');
  assert(coachForm.querySelector('input[name="mode"][value="own"]').checked&&coachForm.querySelector('.permBadge:not(.self)').textContent==='唯讀 · 只看自己','唯讀成員預設應只能看自己的課');
  window.confirm=()=>true;
  coachForm.querySelector('input[name="mode"][value="viewAll"]').checked=true;
  coachForm.elements.label.value='王教練';
  coachForm.elements.label.dispatchEvent(new Event('change',{bubbles:true}));
  coachForm.requestSubmit();
  await settle();
  assert(membersMap.get('coach1').viewAll===true&&membersMap.get('coach1').canEdit===false&&membersMap.get('coach1').admin===false&&membersMap.get('coach1').label==='王教練','應可授權唯讀成員查看全部排課');
  const coachFormAfter=$('permissionList').querySelector('form[data-uid="coach1"]');
  const addForm=$('dialogBody').querySelector('form[data-add-member]');
  assert(!nameOptions(addForm.elements.label).includes('王教練')&&nameOptions(addForm.elements.label).includes('訪客')&&nameOptions(coachFormAfter.elements.label).includes('王教練'),'已選的教練名稱應從其他人的選單消失');
  coachFormAfter.querySelector('input[name="mode"][value="edit"]').checked=true;
  coachFormAfter.requestSubmit();
  await settle();
  assert(membersMap.get('coach1').canEdit===true&&membersMap.get('coach1').admin===false&&membersMap.get('coach1').label==='王教練','應可透過權限頁更新成員權限');
  assert(!$('dialogBody').querySelector('[name="privateSuggestions"]')&&!$('dialogBody').querySelector('[name="canEdit"]')&&!$('dialogBody').textContent.includes('私密功能建議'),'權限頁不應再出現舊的獨立權限勾選');
  assert(addForm.querySelector('input[name="mode"][value="own"]').checked&&!addForm.querySelector('input[name="mode"][value="admin"]').checked&&!addForm.elements.privateSuggestions,'新成員預設應為唯讀且只看自己');
  addForm.elements.uid.value='coach1';
  addForm.elements.label.value='新助教';
  addForm.requestSubmit();
  await settle();
  assert(membersMap.size===2,'重複 UID 不應再新增成員');
  addForm.elements.uid.value='ta-01';
  addForm.elements.label.value='新助教';
  addForm.requestSubmit();
  await settle();
  assert(membersMap.has('ta-01')&&membersMap.get('ta-01').canEdit===false&&membersMap.get('ta-01').admin===false&&membersMap.get('ta-01').viewAll===false,'新成員預設應以唯讀且只看自己加入');
  addForm.elements.uid.value='ta-02';
  addForm.elements.label.value='可編輯助教';
  addForm.querySelector('input[name="mode"][value="edit"]').checked=true;
  addForm.requestSubmit();
  await settle();
  assert(membersMap.has('ta-02')&&membersMap.get('ta-02').canEdit===true&&membersMap.get('ta-02').admin===false,'應可透過權限頁新增可編輯成員');
  addForm.elements.uid.value='guest-01';
  addForm.elements.label.value='訪客';
  addForm.elements.label.dispatchEvent(new Event('change',{bubbles:true}));
  assert(addForm.querySelector('input[name="mode"][value="own"]').checked&&addForm.querySelector('input[name="mode"][value="edit"]').disabled,'選擇訪客後應鎖在最低權限');
  addForm.querySelector('input[name="mode"][value="edit"]').disabled=false;
  addForm.querySelector('input[name="mode"][value="edit"]').checked=true;
  addForm.requestSubmit();
  await settle();
  assert(membersMap.get('guest-01')?.label==='訪客'&&membersMap.get('guest-01').canEdit===false&&membersMap.get('guest-01').admin===false&&membersMap.get('guest-01').viewAll===false,'訪客應以最低權限加入');
  addForm.elements.uid.value='guest-02';
  addForm.elements.label.value='訪客';
  addForm.requestSubmit();
  await settle();
  assert(membersMap.get('guest-02')?.label==='訪客'&&nameOptions($('dialogBody').querySelector('form[data-add-member]').elements.label).includes('訪客'),'訪客應可重複選擇');
  $('permissionList').querySelector('[data-act="deleteMemberPermission"][data-uid="ta-01"]').click();
  await settle();
  assert(!membersMap.has('ta-01'),'應可透過權限頁移除其他成員');
  closeModal();
 });
 await test('首次登入需從剩餘名單選教練名稱並確認電子郵件，待管理員確認前看不到資料',async()=>{
  let joined=null,reads=0;
  cloudUser='newbie';
  cloud={
   email:()=>'coach@example.test',
   readJoinOptions:async()=>['王教練','李教練'],
   joinAsMember:async ({email,label,requestedLabel}={})=>{
    if(String(label||'').trim()!=='訪客')throw Error('請選擇名稱。');
    if(String(email).trim().toLowerCase()!=='coach@example.test')throw Error('請填寫這個登入帳號的電子郵件。');
    joined={uid:'newbie',label:'訪客',requestedLabel:String(requestedLabel||'').trim(),email:'coach@example.test',canEdit:false,admin:false,member:true};
    return joined;
   },
   read:async()=>{
    reads++;
    if(!joined)throw Object.assign(Error('尚未加入共用排課。'),{code:'not-member'});
    return {data:{revision:0,records:{students:[],coaches:[],schedules:[]}},editable:false,admin:false,viewAll:false,guest:true,requestedLabel:joined.requestedLabel||''};
   }
  };
  await refreshCloud(true);
  await settle();
  assert(!$('cloudJoin').hidden&&!$('cloudAccount').hidden&&$('workspace').hidden,'首次登入應先顯示加入表單');
  const select=$('cloudJoin').elements.requestedLabel;
  const opts=[...select.options].map(o=>o.value).filter(Boolean);
  assert(JSON.stringify(opts)===JSON.stringify(['王教練','李教練'])&&select.value===''&&$('cloudJoin').elements.email.value==='coach@example.test','加入表單應載入剩餘教練名稱，並帶入登入電子郵件');
  $('cloudJoin').elements.email.value='coach@example.test';
  $('cloudJoin').requestSubmit();
  await settle();await settle();
  assert(!joined,'未選教練名稱時不應送出');
  select.value='李教練';
  $('cloudJoin').elements.email.value='other@example.test';
  $('cloudJoin').requestSubmit();
  await settle();await settle();
  assert(!joined&&$('cloudStatus').textContent.includes('登入帳號'),'電子郵件不符時不應送出');
  $('cloudJoin').elements.email.value='coach@example.test';
  $('cloudJoin').requestSubmit();
  await settle();await settle();await settle();
  assert(joined?.label==='訪客'&&joined.requestedLabel==='李教練'&&joined.email==='coach@example.test'&&joined.canEdit===false&&$('cloudJoin').hidden&&!$('workspace').hidden&&reads>=2&&document.querySelector('.pill').textContent.includes('待確認')&&$('cloudStatus').textContent.includes('李教練')&&$('cloudStatus').textContent.includes('看不到'),'送出後應以訪客等待管理員確認，且看不到排課資料');
 });
 await test('管理員權限頁置頂顯示待確認申請，點確認開通後指定教練名稱並同步剩餘名單',async()=>{
  let syncedNames=null;
  const membersMap=new Map([
   ['admin-01',{uid:'admin-01',label:'王教練',email:'admin@example.test',admin:true,canEdit:true,viewAll:true}],
   ['newbie-01',{uid:'newbie-01',label:'訪客',requestedLabel:'李教練',email:'li@example.test',admin:false,canEdit:false,viewAll:false}]
  ]);
  db={students:[],coaches:[{id:'c1',name:'王教練'},{id:'c2',name:'李教練'},{id:'c3',name:'陳教練'}],schedules:[]};
  cloudUser='admin-01';cloudAdmin=true;cloudCanEdit=true;cloudViewAll=true;cloudGuest=false;
  cloud={
   email:()=>'admin@example.test',
   listMembers:async()=>[...membersMap.values()],
   syncJoinOptions:async(coachNames,rows)=>{
    const taken=new Set((rows||[...membersMap.values()]).map(r=>r.label).filter(n=>n&&n!=='訪客'));
    syncedNames=coachNames.filter(n=>!taken.has(n));
    return syncedNames;
   },
   saveMemberPermission:async(m)=>{
    const guest=m.label==='訪客';
    membersMap.set(m.uid,{uid:m.uid,label:m.label,email:m.email||'',admin:!!m.admin,canEdit:!!m.canEdit,viewAll:!!m.viewAll,requestedLabel:guest?(m.requestedLabel||''):''});
   }
  };
  openPermissionsPanel();
  await settle();await settle();
  const cards=[...$('permissionList').querySelectorAll('form[data-member-perm]')];
  assert(cards[0]?.dataset.uid==='newbie-01'&&cards[0].classList.contains('pendingRequest'),'待確認申請應置頂並高亮顯示');
  assert(JSON.stringify(syncedNames)===JSON.stringify(['李教練','陳教練']),'開啟權限頁時應同步剩餘教練名單');
  const approveBtn=cards[0].querySelector('[data-act="approveMemberRequest"]');
  assert(approveBtn&&approveBtn.textContent.includes('李教練'),'應顯示一鍵確認開通按鈕');
  const origConfirm=window.confirm;
  window.confirm=()=>true;
  try{
   approveBtn.click();
   await settle();await settle();
  }finally{window.confirm=origConfirm}
  const updated=membersMap.get('newbie-01');
  assert(updated?.label==='李教練'&&!updated.requestedLabel&&updated.canEdit===false&&updated.admin===false&&updated.viewAll===false,'確認開通後應指定申請的教練名稱並清除待確認狀態');
  assert(JSON.stringify(syncedNames)===JSON.stringify(['陳教練']),'確認開通後應從剩餘名單移除已開通教練');
  closeModal();
 });
 await test('無編號草稿與育樂營預覽第 2 天之後的重疊也能完整偵測',()=>{
  const day1=addDaysIso(today(),2),day2=addDaysIso(today(),3);
  const existing=[lesson('ex',{date:day2,time:'10:00',coachId:'c1'})];
  const drafts=[
   {date:day1,time:'10:00',durationMinutes:60,coachId:'c1',coachName:'測試教練甲',participants:[]},
   {date:day2,time:'10:00',durationMinutes:60,coachId:'c1',coachName:'測試教練甲',participants:[]}
  ];
  const found=findDraftConflicts(drafts,existing);
  assert(found.length===1&&found[0].includes(day2)&&found[0].includes('測試教練甲'),'第 2 天無編號草稿重疊未偵測');
 });
 await test('新增與編輯表單即時顯示教練撞課警告，排除自身且改時段後消失',()=>{
  const a=lesson('a',{time:'10:00',coachId:'c1',participants:[{id:'s1',name:'測試學生甲'}]});
  const b=lesson('b',{time:'11:00',coachId:'c1',participants:[{id:'s2',name:'測試學生乙'}]});
  db.schedules=[a,b];
  const form=edit(b);
  const box=form.querySelector('[data-schedule-conflict-preview]');
  assert(box&&box.hidden,'編輯無衝突課程不應誤報自身重疊');
  form.elements.time.value='10:00';
  form.elements.time.dispatchEvent(new Event('change',{bubbles:true}));
  assert(!box.hidden&&box.textContent.includes('測試教練甲'),'改到教練已有課的時段應即時顯示警告');
  form.elements.coachId.value='c2';
  form.elements.coachId.dispatchEvent(new Event('change',{bubbles:true}));
  assert(box.hidden,'改選其他無重疊教練後警告應消失');
  closeModal();
 });
 await test('刪除排課視窗開啟期間若資料被他人修改，確認刪除前會再次警告',async()=>{
  const target=lesson('del1',{time:'10:00',notes:'原備註'});
  db.schedules=[target];
  confirmScheduleDeletion(target,'個教');
  // 模擬背景同步更新了這筆課程
  db.schedules=[{...target,time:'14:00',notes:'他人剛修改'}];
  let asked='';
  window.confirm=msg=>{asked=msg;return false};
  await modalAction();
  assert(asked.includes('已被其他人修改')&&db.schedules.length===1,'他人修改後取消刪除不應刪除課程');
  window.confirm=msg=>{asked=msg;return true};
  await modalAction();
  assert(db.schedules.length===0,'二次確認後應完成刪除');
 });
 await test('刪除仍有尚未結束排課的教練時會顯示明確警告並檢查併發異動',async()=>{
  const upcoming=lesson('up1',{date:addDaysIso(today(),2),time:'10:00',coachId:'c1',coachName:'林教練'});
  db.schedules=[upcoming];
  tab='coaches';render();
  const delBtn=$('content').querySelector('[data-act="delete"][data-id="c1"]');
  assert(delBtn,'找不到教練刪除按鈕');
  delBtn.click();
  const msg=$('dialogBody').querySelector('.message')?.textContent||'';
  assert(msg.includes('1 堂尚未結束的排課')&&msg.includes('共 1 堂排課紀錄'),'刪除有課教練應提示尚未結束堂數');
  // 模擬他人修改教練姓名
  db.coaches=db.coaches.map(c=>c.id==='c1'?{...c,name:'林教練（改名）'}:c);
  let asked='';
  window.confirm=m=>{asked=m;return false};
  await modalAction();
  assert(asked.includes('已被其他人修改')&&db.coaches.some(c=>c.id==='c1'),'取消後不應刪除已被他人修改的教練');
  closeModal();
 });
 await test('確認操作使用自訂對話視窗，不觸發瀏覽器原生 confirm',async()=>{
  const origConfirm=window.confirm;
  window.confirm=nativeConfirm;
  try{
   const p1=confirmMemberPermissionChange({canEdit:true,admin:true});
   assert(!$('confirmOverlay').hidden,'設為管理員應開啟自訂確認視窗');
   assert($('confirmMessage').textContent.includes('確定將這個帳號設為管理員嗎'),'應顯示管理員確認訊息');
   document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
   assert(await p1===false&&$('confirmOverlay').hidden,'按 Escape 應取消並關閉自訂確認視窗');
   const p2=confirmMemberPermissionChange({canEdit:true,admin:true});
   assert(!$('confirmOverlay').hidden,'再次確認應開啟自訂確認視窗');
   $('confirmOkBtn').click();
   assert(await p2===true&&$('confirmOverlay').hidden,'點確定應回傳 true 並關閉自訂確認視窗');
  }finally{window.confirm=origConfirm;closeConfirmDialog(false)}
 });
 const ok=results.every(line=>line.startsWith('PASS'));
 cloud=null;cloudUser=null;sideDrafts.clear();delete $('side').dataset.draftKey;$('side').replaceChildren();closeModal();aiDraft='';aiMessages=[];
 parent.postMessage({type:'scheduler-tests',ok,text:results.join('\n')+'\n\n'+results.filter(x=>x.startsWith('PASS')).length+'/'+results.length+' passed'},'*');
})().catch(err=>parent.postMessage({type:'scheduler-tests',ok:false,text:String(err.stack)},'*'));
