/* Copyright 2026 Marcel Wichmann · SPDX-License-Identifier: GPL-3.0-only */
// Each item keeps its lossless PNG, separate from crop and Whiteout edits.
// Keep at most one inactive decoded scan and its worker for instant toggling.
// Budget for the worker source plus the original and cleaned RGBA bitmaps.
let previousScan=null
function releasePrevious(){
 if(!previousScan)return
 previousScan.worker.terminate()
 previousScan.original.close()
 previousScan.cleaned.close()
 previousScan=null
}
function swapScan(next){
 const hit=previousScan?.item===next?previousScan:null
 if(hit)previousScan=null
 if(current?.result&&original&&cleaned&&!reference){
   releasePrevious()
   if(original.width*original.height*16<=72*1024*1024){
     previousScan={item:current,worker,original,cleaned}
     worker=original=cleaned=null
   }
 }
 return hit
}
let batch=[],current=null,batchHash='',thumbTimer
const strip=$('thumbs'),batchDialog=$('batchDialog')
function clearBatch(){
 for(const item of batch)item.analysis?.controller.abort()
 firstDate.value=''
 naming.value='number'
 prefix.value=''
 stopBackground()
 for(const item of screens.keys())discardScreen(item)
 releasePrevious()
 clearTimeout(thumbTimer)
 batch=[]
 current=null
 batchHash=''
 strip.replaceChildren()
 $('film').hidden=true
}
function editState(){
 return {settings:values(),locked:$('locked').checked,sample,applied,freeBox,freeFrame,artScale,
   source:{width:original.width,height:original.height},ratio:ratio.value,frameTarget,detected:frames,marks:marks.slice(),undone:undone.slice(),mode,split:$('split').value,
   size:exportBox()}
}
function remember(){
 if(!current||!original)return
 current.state=editState()
 if(thumbTimer)refreshThumb()
 else cacheScreen()
}
function restoreComposition(){
 const s=current?.state
 if(!s)return false
 applied=s.applied
 freeBox=s.freeBox
 freeFrame=s.freeFrame
 artScale=s.artScale
 frames=s.detected
 frameTarget=s.frameTarget
 ratio.value=s.ratio
 displayRatio()
 marks.push(...s.marks)
 undone.push(...s.undone)
 return true
}
// Display the last composition synchronously during full-resolution decode.
// Cap retained screen previews by total pixels, independent of file size.
const screens=new Map()
function discardScreen(item){
 const view=screens.get(item)
 if(!view)return
 screens.delete(item)
 for(const canvas of [view.right,view.left])if(canvas)canvas.width=canvas.height=1
}
function snapshot(image,box=applied,factor=artScale,mask=freeBox,ops){
 const c=document.createElement('canvas')
 const scale=Math.min(1,1240/Math.max(box[2],box[3]),Math.sqrt(1000000/(box[2]*box[3])))
 c.width=Math.max(1,Math.round(box[2]*scale))
 c.height=Math.max(1,Math.round(box[3]*scale))
 drawComposition(c,image,box,factor,mask,ops)
 return c
}
function storeScreen(item,view){
 screens.set(item,view)
 let pixels=0
 for(const v of screens.values())pixels+=v.right.width*v.right.height*(v.left?2:1)
 for(const [item,v] of screens){
   if(pixels<=14000000)break
   pixels-=v.right.width*v.right.height*(v.left?2:1)
   discardScreen(item)
 }
}
function cacheScreen(){
 if(!current?.result||!original||!cleaned)return
 const before=mode==='ref'?mac:mode==='scan'?original:null
 let view=screens.get(current)
 if(view&&view.mode===mode)return
 discardScreen(current)
 try{
   view={right:snapshot($('right')),left:before?snapshot(before):null,mode}
   storeScreen(current,view)
 }catch{discardScreen(current)}
}
function clearScreen(){
 sheet.inert=false
 imageClip.querySelectorAll('.snapshot').forEach(el=>el.remove())
}
function showScreen(item){
 const view=screens.get(item)
 if(!view&&!item.previewed)return
 const right=view?.right||item.img.cloneNode()
 right.className='snapshot'
 imageClip.append(right)
 if(view?.left){
   view.left.className='snapshot before'
   imageClip.append(view.left)
 }
 if(view){
   screens.delete(item)
   screens.set(item,view)
 }
 applied=item.state.applied
 sheet.inert=true
 sheet.hidden=false
 $('busy').hidden=true
 $('grips').hidden=$('framing').hidden=!item.state.detected
 fit()
}

