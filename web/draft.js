/* Copyright 2026 Marcel Wichmann · SPDX-License-Identifier: GPL-3.0-only */
// One automatic draft per browser. Store the original files once and checkpoint
// only the edit recipe afterwards. Previews and processed pixels are disposable.
let draftEnabled=false,draftTimer,draftId=null,knownDraft=null
const draftLife=24*60*60*1000
let storage
function database(){
 if(!storage)storage=new Promise((resolve,reject)=>{
   const request=indexedDB.open('watercolorscan.drafts',1)
   request.onupgradeneeded=()=>request.result.createObjectStore('session')
   request.onblocked=()=>reject(Error("Storage blocked"))
   request.onsuccess=()=>resolve(request.result)
   request.onerror=()=>reject(request.error)
 })
 return storage
}
function requestValue(request){
 return new Promise((resolve,reject)=>{
   request.onsuccess=()=>resolve(request.result)
   request.onerror=()=>reject(request.error)
 })
}
function disableDraft(){
 clearTimeout(draftTimer)
 draftEnabled=false
 draftId=null
}
function storageFailure(){
 disableDraft()
 feedback('Draft unavailable. Export before closing this tab.')
}
async function inspectDraft(){
 try{
   const db=await database()
   const store=db.transaction('session','readwrite').objectStore('session')
   const saved=await requestValue(store.get('draft'))
   if(saved?.expires<=Date.now()){store.clear();knownDraft=null}
   else{
     // An interrupted write may have staged files without committing metadata.
     const used=new Set(saved?.items.map(i=>i.fileKey))
     for(const key of await requestValue(store.getAllKeys())){
       if(key!=='draft'&&!used.has(key)&&Number(key.split(':')[0])<Date.now()-draftLife)store.delete(key)
     }
     knownDraft=saved
   }
   return knownDraft
 }catch{return null}
}
function startDraft(active){
 disableDraft()
 if(!active)return
 if(!crypto.randomUUID)return storageFailure()
 draftEnabled=true
 draftId=crypto.randomUUID()
}
function scheduleDraft(){
 if(!draftEnabled)return
 clearTimeout(draftTimer)
 draftTimer=setTimeout(checkpoint,240)
}
let saves=Promise.resolve(), lastCommittedVersion
function checkpoint(){
 if(!draftEnabled)return
 saves=saves.then(saveDraft)
}
async function saveDraft(){
 if(!draftEnabled||!current||!batch.length)return
 const id=draftId,staged=[]
 try{
   const db=await database()
   if(id!==draftId||!current||!batch.length)return
   const items=batch.map(item=>{
     item.fileKey??=Date.now()+':'+crypto.randomUUID()
     const {label,fileKey,thumb,stock,generated,paperPreset,pendingRatio,look}=item
     const state=item===current&&original&&frames?editState():item.state
     return {label,fileKey,thumb,stock,generated,paperPreset,pendingRatio,look,state}
   })
   const meta={id,items,selected:batch.indexOf(current),expires:Date.now()+draftLife,
     panelOpen:!panel.hidden,section:editorBar.dataset.section,
     naming:naming.value,prefix:prefix.value,date:firstDate.value,format:compression.value}
   // Some WebKit storage modes reject File objects. Stage one original at
   // a time as bytes. The atomic metadata switch happens after all writes.
   const present=new Set(knownDraft?.items.map(i=>i.fileKey))
   const source=batch.slice()
   for(const [index,item] of items.entries()){
     if(present.has(item.fileKey))continue
     const file=source[index].file
     const bytes=await file.arrayBuffer()
     if(id!==draftId)return
     const stage=db.transaction('session','readwrite')
     await new Promise((resolve,reject)=>{
       stage.oncomplete=resolve
       stage.onabort=reject
       stage.objectStore('session').put({name:file.name,type:file.type,bytes},item.fileKey)
     })
     staged.push(item.fileKey)
   }
   if(id!==draftId)return
   const tx=db.transaction('session','readwrite')
   const store=tx.objectStore('session')
   const previous=await requestValue(store.get('draft'))
   if(id!==draftId)return
   if(previous?.version!==knownDraft?.version)throw Error('Draft changed in another tab')
   meta.version=crypto.randomUUID()
   const keys=new Set(previous?.items.map(i=>i.fileKey))
   for(const item of items)keys.delete(item.fileKey)
   for(const key of keys)store.delete(key)
   store.put(meta,'draft')
   await new Promise((resolve,reject)=>{
     tx.oncomplete=resolve
     tx.onabort=reject
   })
   lastCommittedVersion=meta.version
   if(id===draftId)knownDraft=meta
 }catch{
   if(id===draftId)storageFailure()
   if(staged.length){
     try{
       const db=await database()
       const store=db.transaction('session','readwrite').objectStore('session')
       for(const key of staged)store.delete(key)
     }catch{/* Stale keys expire on the next visit. */}
   }
 }
}
async function discardLocal(){
 if(!draftEnabled&&!knownDraft)return
 const expected=draftId||knownDraft?.id
 disableDraft()
 try{
   const db=await database()
   const tx=db.transaction('session','readwrite')
   const store=tx.objectStore('session')
   const meta=await requestValue(store.get('draft'))
   if(meta&&(meta.id!==expected||(meta.version!==knownDraft?.version&&meta.version!==lastCommittedVersion))){
     feedback('Another tab changed the draft. Reload before discarding it.')
     return
   }
   store.clear()
   tx.oncomplete=()=>knownDraft=null
   tx.onabort=()=>feedback('Couldn’t delete the draft. Clear this site’s data in your browser.')
 }catch{feedback('Couldn’t delete the draft. Clear this site’s data in your browser.')}
}
$('discardDraft').onclick=()=>{
 if(!batch.length)return
 const scope=batch.length===1?'this artwork':'all '+batch.length+' artworks'
 if(!confirm('Discard this draft? This removes '+scope+' and their edits from this browser. Your original files will stay untouched.'))return
 if(!$('feedback').hidden)$('feedback').lastElementChild.click()
 if(draftEnabled||batch.some(item=>item.fileKey&&knownDraft?.items.some(saved=>saved.fileKey===item.fileKey)))discardLocal()
 load(null,null)
 $('selectScans').focus({preventScroll:true})
}
async function restoreDraft(){
 const meta=await inspectDraft()
 if(!meta||generation||batch.length)return false
 try{
   const db=await database()
   // Keep the stored snapshot independent of the live File objects.
   const items=[]
   for(const item of meta.items){
     const record=await requestValue(db.transaction('session').objectStore('session').get(item.fileKey))
     if(!record)throw Error()
     if(generation||batch.length)return false
     // Older drafts have no thumbnail. Only use inline previews from our encoder.
     if(!item.thumb?.startsWith('data:image/jpeg;base64,'))delete item.thumb
     items.push({...item,file:new File([record.bytes],record.name,{type:record.type})})
   }
   draftId=meta.id
   draftEnabled=true
   startBatch(items,'',true,meta.selected)
   naming.value=meta.naming
   prefix.value=meta.prefix
   firstDate.value=meta.date
   compression.value=meta.format
   refreshFilenames()
   if(meta.panelOpen)setPanel(true,false)
   if(compactEditor.matches&&['artworks','edit'].includes(meta.section))setSection(meta.section)
   return true
 }catch{feedback('Couldn’t restore this draft. Please reopen your original files.')}
 return false
}
for(const type of ['input','change','pointerup','keyup'])document.addEventListener(type,scheduleDraft)
document.addEventListener('visibilitychange',()=>{if(document.hidden)checkpoint()})
window.addEventListener('pagehide',checkpoint)