function queueThumb(){
 scheduleDraft()
 if(!current)return
 clearTimeout(thumbTimer)
 thumbTimer=setTimeout(refreshThumb,130)
}
function preview(item,image,box,scale,mask){
 const c=document.createElement('canvas')
 const k=144/Math.max(box[2],box[3])
 c.width=Math.max(1,Math.round(box[2]*k))
 c.height=Math.max(1,Math.round(box[3]*k))
 drawComposition(c,image,box,scale,mask)
 // Reuse the strip's small JPEG on restore, without another decode of the scan.
 item.thumb=c.toDataURL('image/jpeg',.87)
 item.img.src=item.thumb
 scheduleDraft()
 if(item===current&&!item.previewed)showImportPreview(item)
 c.width=c.height=1
}
function refreshThumb(){
 clearTimeout(thumbTimer)
 thumbTimer=null
 if(!current||!cleaned||!applied)return
 discardScreen(current)
 cacheScreen()
 const view=screens.get(current)
 if(view)preview(current,view.right,[0,0,view.right.width,view.right.height],1,null)
 else preview(current,$('right'),applied,artScale,freeBox)
 current.previewed=true
}
// One decoding pass for both thumbnails and calibration. Only the original
// file and measurements survive the worker. No profile is saved to storage.
let paperQueue=Promise.resolve()
function profileForItem(item,key){
 return key==='other'?item?.generated:profiles[key]?.calibrated?profiles[key]:undefined
}
function automaticLabel(item){
 if(!item||item.analysis)return profiles.other.name
 if(!item.generated)return 'Auto · Limited sample'
 const n=batch.filter(i=>i.generated===item.generated).length
 return n>1?'Auto · '+n+' matching scans':'Auto · This scan'
}
function analyzeImport(items){
 const task={items:items.slice(),controller:new AbortController()}
 for(const item of items)item.analysis=task
 task.ready=paperQueue=paperQueue.then(async()=>{
   const signal=task.controller.signal
   const active=()=>task.items.filter(i=>batch.includes(i))
   let processor
   try{
     for(const [index,item] of task.items.entries()){
       if(signal.aborted)return
       if(!batch.includes(item))continue
       task.message=task.items.length===1?'Reading paper…':'Reading paper · '+(index+1)+' of '+task.items.length
       if(current?.analysis===task){
         status(task.message,true)
         washPal(.35*index/task.items.length)
       }
       try{
         const file=item.file||await get(samples.find(s=>s.id===item.id).asset,signal)
         if(signal.aborted)return
         item.file=file
         processor??=new Worker('worker.js')
         const data=await new Promise((resolve,reject)=>{
           const cancel=()=>reject(signal.reason)
           signal.addEventListener('abort',cancel,{once:true})
           processor.onmessage=e=>{signal.removeEventListener('abort',cancel);resolve(e.data)}
           processor.onerror=()=>{signal.removeEventListener('abort',cancel);processor.terminate();processor=null;reject(Error('Could not measure paper'))}
           processor.postMessage({file,measureStock:true,preview:!item.thumb})
         })
         try{
           if(!batch.includes(item))continue
           item.stock=data.stock
           if(data.preview)preview(item,data.preview,[0,0,data.preview.width,data.preview.height],1,null)
         }finally{data.preview?.close()}
       }catch{if(signal.aborted)return}
     }
     if(!signal.aborted){matchPapers(active(),batch.filter(i=>!i.analysis));scheduleDraft()}
   }finally{processor?.terminate()}
 }).catch(()=>{/* A failed measurement can still use the per-scan fallback. */}).finally(()=>{
   for(const item of task.items)delete item.analysis
   if(!task.controller.signal.aborted)scheduleBackground()
 })
}
const removeScan=document.createElement('button')
removeScan.id='removeScan'
removeScan.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>'
// Clean one scan at a time, including scans with a new paper profile. Resolve
// the next item from the live order so edits and reordering take priority.
let background=null,backgroundTimer
$('preset').onchange=()=>{
 const preset=$('preset')
 if(preset.value==='manageSaved'){
   preset.value=preset.dataset.applied
   manageSavedProfiles()
   return
 }
 chooseScope(preset,profiles[preset.value].name,applyPaper)
}
ratio.onchange=()=>chooseScope(ratio,ratio.value==='original'?'each scan’s original ratio':ratio.value==='free'?'free cropping':'a '+ratio.value+' aspect ratio',applyAspect)
function chooseScope(control,label,apply,key=control.value){
 if(batch.length<2)return apply(key,false)
 control.value=control.dataset.applied
 const dialog=$('editScope'),selected=current
 $('scopeQuestion').textContent=control===$('preset')&&key==='other'?
   'Restore the automatic profile for each of the '+batch.length+' artworks?':'Use '+label+' for all '+batch.length+' artworks?'
 $('applyAll').textContent='All '+batch.length+' artworks'
 dialog.querySelector('form').onsubmit=e=>{
   const scope=e.submitter?.value
   if(current===selected&&(scope==='one'||scope==='all'))apply(key,scope==='all')
 }
 dialog.showModal()
}
function applyAspect(key,all){
 finishDrag(true)
 ratio.value=key
 applyRatio()
 updateFrame()
 fit()
 if(!all)return
 const changed=[]
 for(const item of batch){
   if(item===current)continue
   const s=item.state
   if(!s){item.pendingRatio=key;continue}
   if(!s.detected||s.ratio===key)continue
   Object.assign(s,ratioFrame(s,key,s.source))
   s.size=exportBox(s,s.source)
   discardScreen(item)
   item.previewed=false
   if(item.result)changed.push({item,state:s,box:s.applied,result:item.result})
 }
 refreshRatioPreviews(changed)
}
// Decode only one cached image at a time. Never re-clean to change a crop.
async function refreshRatioPreviews(changed){
 for(const {item,state,box,result} of changed){
   const valid=()=>batch.includes(item)&&item!==current&&item.state===state&&state.applied===box&&item.result===result
   if(!valid())continue
   let image
   try{
     image=await createImageBitmap(result.png)
     if(valid())preparedPreview(item,image)
   }catch{/* Opening the scan will rebuild its preview. */}
   finally{image?.close()}
 }
}
function applyPaper(key,all){
 if(all){
   stopBackground()
   for(const item of batch){
     if(item===current)continue
     const state=item.state
     if(state?.settings.paperPreset===key&&!state.sample&&!state.locked)continue
     if(previousScan?.item===item)releasePrevious()
     discardScreen(item)
     item.paperPreset=key
     item.edits=null
     item.result=null
     item.skipped=false
     if(state){
       state.settings.paperPreset=key
       state.settings.custom=profileForItem(item,key)
       state.sample=null
       state.locked=false
     }
   }
 }
 $('preset').value=key
 $('locked').checked=false
 sample=null
 pickingMode(false)
 change()
}
function initialSettings(item){
 const sampleCase=samples.find(c=>c.id===item.id)
 const paperPreset=item.paperPreset||sampleCase?.settings.paperPreset||defaultProfile
 return {framing:true,paperPreset,custom:profileForItem(item,paperPreset),
   color:1,warmth:.1,blue:0,baseInk:1,...(item.look||defaultLook())}
}
function stopBackground(){
 clearTimeout(backgroundTimer)
 if(!background)return
 background.controller.abort()
 background.processor?.terminate()
 background=null
}
function scheduleBackground(){
 clearTimeout(backgroundTimer)
 if(batch.length>1&&!background&&!job)backgroundTimer=setTimeout(prepareNext,30)
}
function keepPrepared(item,d,settings){
 if(!item.state)initialFrame(item,d,settings)
 const s=item.state
 item.result={png:d.png,auto:d.auto,source:d.source,ms:d.ms,proxy:d.proxy}
 preparedPreview(item,d.cleaned,d.original)
}
function preparedPreview(item,image,before){
 const s=item.state
 const right=snapshot(image,s.applied,s.artScale,s.freeBox,s.marks)
 // The snapshot context already maps source pixels to the cropped preview.
 const ctx=right.getContext('2d')
 if(!arrange.has(s.marks))for(const [x,y,w,h] of s.marks)ctx.fillRect(x-s.applied[0]/s.artScale,y-s.applied[1]/s.artScale,w,h)
 if(before||s.mode==='alone')storeScreen(item,{right,left:s.mode==='scan'?snapshot(before,s.applied,s.artScale,s.freeBox):null,mode:s.mode})
 preview(item,right,[0,0,right.width,right.height],1,null)
 item.previewed=true
}
function initialFrame(item,d,settings){
 const source={width:d.cleaned.width,height:d.cleaned.height}
 const base={applied:d.frames.art,artScale:1,freeBox:null,freeFrame:null,frameTarget:'paint',detected:d.frames}
 const frame=ratioFrame(base,item.pendingRatio||'3:4',source)
 item.state={...frame,source,settings,locked:false,sample:null,detected:d.frames,marks:[],undone:[],
   mode:'alone',split:44,size:exportBox(frame,source)}
}
async function prepareNext(){
 if(background||job||!current||!current.result||!original)return
 const start=batch.indexOf(current)
 let item
 for(let offset=1;offset<batch.length;offset++){
   const candidate=batch[(start+offset)%batch.length]
   if(candidate.analysis||candidate.result||candidate.skipped||candidate.state&&!candidate.state.detected)continue
   if(!candidate.file&&!candidate.thumb)continue
   item=candidate
   break
 }
 if(!item)return
 const task=background={item,controller:new AbortController()}
 const settings=item.state?.settings||initialSettings(item)
 function finish(data){
   try{
     if(background!==task)return
     if(data?.error||!data?.cleaned)setProblem(item,scanError(data?.error))
     else if(batch.includes(item)&&item!==current)keepPrepared(item,data,settings)
   }catch{setProblem(item,scanError())}
   finally{
     data?.original?.close()
     data?.cleaned?.close()
     if(background===task){
       stopBackground()
       scheduleBackground()
     }
   }
 }
 try{
   const file=item.file||await get(samples.find(c=>c.id===item.id).asset,task.controller.signal)
   if(background!==task)return
   item.file=file
   const processor=task.processor=new Worker('worker.js')
   processor.onmessage=e=>finish(e.data)
   processor.onerror=()=>finish()
   processor.postMessage({file,settings:{...settings,framing:!item.state},override:item.state?.sample,background:true})
 }catch{finish()}
}
// A selected in-flight scan already has a worker with the source bitmap.
// Hand that worker to the editor and use the editor's revision from now on.
function takeBackground(item){
 if(!background||background.item!==item)return false
 if(!background.processor){stopBackground();return false}
 const active=background.processor
 worker=active
 const expected=revision
 background=null
 active.onmessage=({data})=>{
   active.onmessage=done
   done({data:{...data,revision:expected}})
 }
 active.onerror=()=>{if(worker===active)scanFailed()}
 return true
}

function selectItem(item){
 if(item===current||batchDialog.open)return
 remember()
 const cached=swapScan(item)
 current=item
 for(const entry of batch)entry.button.setAttribute('aria-pressed',String(entry===item))
 removeScan.title='Remove '+item.label
 removeScan.setAttribute('aria-label',removeScan.title)
 item.tile.append(removeScan)
 item.tile.scrollIntoView({block:'nearest',inline:'nearest'})
 load(item.id,item.file,item,cached)
}
// Preview the insertion in CSS. Commit once on release so cancelling never
// changes the export order, selected scan or its live edit state.
let sorting=null,ignoreTileClick=false
function moveScan(item,to){
 const from=batch.indexOf(item)
 if(from<0||from===to||to<0||to>=batch.length)return
 batch.splice(from,1)
 batch.splice(to,0,item)
 drawStrip()
 item.tile.scrollIntoView({block:'nearest',inline:'nearest'})
}
function trackSort(){
 const s=sorting
 const r=strip.getBoundingClientRect()
 const pos=s.y
 const start=r.top,end=r.bottom
 const speed=Math.max(-10,Math.min(10,Math.min(0,pos-start-24)/3+Math.max(0,pos-end+24)/3))
 if(speed)strip.scrollTop+=speed
 const to=Math.max(0,Math.min(batch.length-1,Math.round((pos-start+strip.scrollTop-s.first)/s.step)))
 if(to!==s.to){
   s.to=to
   const preview=batch.slice()
   preview.splice(s.from,1)
   preview.splice(to,0,s.item)
   preview.forEach((entry,i)=>entry.tile.style.order=i)
 }
 s.ghost.style.transform='translate('+(s.x-s.dx)+'px,'+(s.y-s.dy)+'px) scale(1.09)'
 s.frame=requestAnimationFrame(trackSort)
}
function liftScan(){
 const s=sorting
 const r=s.item.img.getBoundingClientRect(),area=strip.getBoundingClientRect()
 const a=batch[0].tile.getBoundingClientRect(),b=batch[1].tile.getBoundingClientRect()
 s.step=b.top-a.top
 s.first=a.top-area.top+strip.scrollTop+a.height/2
 s.dx=Math.min(r.width*.8,s.startX-r.left)
 s.dy=s.startY-r.top
 s.ghost=s.item.img.cloneNode()
 s.ghost.hidden=false
 s.ghost.className='scanFloat'
 s.ghost.style.width=r.width+'px'
 s.ghost.style.height=r.height+'px'
 document.body.append(s.ghost)
 s.item.tile.classList.add('lifted')
 strip.classList.add('sorting')
 trackSort()
}
function endSort(commit){
 const s=sorting
 if(!s)return
 sorting=null
 clearTimeout(s.timer)
 if(!s.ghost)return
 cancelAnimationFrame(s.frame)
 ignoreTileClick=true
 s.ghost.remove()
 strip.classList.remove('sorting')
 s.item.tile.classList.remove('lifted')
 for(const entry of batch)entry.tile.style.order=''
 if(commit)moveScan(s.item,s.to)
}
strip.addEventListener('click',e=>{
 if(ignoreTileClick&&e.detail){
   e.preventDefault()
   e.stopPropagation()
 }
},true)
strip.addEventListener('pointerdown',e=>{
 ignoreTileClick=false
 if(sorting){endSort(false);return}
 const item=batch.find(entry=>entry.button===e.target.closest('button'))
 if(!item||!e.isPrimary||e.button!==0||batch.length<2||job)return
 const from=batch.indexOf(item)
 const s=sorting={item,from,to:from,id:e.pointerId,touch:e.pointerType==='touch',
   startX:e.clientX,startY:e.clientY,x:e.clientX,y:e.clientY}
 item.button.setPointerCapture(s.id)
 if(s.touch)s.timer=setTimeout(liftScan,300)
})
strip.addEventListener('pointermove',e=>{
 const s=sorting
 if(!s||s.id!==e.pointerId)return
 s.x=e.clientX
 s.y=e.clientY
 if(s.ghost||Math.hypot(s.x-s.startX,s.y-s.startY)<6)return
 if(s.touch)endSort(false)
 else liftScan()
})
strip.addEventListener('touchmove',e=>{
 if(sorting?.ghost&&e.cancelable)e.preventDefault()
},{passive:false})
strip.addEventListener('contextmenu',e=>{if(sorting)e.preventDefault()})
strip.addEventListener('pointerup',e=>{
 const s=sorting
 if(!s||s.id!==e.pointerId)return
 if(s.ghost){
   s.x=e.clientX
   s.y=e.clientY
   cancelAnimationFrame(s.frame)
   trackSort()
 }
 endSort(true)
})
for(const type of ['pointercancel','lostpointercapture']){
 strip.addEventListener(type,e=>{if(sorting?.id===e.pointerId)endSort(false)})
}
window.addEventListener('blur',()=>endSort(false))
window.addEventListener('resize',()=>endSort(false))
document.addEventListener('keydown',e=>{if(e.key==='Escape')endSort(false)})
strip.addEventListener('keydown',e=>{
 if(!e.altKey||sorting||!['ArrowUp','ArrowLeft','ArrowDown','ArrowRight'].includes(e.key))return
 const item=batch.find(entry=>entry.button===e.target)
 if(!item)return
 e.preventDefault()
 moveScan(item,batch.indexOf(item)+(['ArrowUp','ArrowLeft'].includes(e.key)?-1:1))
 item.button.focus({preventScroll:true})
})

function drawStrip(){
 scheduleDraft()
 endSort(false)
 strip.replaceChildren()
 const film=$('film'),empty=!batch.length
 film.hidden=false
 film.classList.toggle('empty',empty)
 $('artCount').textContent=batch.length
 $('applyLook').hidden=batch.length<2
 film.classList.toggle('single',batch.length===1)
 batch.forEach((item,index)=>{
   const button=item.button??=document.createElement('button')
   if(!item.img){
     item.tile=document.createElement('div')
     item.tile.className='scanTile'
     item.tile.append(button)
     item.img=document.createElement('img')
     item.img.alt=''
     if(item.thumb)item.img.src=item.thumb
     item.filename=document.createElement('b')
     item.filename.className='fileName'
     button.append(item.img,item.filename,document.createElement('span'))
     button.onclick=()=>{
     selectItem(item)
     if(compactEditor.matches)setSection('')
   }
   }
   button.lastChild.textContent=index+1
   button.setAttribute('aria-pressed',String(item===current))
   strip.append(item.tile)
 })
 refreshFilenames()
}
function startBatch(items,hash='',restore=false,selected=0){
 if(!restore)startDraft(items.every(i=>i.file))
 for(const item of items)item.look??=restore?neutralLook():defaultLook()
 $('feedback').hidden=true
 $('feedback').querySelector('button').onclick=null
 if(!$('welcome').hidden){
   $('welcome').hidden=true
   window.scrollTo(0,0)
 }
 clearBatch()
 batch=items
 batchHash=hash
 drawStrip()
 if(items[0].file||items[0].thumb){
   const pending=restore?items.filter(i=>!i.stock&&!i.state):items
   if(pending.length)analyzeImport(pending)
 }
 selectItem(batch[selected]||batch[0])
 if(!restore)checkpoint()
}
$('addScans').onclick=pickFiles
$('importChoices').onclick=pickFiles

function pickFiles(){ $('file').click() }
$('file').onchange=e=>{
 openFiles([...e.target.files])
 e.target.value=''
}
function addItems(items){
 if(compactEditor.matches)setSection('')
 if(!batch.length)return startBatch(items,items.length===1&&items[0].id?'#'+items[0].id:'')
 batchHash=''
 for(const item of items)item.look=defaultLook()
 batch.push(...items)
 drawStrip()
 analyzeImport(items)
 selectItem(items[0])
}
let feedbackTimer
function feedback(message,undo){
 const box=$('feedback'),button=box.querySelector('button')
 clearTimeout(feedbackTimer)
 box.firstElementChild.textContent=message
 button.hidden=!undo
 const close=()=>{box.hidden=true;button.onclick=null;clearTimeout(feedbackTimer)}
 button.onclick=()=>{close();undo?.()}
 box.lastElementChild.onclick=close
 box.hidden=false
 feedbackTimer=setTimeout(close,undo?12000:8500)
}
function scanError(message){
 if(message?.includes('40 megapixels'))return 'This scan exceeds 40 MP. Crop it or scan at a lower resolution.'
 if(message?.startsWith('This browser couldn’t read the TIFF')||message?.startsWith('This image couldn’t be read'))return message
 return 'Couldn’t process this scan. Try a smaller PNG or JPEG copy.'
}
function setProblem(item,message){
 item.problem=message
 item.skipped=!!message
 item.tile.classList.toggle('failed',!!message)
 item.button.setAttribute('aria-invalid',String(!!message))
}
function scanFailed(message){
 if(!current)return
 clearImport()
 status('')
 $('save').disabled=true
 sheet.hidden=true
 setProblem(current,scanError(message))
 $('scanIssue').querySelector('p').textContent=current.label+' — '+current.problem
 $('scanIssue').hidden=false
 $('skipScan').textContent=batch.length===1?'Back to start':'Skip this scan'
}
$('retryScan').onclick=()=>{
 if(!current)return
 current.result=null
 current.skipped=false
 load(current.id,current.file,current)
}
$('skipScan').onclick=()=>removeScan.click()
function openFiles(files){
 const items=[],skipped=[]
 for(const file of files){
   if(/^image\/(png|jpeg|webp|tiff)$/i.test(file.type)||/\.(png|jpe?g|webp|tiff?)$/i.test(file.name))
     items.push({file,label:file.name.replace(/\.[^.]+$/,'')})
   else skipped.push(file.name)
 }
 if(items.length)addItems(items)
 if(skipped.length)feedback('Skipped '+skipped.slice(0,2).join(', ')+(skipped.length>2?' and '+(skipped.length-2)+' more':'')+'. Choose PNG, JPEG or WebP.')
}
removeScan.onclick=()=>{
 const index=batch.indexOf(current)
 if(index<0)return
 remember()
 const removed=current
 const restoreDraft=draftEnabled
 if(batch.length===1)load(null,null)
 else{
   discardScreen(current)
   batch.splice(index,1)
   if(current.analysis&&!batch.some(i=>i.analysis===current.analysis))current.analysis.controller.abort()
   current=null
   drawStrip()
   selectItem(batch[Math.min(index,batch.length-1)])
 }
 if(!batch.length&&draftEnabled)discardLocal()
 const remaining=batch
 feedback('Removed '+removed.label,()=>{
   if(batch!==remaining)return
   if(removed.analysis?.controller.signal.aborted)delete removed.analysis
   if(removed.tile)removed.tile.querySelector('#removeScan')?.remove()
   if(!batch.length){
     startDraft(restoreDraft)
     startBatch([removed],'',true)
   }else{
     batch.splice(index,0,removed)
     drawStrip()
     selectItem(removed)
   }
   scheduleDraft()
 })
 scheduleDraft()
}

// Reuse completed scans for export. Process untouched scans one at a time.
let job=null,downloadURL=null,exportFile=null,exportAll=false
const moreDownloads=$('moreDownloads')
function toggleZip(open){
 if(moreDownloads.hidden)return
 moreDownloads.setAttribute('aria-expanded',String(open))
 $('downloadBatch').hidden=!open
}
moreDownloads.onclick=()=>toggleZip($('downloadBatch').hidden)
batchDialog.addEventListener('click',e=>{
 if(!moreDownloads.contains(e.target))toggleZip(false)
})
batchDialog.addEventListener('focusin',e=>{
 if(e.target!==moreDownloads&&e.target!==$('downloadBatch'))toggleZip(false)
})
batchDialog.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&moreDownloads.getAttribute('aria-expanded')==='true'){
   e.preventDefault()
   toggleZip(false)
   moreDownloads.focus()
 }
})
function resetExport(){
 toggleZip(false)
 moreDownloads.hidden=true
 $('exportIssue').hidden=true
 $('skippedFiles').hidden=true
 $('progressArt').replaceChildren()
 if(job){
   job.abort()
   job=null
   scheduleBackground()
 }
 if(downloadURL)URL.revokeObjectURL(downloadURL)
 downloadURL=exportFile=null
 $('exportImage').removeAttribute('src')
 $('fileSizes').replaceChildren()
 for(const id of ['downloadFile','downloadBatch','shareFile','shareBatch']){
   $(id).hidden=true
   $(id).onclick=null
   $(id).removeAttribute('href')
 }
}
function closeBatch(){
 resetExport()
 batchDialog.close()
}
$('closeBatch').onclick=closeBatch
batchDialog.oncancel=closeBatch
batchDialog.onclick=e=>{if(e.target===batchDialog)closeBatch()}
async function renderEdited(image,state,quality,onRender){
 let canvas
 try{
   if(state.marks.length&&!arrange.has(state.marks)){
     canvas=document.createElement('canvas')
     canvas.width=image.width
     canvas.height=image.height
     const ctx=canvas.getContext('2d')
     ctx.drawImage(image,0,0)
     drawMarks(ctx,state.marks)
   }
   return await encodeComposition(canvas||image,state.applied,state.artScale,state.freeBox,state.size,quality,onRender,state.marks)
 }finally{
   if(canvas)canvas.width=canvas.height=1
 }
}
async function renderItem(item,signal,quality,onRender){
 if(item===current)return exportComposition(quality,onRender)
 if(item.analysis){await item.analysis.ready;signal.throwIfAborted()}
 const s=item.state
 if(s&&item.result){
   const image=await createImageBitmap(item.result.png)
   try{
     signal.throwIfAborted()
     return await renderEdited(image,s,quality,onRender)
   }finally{image.close()}
 }
 const sampleCase=samples.find(c=>c.id===item.id)
 const file=item.file||await get(sampleCase.asset,signal)
 signal.throwIfAborted()
 const settings=s?.settings||initialSettings(item)
 const processor=new Worker('worker.js')
 let image
 try{
   const data=await new Promise((resolve,reject)=>{
     signal.onabort=()=>reject(signal.reason)
     processor.onerror=()=>reject(Error('Could not read the scan.'))
     processor.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data)
     processor.postMessage({file,settings:{...settings,framing:!s},override:s?.sample})
   })
   image=data.cleaned
   processor.terminate()
   // Export may reach an unvisited scan before the queue does. Keep that
   // cleanup too, so resuming the queue never processes the same scan again.
   try{
     signal.throwIfAborted()
     item.file=file
     keepPrepared(item,data,settings)
   }finally{data.original?.close()}
   const state=item.state
   return await renderEdited(image,state,quality,onRender)
 }finally{
   signal.onabort=null
   processor.terminate()
   image?.close()
 }
}
function compressionSummary(before,after){
 return after<before?((before-after)/before*100).toFixed(1)+'% smaller':'Original size kept'
}
// Date inputs represent midnight UTC. Step through calendar days in UTC
// so daylight saving and the device time zone cannot shift filenames.
const firstDate=$('firstDate')
const compression=$('compression')
const formats={
 png:{},optimized:{},balanced:{colors:'balanced'},palette:{colors:256},smallPalette:{colors:128},
 fine:{quality:0.94},social:{quality:0.86},compact:{quality:0.76}
}
function extension(){
 return formats[compression.value].quality?'.jpg':'.png'
}
const naming=$('naming'),prefix=$('prefix')
function safeBase(value){
 return value.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').trim().replace(/[. ]+$/,'').slice(0,100)
}
// Minimal big-endian TIFF. IFD0 holds ModifyDate and a pointer to the
// Exif IFD, which holds DateTimeOriginal and DateTimeDigitized (CreateDate).
function dateExif(day){
 const stamp=new TextEncoder().encode(day.replaceAll('-',':')+' 12:00:00\0')
 const bytes=new Uint8Array(128),view=new DataView(bytes.buffer)
 bytes.set([77,77,0,42,0,0,0,8])
 function entry(pos,tag,type,count,value){
   view.setUint16(pos,tag)
   view.setUint16(pos+2,type)
   view.setUint32(pos+4,count)
   view.setUint32(pos+8,value)
 }
 view.setUint16(8,2)
 entry(10,0x0132,2,20,68)
 entry(22,0x8769,4,1,38)
 view.setUint16(38,2)
 entry(40,0x9003,2,20,88)
 entry(52,0x9004,2,20,108)
 for(const pos of [68,88,108])bytes.set(stamp,pos)
 return bytes
}
function pngDateChunk(exif){
 const bytes=new Uint8Array(exif.length+12),view=new DataView(bytes.buffer)
 view.setUint32(0,exif.length)
 bytes.set([101,88,73,102],4) // eXIf
 bytes.set(exif,8)
 let crc=-1
 for(const byte of bytes.subarray(4,-4)){
   crc^=byte
   for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)
 }
 view.setUint32(bytes.length-4,~crc)
 return bytes
}
// Insert metadata after encoding so palette reduction and lossless
// optimization cannot strip it. Blob slices keep pixel data untouched.
async function exportFileWithDate(blob,name){
 const day=name.slice(0,10),exif=dateExif(day)
 const lastModified=new Date(day+'T12:00:00').getTime()
 let pos,segment
 if(blob.type==='image/jpeg'){
   const header=new DataView(await blob.slice(0,6).arrayBuffer())
   // Keep the JFIF APP0 marker first when the canvas encoder supplies one.
   pos=header.getUint16(2)===0xffe0?4+header.getUint16(4):2
   segment=new Uint8Array(10+exif.length)
   segment.set([255,225,0,0,69,120,105,102,0,0])
   new DataView(segment.buffer).setUint16(2,segment.length-2)
   segment.set(exif,10)
 }else{
   pos=33 // PNG signature and IHDR
   segment=pngDateChunk(exif)
 }
 return new File([blob.slice(0,pos),segment,blob.slice(pos)],name,{type:blob.type,lastModified})
}
function exportName(index){
 const order=String(index+1).padStart(Math.max(2,String(batch.length).length),'0')
 const base=safeBase(batch[index].label)||'Scan'
 switch(naming.value){
   case 'date':{
     const day=new Date(firstDate.valueAsNumber+index*86400000)
     return day.toISOString().slice(0,10)+extension()
   }
   case 'custom':return safeBase(prefix.value)+(batch.length>1?'-'+order:'')+extension()
   case 'original':return base+extension()
   default:{
     const stem=batch.length>1?order+'-'+base:safeBase(batch[index].id||batch[index].label)||base
     return stem+'-cleaned'+extension()
   }
 }
}
function plannedNames(){
 const used=new Set()
 const names=batch.map((_,i)=>{
   const filename=exportName(i)
   const base=filename.slice(0,-extension().length)
   let unique=filename,n=2
   while(used.has(unique.normalize().toLowerCase()))unique=base+' ('+(n++)+')'+extension()
   used.add(unique.normalize().toLowerCase())
   return unique
 })
 return names
}
function invalidDateRange(){
 return naming.value==='date'&&(!firstDate.value||!firstDate.validity.valid||
   firstDate.valueAsNumber+(batch.length-1)*86400000>Date.UTC(9999,11,31))
}
function refreshFilenames(){
 const invalid=invalidDateRange()||naming.value==='custom'&&!safeBase(prefix.value)
 const names=invalid?null:plannedNames()
 batch.forEach((item,i)=>{
   const filename=names?.[i]||'Name pending'
   item.filename.textContent=filename
   item.button.title=filename+(batch.length>1?' · Drag or hold to reorder · Alt + arrows':'')
   item.button.setAttribute('aria-label',(i+1)+' · '+filename)
 })
 return names
}
function updateNames(){
 $('dateOptions').hidden=naming.value!=='date'
 $('customOptions').hidden=naming.value!=='custom'
 const hint=$('dateHint')
 const names=refreshFilenames()
 const invalid=!names
 $('prepareExport').disabled=invalid
 const list=$('namePreview')
 list.hidden=invalid
 if(invalid){
   hint.textContent=invalidDateRange()?'Choose a valid date range ending by December 31, 9999.':'Enter a file name.'
   return false
 }
 const descriptions={
   number:batch.length>1?'Numbered in thumbnail order, with “-cleaned” added.':'Adds “-cleaned” to the original name.',
   original:'Duplicate names get a number in parentheses.',
   custom:batch.length>1?'Numbered in thumbnail order.':'Uses the name you enter.',
   date:batch.length===1?'Sets the filename and EXIF dates.':'One day per artwork, in order. EXIF dates match each filename.'
 }
 hint.textContent=descriptions[naming.value]
 list.replaceChildren(...names.map((filename,i)=>{
   const row=document.createElement('li'),label=document.createElement('span')
   label.textContent=filename
   row.append(batch[i].img.cloneNode(),label)
   return row
 }))
 return names
}
firstDate.oninput=prefix.oninput=updateNames
naming.onchange=()=>{
 if(naming.value==='date'&&!firstDate.value){
   const now=new Date()
   firstDate.valueAsNumber=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())
 }
 updateNames()
}
function nameStep(){
 resetExport()
 $('dateLabel').textContent=batch.length>1?'Start date for artwork 1':'Date'
 naming.options[0].textContent=batch.length>1?'Order and original name':'Original name + cleaned'
 updateNames()
 $('namePreview').scrollTop=0
 showStep('exportNames','File names',options)
}
$('toNames').onclick=nameStep

// Keep actions outside the scrolling content, including when a mobile
// keyboard reduces the visible part of the layout viewport.
function fitExportDialog(){
 const view=window.visualViewport
 if(!batchDialog.open||!view||view.scale!==1)return
 batchDialog.style.setProperty('--visibleHeight',view.height+'px')
 batchDialog.style.setProperty('--visibleTop',view.offsetTop+'px')
}
window.visualViewport?.addEventListener('resize',fitExportDialog)
window.visualViewport?.addEventListener('scroll',fitExportDialog)
const stepActions={exportSettings:'toNames',exportNames:'prepareExport',exportWorking:'cancelBatch',exportReady:'readyActions'}
function showStep(id,title,back){
 for(const [step,action] of Object.entries(stepActions)){
   $(step).hidden=$(action).hidden=id!==step
 }
 $('batchTitle').textContent=title
 $('exportBack').hidden=!back
 $('exportBack').onclick=back||null
 if(!batchDialog.open)batchDialog.showModal()
 fitExportDialog()
 batchDialog.querySelector('.exportSteps').scrollTop=0
 $('batchTitle').focus({preventScroll:true})
}
function outputDimensions(){
 const box=exportBox()
 return dims(box)+(box===applied?'':' · Scaled to fit export limits')
}
function options(){
 resetExport()
 exportAll=batch.length>1
 const stack=batchDialog.querySelector('.miniStack')
 stack.replaceChildren(...batch.filter(item=>item.img.src).slice(0,3).reverse().map(item=>item.img.cloneNode()))
 updateFormat()
 showStep('exportSettings','Export options')
}
compression.onchange=updateFormat
function updateFormat(){
 refreshFilenames()
 const all=exportAll
 const format=formats[compression.value]
 const kind=format.quality?'JPEG':'PNG'
 $('outputName').textContent=all?batch.length+' artworks':current.label
 $('outputInfo').hidden=all
 if(!all)$('outputInfo').textContent=outputDimensions()
 $('prepareExport').textContent=all?'Prepare '+batch.length+' '+kind+'s':'Prepare '+kind
}
$('save').onclick=()=>{
 endSort(false)
 if(!current||!original||batchDialog.open)return
 options()
}
$('cancelBatch').onclick=nameStep

function previewPrint(output){
 // Reuse the composed pixels before encoding, without decoding another full scan.
 const canvas=document.createElement('canvas')
 const scale=Math.min(1,528/Math.max(output.width,output.height))
 canvas.width=Math.max(1,Math.round(output.width*scale))
 canvas.height=Math.max(1,Math.round(output.height*scale))
 const ctx=canvas.getContext('2d')
 if(!ctx)return
 ctx.imageSmoothingQuality='high'
 ctx.drawImage(output,0,0,canvas.width,canvas.height)
 $('progressArt').lastElementChild.replaceChildren(canvas)
}
function previewProgress(items,index,filename){
 const art=$('progressArt')
 const cards=[items[index-1],items[index+1],items[index]]
 art.replaceChildren(...cards.map(item=>{
   const card=document.createElement('div')
   if(item&&item.img.src)card.append(item.img.cloneNode())
   return card
 }))
 $('progressName').textContent=filename
 $('progressCount').textContent=items.length>1?(index+1)+' of '+items.length:''
}
function resolveExportError(item,error,signal,canSkip){
 const panel=$('exportIssue')
 panel.hidden=false
 panel.querySelector('p').textContent=item.label+' — '+scanError(error.message)
 $('skipFile').hidden=!canSkip
 $('batchProgress').textContent='Check this artwork'
 return new Promise(resolve=>{
   const finish=action=>{
     panel.hidden=true
     $('retryFile').onclick=$('skipFile').onclick=null
     signal.removeEventListener('abort',cancel)
     resolve(action)
   }
   const cancel=()=>finish('cancel')
   signal.addEventListener('abort',cancel,{once:true})
   $('retryFile').onclick=()=>finish('retry')
   $('skipFile').onclick=()=>finish('skip')
   $('retryFile').focus()
 })
}
$('prepareExport').onclick=async()=>{
 if(job)return
 const names=updateNames()
 if(!names)return
 const dated=naming.value==='date'
 const items=batch.slice()
 const {quality,colors}=formats[compression.value]
 const compress=colors||compression.value==='optimized'
 const progress=$('batchProgress'),meter=$('batchMeter')
 const files=[],completed=[],missed=[]
 let bytes=0
 stopBackground()
 job=new AbortController()
 const {signal}=job
 meter.hidden=false
 $('progressArt').hidden=false
 // Count the render and compression passes separately. The worker reports
 // completed rows so the bar can move even for a single large scan.
 const passes=compress?2:1
 meter.max=items.length*passes+Number(exportAll)
 meter.value=0
 $('cancelBatch').textContent='Cancel'
 showStep('exportWorking','Preparing export')
 try{
   remember()
   for(const [index,item] of items.entries()){
     previewProgress(items,index,names[index])
     while(true){
       try{
         progress.textContent=quality?'Encoding JPEG':'Rendering PNG'
         const raw=await renderItem(item,signal,quality,previewPrint)
         signal.throwIfAborted()
         meter.value=index*passes+1
         if(compress){
           progress.textContent=typeof colors==='number'?'Reducing colors':'Compressing PNG'
         }
         const encoded=compress?await compressFile(raw,signal,colors,fraction=>{
           if(signal.aborted)return
           meter.value=index*passes+1+fraction
         }):raw
         signal.throwIfAborted()
         files.push(dated?await exportFileWithDate(encoded,names[index]):new File([encoded],names[index],{type:encoded.type}))
         bytes+=raw.size
         completed.push(item)
         setProblem(item,'')
         break
       }catch(error){
         signal.throwIfAborted()
         const action=await resolveExportError(item,error,signal,files.length>0||index<items.length-1)
         signal.throwIfAborted()
         if(action==='skip'){missed.push(item.label);break}
       }
     }
     meter.value=(index+1)*passes
   }
   let output=files[0]
   if(exportAll){
     progress.textContent='Creating ZIP'
     $('progressName').textContent='Artwork.zip'
     const {downloadZip}=await import('./client-zip.js')
     signal.throwIfAborted()
     output=await downloadZip(files).blob()
     signal.throwIfAborted()
   }
   $('skippedFiles').hidden=!missed.length
   $('skippedFiles').textContent='Skipped '+missed.join(', ')+'. File names and dates kept their original positions.'
   showResult(output,files,compress?compressionSummary(bytes,files.reduce((sum,f)=>sum+f.size,0)):'',signal,completed)
 }catch(err){
   if(signal.aborted)return
   meter.hidden=$('progressArt').hidden=true
   $('progressName').textContent=$('progressCount').textContent=''
   $('batchTitle').textContent='Export stopped'
   progress.textContent='Couldn’t finish the export. Try a smaller batch or another format.'
   $('cancelBatch').textContent='Back to file names'
 }
}
function fileSize(bytes){
 return bytes<1000000?Math.ceil(bytes/1000)+' KB':(bytes/1000000).toFixed(2)+' MB'
}
function showFileSizes(files,completed=batch){
 const list=$('fileSizes')
 list.hidden=!exportAll
 if(!exportAll)return
 list.replaceChildren(...files.map((file,i)=>{
   const row=document.createElement('li')
   const label=document.createElement('span')
   label.textContent=label.title=file.name
   const size=document.createElement('strong')
   size.textContent=fileSize(file.size)
   size.title=file.size.toLocaleString()+' bytes'
   const preview=completed[i].img.cloneNode()
   row.append(preview,label,size)
   return row
 }))
 list.scrollTop=0
}
function showResult(output,files,savings,signal,completed){
 const kind=files[0].type==='image/jpeg'?'JPEG':'PNG'
 showFileSizes(files,completed)
 const link=$(exportAll?'downloadBatch':'downloadFile'),share=$(exportAll?'shareBatch':'shareFile')
 const help=$('exportHelp')
 link.href=downloadURL=URL.createObjectURL(output)
 link.hidden=false
 $('exportImage').hidden=exportAll
 if(!exportAll){
   exportFile=output
   $('exportImage').src=downloadURL
   link.download=output.name
   link.textContent='Download '+kind
   $('exportImage').alt='Cleaned '+kind
 }
 $('exportSize').textContent=exportAll?files.length+' '+kind+(files.length===1?'':'s'):outputDimensions()
 $('fileSummary').textContent=[exportAll?'ZIP':output.name,fileSize(output.size),savings].filter(Boolean).join(' · ')
 let supported=false
 try{supported=mobileSave&&!!navigator.share&&navigator.canShare?.({files})}catch{}
 share.hidden=!supported
 share.disabled=false
 if(exportAll&&supported){
   $('fileSummary').textContent=[fileSize(files.reduce((sum,f)=>sum+f.size,0)),savings].filter(Boolean).join(' · ')
   moreDownloads.hidden=false
   toggleZip(false)
 }
 link.classList.toggle('secondary',!!supported&&!exportAll)
 help.textContent=supported?'On iPhone, choose Save Image'+(exportAll?'s':'')+' in the share sheet to add to Photos.':
   mobileSave&&!exportAll?'Touch and hold the image to see saving options, or download the '+kind+'.':''
 share.onclick=async()=>{
   toggleZip(false)
   share.disabled=true
   try{
     await navigator.share({files})
     if(!signal.aborted&&!exportAll)closeBatch()
   }catch(err){
     if(!signal.aborted&&err.name!=='AbortError')help.textContent='Sharing failed. You can still download the '+(exportAll?'ZIP.':kind+'.')
   }finally{
     if(!signal.aborted)share.disabled=false
   }
 }
 showStep('exportReady',exportAll?'Images ready':'Image ready',nameStep)
}
