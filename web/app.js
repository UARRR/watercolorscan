/* Copyright 2026 Marcel Wichmann · SPDX-License-Identifier: GPL-3.0-only */
const $=id=>document.getElementById(id)
for(const [id,p] of Object.entries(profiles)) $("preset").add(new Option(p.name,id))
if(Object.keys(savedPapers).length)$('preset').add(new Option('Manage saved profiles…','manageSaved'))
const labels={'pith-26':'Pith · 26','pith-27':'Pith · 27','pith-28':'Pith · 28','arches':'Arches · Grain & ink','transparent-margins':'Transparent margins','blues-neutral':'Blues · Neutral','blues-shifted':'Blues · Shifted','yellow-wash':'Yellow & pale washes'}
const controls=[
 ['paper','Paper whitening',0,100,100],['color','Color intensity',0,150,100],
 ['warmth','Warmth',-100,100,10],['ink','Ink strength',0,150,100],
 ['blue','Blue hue',-50,50,0]
]
let cases=[],example,worker,original,mac,download,mode='alone',timer,reference,generation=0,revision=0
for(const [id,title,min,max,value] of controls){
 $('sliders').insertAdjacentHTML('beforeend',`<label><span class="row">${title}<output id="${id}Val"></output></span><input id="${id}" type="range" min="${min}" max="${max}" value="${value}"></label>`)
}
let cleaned,frames,applied=null,drag=null
const fullRect=()=>[0,0,original.width,original.height]
const dims=box=>box[2]+' × '+box[3]+' px'
const equalBox=(a,b)=>a.every((v,i)=>v===b[i])
const labelsBySide={n:'Top',s:'Bottom',w:'Left',e:'Right',nw:'Top left',ne:'Top right',se:'Bottom right',sw:'Bottom left'}

// applied is the frame in scaled artwork pixels. Convert to source coordinates
// for both preview layers, sampling, Whiteout and the PNG encoder.
let artScale=1
function sourceBox(){
 return applied.map(n=>n/artScale)
}
function artworkBounds(){
 const [x,y,w,h]=freeBox||fullRect()
 return [Math.max(0,x),Math.max(0,y),Math.min(original.width,x+w),Math.min(original.height,y+h)]
   .map(n=>Math.round(n*artScale))
}
function updateFrame(){
 queueThumb()
 $('framing').hidden=!frames
 $('grips').hidden=!frames
 updateMoveTool()
 if(!original)return
 const [x,y,w,h]=sourceBox()
 for(const canvas of [$('right'),$('left')]){
   // A preset mats the free crop so discarded scanner edges stay hidden.
   const [l,t,a,b]=freeBox||fullRect()
   const pct=(n,total)=>Math.max(0,n)/total*100+'%'
   canvas.style.clipPath=freeBox?'inset('+[pct(t,original.height),pct(original.width-l-a,original.width),
     pct(original.height-t-b,original.height),pct(l,original.width)].join(' ')+')':''
   Object.assign(canvas.style,{left:-x/w*100+'%',top:-y/h*100+'%',width:original.width/w*100+'%',height:original.height/h*100+'%'})
 }
}
const ratio=$('ratio')
let freeBox=null,freeFrame=null
const defaultMargin=5
let frameTarget='paint'
function centeredOrigin(center,size){
 return Math.round(center-size/2)
}
function compose(mask,percent,unit,center){
 const [x,y,w,h]=mask
 const pad=Math.ceil(Math.min(w,h)*percent/100)
 const box=[x-pad,y-pad,w+2*pad,h+2*pad]
 if(!unit)return box
 if(!center)return fitRatio(box,unit)
 // Keep the same optical anchor as dragging. Allow equal room on both
 // sides for the farther edge of the protected drawing, including padding.
 const span=center.map((c,i)=>Math.ceil(2*Math.max(c-box[i],box[i]+box[i+2]-c)))
 const [,,width,height]=fitRatio([0,0,...span],unit)
 return [centeredOrigin(center[0],width),centeredOrigin(center[1],height),width,height]
}
function pixelBudget(source=original){
 return Math.max(source.width*source.height,matchMedia('(pointer:coarse)').matches?16000000:40000000)
}
// Use whole ratio units for standard formats. Arbitrary scan dimensions
// need single-pixel rounding to keep the original proportions adjustable.
function units(value=ratio.value,source=original){
 if(value!=='original')return value.split(':').map(Number)
 const longest=Math.max(source.width,source.height)
 return [source.width/longest,source.height/longest]
}
function maxUnits(a,b,budget=pixelBudget()){
 return Math.floor(Math.min(16384/a,16384/b,Math.sqrt(budget/(a*b))))
}
function lockedBox(box,side,dx,dy){
 const [x,y,w,h]=box,[a,b]=units()
 const sx=side.includes('w')?-1:side.includes('e')?1:0
 const sy=side.includes('n')?-1:side.includes('s')?1:0
 const start=ratio.value==='original'?Math.max(w,h):w/a
 const delta=(dx*sx*a+dy*sy*b)/(sx*sx*a*a+sy*sy*b*b)
 const max=Math.max(start,maxUnits(a,b))
 const count=Math.max(1,Math.min(max,start+Math.sign(delta)*Math.ceil(Math.abs(delta))))
 const width=Math.max(1,Math.round(a*count)),height=Math.max(1,Math.round(b*count))
 const left=x+Math.round((w-width)*(1-sx)/2)
 const top=y+Math.round((h-height)*(1-sy)/2)
 const [l,t,r,bottom]=artworkBounds()
 if(left>=r||left+width<=l||top>=bottom||top+height<=t)return box
 return [left,top,width,height]
}
function fitRatio([x,y,w,h],[a,b]){
 const count=Math.ceil(Math.max(w/a,h/b)-1e-8)
 const width=Math.max(w,Math.round(count*a)),height=Math.max(h,Math.round(count*b))
 return [x-Math.floor((width-w)/2),y-Math.floor((height-h)/2),width,height]
}
function ratioFrame({applied,artScale,freeBox,freeFrame,frameTarget,detected:frames},value,source){
 // Presets share a saved free composition, including its scale.
 if(freeFrame){
   applied=freeFrame.box
   artScale=freeFrame.scale
 }
 if(value==='free'){
   freeBox=freeFrame?.mask||null
   freeFrame=null
 }else{
   // Explicit freehand edits take precedence over a fresh detection.
   if(!freeFrame&&(artScale!==1||!equalBox(applied,freeBox?compose(freeBox,defaultMargin,null):frames.art)))frameTarget=null
   freeFrame??={box:applied,scale:artScale,mask:freeBox}
   if(frameTarget){
     artScale=1
     freeBox=frames.paint||frames.art
     applied=compose(freeBox,defaultMargin,units(value,source),frames.center)
   }else{
     freeBox=applied.map(n=>n/artScale)
     applied=fitRatio(applied,units(value,source))
   }
 }
 return {applied,artScale,freeBox,freeFrame,frameTarget,ratio:value}
}
function displayRatio(){
 ratio.dataset.applied=ratio.value
 $('ratioLabel').textContent=ratio.selectedOptions[0].textContent.split(' / ')[0]
}
function applyRatio(){
 displayRatio()
 const state={applied,artScale,freeBox,freeFrame,frameTarget,detected:frames}
 ;({applied,artScale,freeBox,freeFrame,frameTarget}=ratioFrame(state,ratio.value,original))
}
// The crop origin moves opposite to the artwork. Keep the saved free crop
// fixed so moving the image never brings back discarded scanner edges.
function reposition([x,y,w,h],dx,dy){
 const [left,top,right,bottom]=artworkBounds()
 return [Math.max(left-w+1,Math.min(right-1,x-dx)),
         Math.max(top-h+1,Math.min(bottom-1,y-dy)),w,h]
}
function resized(box,side,dx,dy){
 if(!side)return reposition(box,dx,dy)
 if(ratio.value!=='free')return lockedBox(box,side,dx,dy)
 const [x,y,w,h]=box
 const clamp=(n,min,max)=>Math.min(max,Math.max(min,n))
 // Retain a piece of the scan, and bound the output canvas allocation.
 const budget=pixelBudget()
 const [imageLeft,imageTop,imageWidth,imageHeight]=artworkBounds()
 const maxW=Math.max(w,Math.min(16384,Math.floor(budget/h)))
 const left=side.includes('w')?clamp(x+dx,x+w-maxW,Math.min(imageWidth-1,x+w-1)):x
 const right=side.includes('e')?clamp(x+w+dx,Math.max(imageLeft+1,x+1),x+maxW):x+w
 const maxH=Math.max(h,Math.min(16384,Math.floor(budget/(right-left))))
 const top=side.includes('n')?clamp(y+dy,y+h-maxH,Math.min(imageHeight-1,y+h-1)):y
 const bottom=side.includes('s')?clamp(y+h+dy,Math.max(imageTop+1,y+1),y+maxH):y+h
 return [left,top,right-left,bottom-top]
}
// Use the visual balance measured during cleanup. Never substitute the
// center of the paper. Keep the magnetic distance constant in screen pixels.
function snapArtwork(box,e){
 const center=frames.center
 if(ratio.value==='free'||!center)return
 const bounds=artworkBounds()
 const point=center.map(n=>n*artScale)
 if(point.some((n,i)=>n<bounds[i]||n>=bounds[i+2]))return
 const radius=e.pointerType==='touch'?6:4
 for(const [i,guide] of ['snapX','snapY'].entries()){
   const target=centeredOrigin(point[i],box[i+2])
   const distance=Math.abs(target-box[i])*drag.scale
   // Leave a little more room to release than to catch. A straight drag
   // shouldn't pull a deliberately offset perpendicular axis into place.
   const held=sheet.classList.contains(guide)
   const previous=Math.abs(target-drag.previous[i])*drag.scale
   const catchable=distance<previous||target===drag.box[i]||distance===0
   const snap=!e.altKey&&(held?distance<=radius+3:catchable&&distance<=radius)
   drag.previous[i]=box[i]
   sheet.classList.toggle(guide,snap)
   if(snap)box[i]=target
 }
}
function finishDrag(cancel=false){
 if(!drag)return
 const start=drag
 drag=null
 if(cancel)applied=start.box
 sheet.style.translate=''
 sheet.classList.remove('moving','cropping','snapX','snapY')
 updateFrame()
 fit()
}
document.addEventListener('keydown',e=>{if(e.key==='Escape')finishDrag(true)})
for(const [side,label] of Object.entries(labelsBySide)){
 const handle=document.createElement('button')
 handle.type='button'
 handle.className='grip '+side
 handle.setAttribute('aria-label',label+' crop '+(side.length===1?'edge':'corner'))
 handle.title=label+' · Drag or use arrow keys'
 handle.style.cursor=side+'-resize'
 $('grips').append(handle)
 bindDrag(handle,side)
}
const imageClip=$('imageClip')
bindDrag(imageClip,null)
function updateMoveTool(){
 const enabled=!!frames&&!picking&&!marking&&mode==='alone'
 $('moveTool').setAttribute('aria-pressed',String(enabled))
 imageClip.tabIndex=enabled?0:-1
 imageClip.classList.toggle('movable',enabled)
}
function bindDrag(handle,side){
 handle.onpointerdown=e=>{
   if(pinch||drag||!e.isPrimary||e.button!==0||!frames||picking||marking)return
   if(!side&&imageClip.tabIndex<0)return
   e.preventDefault()
   handle.setPointerCapture(e.pointerId)
   if(side)sheet.classList.add('cropping')
   const rect=sheet.getBoundingClientRect()
   drag={id:e.pointerId,box:applied,previous:applied.slice(0,2),x:e.clientX,y:e.clientY,rect,scale:rect.width/applied[2]}
 }
 handle.onpointermove=e=>{
   if(drag?.id!==e.pointerId)return
   const {box,scale,rect}=drag
   const mx=e.clientX-drag.x,my=e.clientY-drag.y
   if(!side&&!drag.moved){
     if(Math.hypot(mx,my)<(e.pointerType==='touch'?5:2))return
     drag.moved=true
     sheet.classList.add('moving')
   }
   applied=resized(box,side,Math.round(mx/scale),Math.round(my/scale))
   if(!side)snapArtwork(applied,e)
   updateFrame()
   if(!side)return
   // During a drag, hold the opposite edge fixed instead of continually
   // fitting the new dimensions under the pointer.
   sheet.style.width=applied[2]*scale+'px'
   sheet.style.height=applied[3]*scale+'px'
   sheet.style.translate=''
   const now=sheet.getBoundingClientRect()
   const dx=rect.left-now.left+(applied[0]-box[0])*scale
   const dy=rect.top-now.top+(applied[1]-box[1])*scale
   sheet.style.translate=dx+'px '+dy+'px'
 }
 handle.onpointercancel=e=>{if(drag?.id===e.pointerId)finishDrag(true)}
 handle.onlostpointercapture=e=>{if(drag?.id===e.pointerId)finishDrag()}
 handle.onkeydown=e=>{
   if(marking||drag||pinch||(!side&&imageClip.tabIndex<0)||!e.key.startsWith('Arrow'))return
   e.preventDefault()
   const step=e.shiftKey?10:1
   const dx=e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0
   const dy=e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0
   applied=resized(applied,side,dx,dy)
   updateFrame()
   fit()
 }
}
const initialPaper=()=>example?.settings.paperPreset||defaultProfile
const initialSlider=([id,,,,value])=>id==='blue'?Math.round((example?.settings.blues?.hue||0)*100):value
function values(){
 $('preset').querySelector('[value="other"]').text=automaticLabel(current)
 $('preset').dataset.applied=$('preset').value
 $('paperLabel').textContent=$('preset').selectedOptions[0]?.text||''
 const settings={framing:!example?.paper,paperPreset:$('preset').value,crop:example?.settings.crop}
 $('reset').hidden=!sample&&!$('locked').checked&&settings.paperPreset===initialPaper()&&
   controls.every(control=>Number($(control[0]).value)===initialSlider(control))
 settings.custom=profileForItem(current,settings.paperPreset)
 for(const [id] of controls){
   settings[id]=Number($(id).value)/100
   $(id+'Val').value=$(id).value+'%'
 }
 return settings
}
let sample=null,picking=false,paperText=''
function pickingMode(active){
 if(active)$('sheet').classList.remove('peek')
 picking=active
 updateMoveTool()
 if(original && active)paint('left',original)
 if(original && !active && mode==='ref' && mac)paint('left',mac)
 $('sheet').classList.toggle('picking',active)
 $('sample').textContent=active?'Cancel':'Sample paper'
 $('paperInfo').textContent=active?'Tap blank paper on the original scan.':paperText
}
$('sample').onclick=()=>pickingMode(!picking)
$('clear').onclick=()=>{sample=null;pickingMode(false);change()}
document.addEventListener('keydown',e=>{if(e.key==='Escape')pickingMode(false)})
$('sheet').addEventListener('click',e=>{
 if(!picking||e.target.closest('.grip'))return
 const bounds=$('sheet').getBoundingClientRect()
 const [ox,oy,w,h]=sourceBox()
 const x=ox+(e.clientX-bounds.left)/bounds.width*w
 const y=oy+(e.clientY-bounds.top)/bounds.height*h
 const [l,t,u,v]=freeBox||fullRect()
 if(x<Math.max(0,l)||y<Math.max(0,t)||x>=Math.min(original.width,l+u)||y>=Math.min(original.height,t+v)){
   $('paperInfo').textContent='Sample the original paper inside the white margin.'
   return
 }
 const size=Math.min(original.width,original.height,41)
 const canvas=document.createElement('canvas')
 canvas.width=canvas.height=size
 const ctx=canvas.getContext('2d')
 const left=Math.max(0,Math.min(original.width-size,Math.floor(x-size/2)))
 const top=Math.max(0,Math.min(original.height-size,Math.floor(y-size/2)))
 ctx.drawImage(original,-left,-top)
 const pixels=ctx.getImageData(0,0,size,size).data
 const rgb=[0,1,2].map(k=>pixels.filter((_,i)=>i%4===k).sort()[Math.floor(size*size/2)])
 if(Math.min(...rgb)<165||Math.min(...rgb)===255){
   $('paperInfo').textContent='Choose a light, unpainted area away from the border.'
   return
 }
 sample=rgb
 $('locked').checked=false
 pickingMode(false)
 change()
})
function defaults(){
 sample=null
 pickingMode(false)
 $('preset').value=initialPaper()
 $('locked').checked=false
 for(const control of controls)$(control[0]).value=initialSlider(control)
 values()
}
const viewport=$('viewport'),sheet=$('sheet')
const settings=$('settings'),panel=$('detailsPanel')
function setPanel(open,focus=true){
 if(!open&&picking)pickingMode(false)
 panel.inert=panel.hidden=!open
 settings.setAttribute('aria-expanded',String(open))
 if(!open&&focus)settings.focus({preventScroll:true})
}
settings.onclick=()=>setPanel(panel.hidden)
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!panel.hidden&&!drag&&!marking&&!picking&&!document.querySelector('dialog[open]')){
   setPanel(false)
 }
},true)
let pinch=null,splitStart=null,ignoreTap=false
// Rectangles stay in source pixels, independent of the current crop and zoom.
const marks=[],undone=[]
let marking=false,stroke=null
const surface=$('markSurface')
// Use a real white pixel for the drag preview and the full-resolution image.
// Browsers can recolor CSS backgrounds when forcing dark mode.
const whiteTile=new ImageData(256,256)
whiteTile.data.fill(255)
$('pendingMark').getContext('2d').putImageData(whiteTile,0,0,0,0,1,1)
function drawMarks(ctx,areas=marks){
 for(const area of areas){
   const [left,top,width,height]=area
   for(let y=0;y<height;y+=whiteTile.height){
     for(let x=0;x<width;x+=whiteTile.width){
       ctx.putImageData(whiteTile,left+x,top+y,0,0,
         Math.min(whiteTile.width,width-x),Math.min(whiteTile.height,height-y))
     }
   }
 }
}
function refreshMarks(areas=marks){
 queueThumb()
 drawMarks($('right').getContext('2d'),areas)
 $('undoMark').disabled=!marks.length
 $('redoMark').disabled=!undone.length
 $('markCount').textContent=marks.length?marks.length+' marked':''
}
// Measure the actual layout on each side of the mode change. Only animate
// the displayed sheet, keeping source coordinates and the export untouched.
let sheetMotion
function settleSheet(){
 sheetMotion?.cancel()
 sheetMotion=null
}
function transitionSheet(from){
 const to=sheet.getBoundingClientRect()
 if(!from.width||!to.width)return
 const dx=from.x-to.x+(from.width-to.width)/2
 const dy=from.y-to.y+(from.height-to.height)/2
 const base=marking?'translate(-50%,-50%) ':''
 const motion=sheetMotion=sheet.animate([
   {transform:base+'translate('+dx+'px,'+dy+'px) scale('+from.width/to.width+','+from.height/to.height+')'},
   {transform:base+'translate(0px,0px) scale(1)'}
 ],{duration:compactEditor.matches?(marking?280:230):340,easing:'cubic-bezier(.22,.78,.22,1)'})
 motion.onfinish=()=>{if(sheetMotion===motion)settleSheet()}
}
window.addEventListener('resize',settleSheet)
for(const event of ['wheel','gesturestart'])sheet.addEventListener(event,settleSheet,{capture:true,passive:true})
sheet.addEventListener('pointerdown',e=>{
 if(!marking||e.button!==0||spaceDown||!e.isPrimary)settleSheet()
},true)
function stopStroke(){
 if(stroke&&sheetMotion?.playState==='paused')sheetMotion.play()
 stroke=null
 $('pendingMark').hidden=true
}
function editMarks(active){
 const from=active!==marking&&original&&!reduceMotion.matches?sheet.getBoundingClientRect():null
 settleSheet()
 pinch=trackpad=null
 resetInspection()
 stopStroke()
 finishDrag(true)
 if(picking)pickingMode(false)
 if(active&&compactEditor.matches&&!panel.hidden)setPanel(false,false)
 marking=active
 document.body.classList.toggle('retouching',active)
 editorBar.inert=active
 updateMoveTool()
 sheet.classList.toggle('marking',active)
 $('moveTool').hidden=$('views').hidden=$('whiteout').hidden=active
 $('markTools').hidden=surface.hidden=$('markHint').hidden=!active
 $('framing').hidden=!frames
 $('sample').disabled=active
 if(!active&&original)show('alone')
 // Update hit testing immediately when the Whiteout controls resize the canvas.
 if(original)fit()
 if(from)transitionSheet(from)
}
$('moveTool').onclick=()=>{
 show('alone')
 imageClip.focus({preventScroll:true})
}
$('whiteout').onclick=()=>{
 show('alone')
 editMarks(true)
}
$('finishMarks').onclick=()=>editMarks(false)
$('undoMark').onclick=()=>{
 if(!marks.length)return
 stopStroke()
 const patch=marks.pop()
 undone.push(patch)
 $('right').getContext('2d').drawImage(cleaned,0,0)
 refreshMarks()
}
$('redoMark').onclick=()=>{
 if(!undone.length)return
 stopStroke()
 marks.push(undone.pop())
 refreshMarks([marks.at(-1)])
}
document.addEventListener('keydown',e=>{
 if(!marking||batchDialog.open||$('picker')?.open)return
 if(e.key==='Escape'){
   if(stroke)stopStroke()
   else editMarks(false)
 }
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){
   e.preventDefault()
   $(e.shiftKey?'redoMark':'undoMark').click()
 }
})
function selection(e){
 const rect=surface.getBoundingClientRect()
 const [x,y,w,h]=sourceBox()
 const dx=e.clientX-stroke.x,dy=e.clientY-stroke.y
 const dot=Math.hypot(dx,dy)<4
 const radius=dot?4:0
 const sx=stroke.x-rect.left,sy=stroke.y-rect.top
 const [l,t,u,v]=freeBox||fullRect()
 const left=Math.max(0,Math.floor(l),Math.floor(x+Math.max(0,sx+Math.min(0,dx)-radius)*w/rect.width))
 const top=Math.max(0,Math.floor(t),Math.floor(y+Math.max(0,sy+Math.min(0,dy)-radius)*h/rect.height))
 const right=Math.min(original.width,Math.ceil(l+u),Math.ceil(x+Math.min(rect.width,sx+Math.max(0,dx)+radius)*w/rect.width))
 const bottom=Math.min(original.height,Math.ceil(t+v),Math.ceil(y+Math.min(rect.height,sy+Math.max(0,dy)+radius)*h/rect.height))
 const preview=$('pendingMark')
 preview.hidden=right<=left||bottom<=top
 if(preview.hidden)return null
 Object.assign(preview.style,{left:(left-x)/w*100+'%',top:(top-y)/h*100+'%',
   width:(right-left)/w*100+'%',height:(bottom-top)/h*100+'%'})
 return [left,top,right-left,bottom-top]
}
surface.onpointerdown=e=>{
 if(!marking||pinch||stroke||!e.isPrimary)return
 if(e.button===1||e.button===0&&spaceDown&&e.pointerType==='mouse'){
   e.preventDefault()
   surface.setPointerCapture(e.pointerId)
   viewPan={id:e.pointerId,x:e.clientX-viewX,y:e.clientY-viewY}
   surface.classList.add('panning')
   return
 }
 if(e.button!==0)return
 e.preventDefault()
 surface.setPointerCapture(e.pointerId)
 // If someone starts marking during the transition, hold the artwork
 // under their finger until the mark is committed.
 sheetMotion?.pause()
 stroke={id:e.pointerId,x:e.clientX,y:e.clientY}
 selection(e)
}
surface.onpointermove=e=>{
 if(viewPan?.id===e.pointerId){
   positionInspection(viewZoom,e.clientX-viewPan.x,e.clientY-viewPan.y)
   return
 }
 if(pinch||viewPan||spaceDown&&!stroke)return
 if(stroke?.id===e.pointerId)selection(e)
}
surface.onpointerup=e=>{
 if(stroke?.id!==e.pointerId)return
 const patch=selection(e)
 stopStroke()
 if(!patch)return
 marks.push(patch)
 undone.length=0
 refreshMarks([patch])
}
surface.onpointercancel=surface.onlostpointercapture=e=>{
 if(viewPan?.id===e.pointerId){
   viewPan=null
   surface.classList.remove('panning')
 }
 if(stroke?.id===e.pointerId)stopStroke()
}

// Phones use the same controls as desktop, one section at a time.
const compactEditor=matchMedia('(max-width:759px), (pointer:coarse) and (max-width:960px) and (max-height:500px)')
const editorBar=$('editorBar'),sheetHandle=$('sheetHandle')
let lastSection='artworks',sheetDrag=null
function arrangeTools(){
 const desktop=!compactEditor.matches
 document.body.classList.toggle('sides',desktop)
 // Share the same controls and selected values with the mobile Edit sheet.
 const host=desktop?$('film'):$('toolDock')
 if($('paperType').parentElement===host)return
 const anchor=desktop?$('thumbs'):$('adjustments')
 host.insertBefore($('paperType'),anchor)
 host.insertBefore($('ratioField'),anchor)
 if(desktop)$('sidebarActions').append(settings)
 else $('reset').before(settings)
}
function setSection(section){
 if(section)lastSection=section
 editorBar.dataset.section=section
 $('artworksTab').setAttribute('aria-expanded',String(section==='artworks'))
 $('editTab').setAttribute('aria-expanded',String(section==='edit'))
 sheetHandle.setAttribute('aria-expanded',String(!!section))
 sheetHandle.setAttribute('aria-label',section?'Collapse sheet':'Expand sheet')
 if(section!=='edit'&&picking)pickingMode(false)
 if(section==='artworks')requestAnimationFrame(()=>{
   const selected=$('thumbs').querySelector('[aria-pressed=true]')
   selected?.scrollIntoView({block:'nearest',inline:'nearest'})
 })
}
for(const section of ['artworks','edit']){
 $(section+'Tab').onclick=()=>setSection(editorBar.dataset.section===section?'':section)
}
sheetHandle.onclick=e=>{
 if(!e.detail||!sheetHandle.suppressClick)setSection(editorBar.dataset.section?'':lastSection)
}
function endSheetDrag(cancel=false){
 if(!sheetDrag)return
 const {start,offset}=sheetDrag
 sheetDrag=null
 editorBar.classList.remove('draggingSheet')
 editorBar.style.removeProperty('--drag-height')
 if(!cancel&&sheetHandle.suppressClick)setSection(Math.abs(offset)>8?(offset>0?start||lastSection:''):start)
}
sheetHandle.onpointerdown=e=>{
 if(!e.isPrimary||e.button!==0)return
 sheetHandle.suppressClick=false
 sheetHandle.setPointerCapture(e.pointerId)
 const start=editorBar.dataset.section
 sheetDrag={id:e.pointerId,y:e.clientY,start,offset:0,height:start?$(start==='edit'?'toolDock':'film').clientHeight:0}
}
sheetHandle.onpointermove=e=>{
 if(e.pointerId!==sheetDrag?.id)return
 const offset=sheetDrag.y-e.clientY
 if(Math.abs(offset)<4&&!sheetHandle.suppressClick)return
 sheetHandle.suppressClick=true
 sheetDrag.offset=offset
 if(!sheetDrag.start&&offset>0&&!editorBar.dataset.section)setSection(lastSection)
 editorBar.classList.add('draggingSheet')
 editorBar.style.setProperty('--drag-height',Math.max(0,sheetDrag.height+offset)+'px')
}
sheetHandle.onpointerup=()=>endSheetDrag()
sheetHandle.onlostpointercapture=sheetHandle.onpointercancel=()=>endSheetDrag(true)
compactEditor.addEventListener('change',()=>{
 endSheetDrag(true)
 setSection('')
 arrangeTools()
 fit()
})
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&editorBar.dataset.section&&!document.querySelector('dialog[open]')&&!marking&&!drag&&!picking)setSection('')
})
arrangeTools()
function fit(){
 const empty=sheet.hidden&&!$('emptyCanvas').hidden
 if(drag||!empty&&(!applied||sheet.hidden))return
 const [w,h]=empty?[3,4]:applied.slice(2)
 arrangeTools()
 // Leave room for the floating tools at Fit. Zoom can cover the entire window.
 const sideTools=marking&&document.body.classList.contains('sides')
 const insetX=marking?32:54
 const insetY=marking?(sideTools?168:200):54
 const width=viewport.clientWidth-insetX,height=viewport.clientHeight-insetY
 const scale=Math.max(.001,Math.min(width/w,height/h))
 if(empty){
   $('emptyCanvas').style.width=w*scale+'px'
   $('emptyCanvas').style.height=h*scale+'px'
 }else if(marking){
   fitWidth=applied[2]*scale
   fitHeight=applied[3]*scale
   positionInspection(viewZoom,viewX,viewY)
 }else{
   sheet.style.width=applied[2]*scale+'px'
   sheet.style.height=applied[3]*scale+'px'
 }
 viewport.scrollTo(0,0)
}
const fitObserver=new ResizeObserver(()=>requestAnimationFrame(fit))
fitObserver.observe(viewport)
fitObserver.observe(document.body)

// A temporary camera for retouching. Resize the displayed sheet so both
// Whiteout keeps using its DOM bounds to map touches back to source pixels.
let fitWidth=0,fitHeight=0,viewZoom=1,viewX=0,viewY=0,viewPan=null,spaceDown=false
function positionInspection(zoom,x,y){
 const clamp=(v,limit)=>Math.max(-limit,Math.min(limit,v))
 viewZoom=zoom
 viewX=clamp(x,fitWidth*(zoom-1)/2)
 viewY=clamp(y,fitHeight*(zoom-1)/2)
 sheet.style.width=fitWidth*zoom+'px'
 sheet.style.height=fitHeight*zoom+'px'
 sheet.style.translate=viewX+'px '+viewY+'px'
 $('fitView').disabled=zoom===1
}
function resetInspection(){
 viewZoom=1
 viewX=viewY=0
 viewPan=null
 spaceDown=false
 surface.classList.remove('panning','panReady')
 sheet.style.translate=''
 $('fitView').disabled=true
}
$('fitView').onclick=()=>{
 stopStroke()
 resetInspection()
 fit()
}
document.addEventListener('keydown',e=>{
 if(e.code!=='Space'||stroke||document.querySelector('dialog[open]')||
    e.target.closest('input,select,button,textarea,a'))return
 if(!marking){
   if(!original||sheet.hidden||mode!=='alone'||picking||drag||pinch||$('compare').disabled)return
   e.preventDefault()
   if(!e.repeat){
     paint('left',original)
     sheet.classList.add('peek')
   }
   return
 }
 e.preventDefault()
 spaceDown=true
 surface.classList.add('panReady')
})
function releaseSpace(){
 sheet.classList.remove('peek')
 spaceDown=false
 surface.classList.remove('panReady')
}
document.addEventListener('keyup',e=>{if(e.code==='Space')releaseSpace()})
window.addEventListener('blur',releaseSpace)

// Anchor the source point under the fingers or cursor. Only the artwork
// moves. The frame dimensions and its on-screen position stay fixed.
function scaleAnchor(x,y){
 const rect=sheet.getBoundingClientRect()
 if(marking)return {zoom:viewZoom,x,y,dx:x-rect.left-rect.width/2,dy:y-rect.top-rect.height/2,viewX,viewY}
 const [left,top,w,h]=applied
 const sx=w/rect.width,sy=h/rect.height
 return {rect,sx,sy,scale:artScale,
   u:(left+(x-rect.left)*sx)/artScale,v:(top+(y-rect.top)*sy)/artScale}
}
function applyZoom(anchor,factor,x,y){
 if(marking){
   const zoom=Math.max(1,Math.min(12,anchor.zoom*factor))
   const shift=1-zoom/anchor.zoom
   positionInspection(zoom,anchor.viewX+x-anchor.x+anchor.dx*shift,
     anchor.viewY+y-anchor.y+anchor.dy*shift)
   return
 }
 const {rect,sx,sy,u,v,scale}=anchor
 const next=Math.max(.1,Math.min(8,scale*factor))
 const [,,w,h]=applied
 artScale=next
 const left=Math.round(u*next-(x-rect.left)*sx)
 const top=Math.round(v*next-(y-rect.top)*sy)
 applied=reposition([left,top,w,h],0,0)
 updateFrame()
}
// Safari on macOS reports trackpad pinch through gesture events.
let trackpad=null
sheet.addEventListener('gesturestart',e=>{
 if(navigator.maxTouchPoints||(!frames&&!marking)||drag||picking||stroke)return
 e.preventDefault()
 trackpad=scaleAnchor(e.clientX,e.clientY)
})
sheet.addEventListener('gesturechange',e=>{
 if(!trackpad)return
 e.preventDefault()
 applyZoom(trackpad,e.scale,e.clientX,e.clientY)
})
sheet.addEventListener('gestureend',()=>{trackpad=null})
sheet.addEventListener('wheel',e=>{
 if((!frames&&!marking)||drag||pinch||stroke||viewPan||picking||!e.deltaY)return
 if(trackpad){e.preventDefault();return}
 e.preventDefault()
 const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?viewport.clientHeight:1)
 const factor=Math.exp(-delta*(e.ctrlKey ? .01 : .0015))
 applyZoom(scaleAnchor(e.clientX,e.clientY),factor,e.clientX,e.clientY)
},{passive:false})
function pair(touches){
 const [a,b]=touches
 return {x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2,
   distance:Math.max(1,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY))}
}
function setSplit(value){
 $('split').value=value
 sheet.style.setProperty('--x',$('split').value+'%')
}
// The thumb alone sits above the resize targets. Keeping the track below
// them leaves the rest of each edge draggable, even at 0% and 100%.
let thumbDrag=null
const thumb=$('splitHandle')
thumb.onpointerdown=e=>{
 if(e.button!==0||pinch||thumbDrag)return
 e.preventDefault()
 thumb.setPointerCapture(e.pointerId)
 thumbDrag={id:e.pointerId,x:e.clientX,value:Number($('split').value)}
}
thumb.onpointermove=e=>{
 if(thumbDrag?.id!==e.pointerId||pinch)return
 setSplit(thumbDrag.value+100*(e.clientX-thumbDrag.x)/sheet.getBoundingClientRect().width)
}
thumb.onlostpointercapture=e=>{if(thumbDrag?.id===e.pointerId)thumbDrag=null}
function navigate(e){
 if(sheet.hidden||(!frames&&!marking)||picking)return
 const touches=e.touches
 if(e.type==='touchstart'&&touches.length===1){
   ignoreTap=false
   splitStart=$('split').value
 }
 if(touches.length<2){
   if(pinch){
     if(e.cancelable)e.preventDefault()
     if(!touches.length)pinch=null
   }
   return
 }
 if(e.cancelable)e.preventDefault()
 const point=pair(touches)
 if(!pinch||e.type==='touchstart'||e.type==='touchend'){
   ignoreTap=true
   settleSheet()
   thumbDrag=null
   stopStroke()
   // Continue a one-finger artwork move without jumping back. A grip
   // touched while starting a pinch must not resize the frame.
   finishDrag(!drag?.moved)
   if(splitStart!==null)setSplit(splitStart)
   const rect=sheet.getBoundingClientRect()
   if(point.x<rect.left||point.x>rect.right||point.y<rect.top||point.y>rect.bottom)return
   pinch={...scaleAnchor(point.x,point.y),distance:point.distance}
   return
 }
 applyZoom(pinch,point.distance/pinch.distance,point.x,point.y)
}
for(const type of ['touchstart','touchmove','touchend','touchcancel']){
 viewport.addEventListener(type,navigate,{capture:true,passive:false})
}
viewport.addEventListener('click',e=>{
 if(ignoreTap&&e.detail){e.stopPropagation();e.preventDefault();ignoreTap=false}
},true)
viewport.addEventListener('pointerdown',e=>{if(e.pointerType!=='touch')ignoreTap=false},true)
function paint(id,im){
 const canvas=$(id)
 canvas.width=im.width;canvas.height=im.height
 canvas.getContext('2d').drawImage(im,0,0)
}
function show(next){
 sheet.classList.remove('peek')
 mode=next
 updateMoveTool()
 $('compare').checked=mode!=='alone'
 $('ref').setAttribute('aria-pressed',mode==='ref')
 for(const id of ['comparison','split','divider'])$(id).hidden=mode==='alone'
 if(picking)pickingMode(false)
 if(mode!=='alone' && original)paint('left',mode==='scan'?original:mac)
}
$('compare').onchange=()=>show($('compare').checked?'scan':'alone')
$('ref').onclick=()=>show(mode==='ref'?'scan':'ref')
$('split').oninput=()=>setSplit(pinch||ignoreTap?splitStart:$('split').value)
// Keep the sheet in place through decoding and cleanup. The import preview
// uses the strip thumbnail, so it never requests a second full-size decode.
const emptyCanvas=$('emptyCanvas'),importLayer=$('importLayer')
const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)')
// Move one copy between status labels so a new message never restarts the hop.
const loadingPal=document.querySelector('#importChoices .paperPal').cloneNode(true)
loadingPal.setAttribute('class','loadingPal')
loadingPal.removeAttribute('style')
const loadingText=document.createTextNode('')
function showLoading(label,message){
 if(loadingPal.parentNode!==label){
   loadingPal.style.removeProperty('--ink-left')
   label.replaceChildren(loadingPal,loadingText)
 }
 loadingText.data=message
}
function washPal(progress){
 loadingPal.style.setProperty('--ink-left',1-progress)
}
let reveal=null
function clearImport(){
 reveal?.cancel()
 reveal=null
 emptyCanvas.hidden=importLayer.hidden=true
 $('importPreview').replaceChildren()
 $('importStatus').textContent=''
}
function showImportPreview(item){
 if(importLayer.hidden||reveal||!item?.img?.src)return
 const preview=item.img.cloneNode()
 preview.hidden=false
 $('importPreview').replaceChildren(preview)
}
function beginImport(item){
 $('framing').hidden=false
 displayRatio()
 emptyCanvas.hidden=importLayer.hidden=false
 showImportPreview(item)
 fit()
}
function revealScan(){
 if(importLayer.hidden)return
 if(reduceMotion.matches){clearImport();return}
 // The finished artwork is already interactive under this fading layer.
 reveal=emptyCanvas.animate([{opacity:1},{opacity:0}],{duration:320,easing:'ease-out',fill:'forwards'})
 reveal.onfinish=e=>{if(e.target===reveal)clearImport()}
}
let noticeTimer
function notice(message){
 clearTimeout(noticeTimer)
 const label=$('welcome').hidden?$('busy'):$('dropNotice')
 label.classList.remove('working')
 label.hidden=false
 label.textContent=message
 noticeTimer=setTimeout(()=>{label.hidden=true},3500)
}
function status(message,loading=false){
 clearTimeout(noticeTimer)
 const importing=!importLayer.hidden&&!reveal
 if(importing&&message){
   if(loading){
     showLoading($('importStatus'),message)
   }else clearImport()
 }
 $('busy').hidden=!message||!importLayer.hidden
 $('busy').classList.toggle('working',loading)
 if(loading&&!importing)showLoading($('busy'),message)
 else $('busy').textContent=message
 $('save').disabled=!!message
 $('compare').disabled=$('ref').disabled=$('moveTool').disabled=$('whiteout').disabled=!!message
 $('framing').inert=!!message
}
function done({data:d}){
 if(d.revision!==revision){
   d.cleaned?.close();d.mac?.close();d.original?.close()
   return
 }
 if(d.washProgress!=null){washPal(d.washProgress);return}
 if(d.error){scanFailed(d.error);return}
 if(current)setProblem(current,'')
 clearScreen()
 if(d.original){
   original=d.original
   frames=d.frames
   applied=frames?.art||fullRect()
   if(!restoreComposition()&&frames)applyRatio()
 }
 const locked=$('locked').checked
 const rgb=sample||(locked?example.paper:d.auto)
 const method=sample?'Your sample':locked?'Mac estimate':d.source==='uncertain'?'Little bare paper detected. Sample a blank patch if possible':d.source==='profile'?'Little bare paper detected. Using the profile reference':'Detected paper'
 paperText=method+' · RGB '+rgb.join(' ')
 $('paperInfo').textContent=paperText
 $('swatch').style.background='rgb('+rgb.join(',')+')'
 $('sampling').hidden=false
 $('clear').hidden=!sample
 if(d.mac){mac?.close();mac=d.mac}
 cleaned?.close()
 cleaned=d.cleaned
 paint('right',cleaned)
 refreshMarks()
 $('sheet').hidden=false
 fit();show(mode)
 updateFrame()
 download=d.png
 if(current)current.result={png:d.png,auto:d.auto,source:d.source,ms:d.ms,stats:d.stats}
 $('report').hidden=!d.stats
 if(d.stats){
   const {mae,n,over5}=d.stats
   $('time').textContent=(d.ms/1000).toFixed(2)+' s'
   $('metrics').innerHTML=`Mean RGB error <b>${mae.toFixed(3)} / 255</b><br>Within 5 levels <b>${(100-100*over5/n).toFixed(2)}%</b><br>Paper RGB · ${($('locked').checked?example.paper:d.auto).join(' ')}`
 }
 for(const input of document.querySelectorAll('form input,form select,#preset,#locked,#reset'))input.disabled=false
 $('sample').disabled=marking
 washPal(1)
 status('')
 revealScan()
 if(d.restored&&current?.previewed){
   clearTimeout(thumbTimer)
   thumbTimer=null
 }else refreshThumb()
 scheduleBackground()
}
function render(file){
 status('Cleaning scan…',true)
 worker.postMessage({revision,reportWash:true,file,reference,settings:values(),override:sample||($('locked').checked?example.paper:null)})
}
function change(){
 if(!original)return
 // A pending slider edit must invalidate the previous PNG before debounce.
 if(current)current.result=null
 values()
 revision++
 clearTimeout(timer)
 status('Updating…',true)
 timer=setTimeout(()=>render(),170)
}
$('controls').oninput=change
$('locked').onchange=()=>{sample=null;change()}
$('reset').onclick=()=>{defaults();change()}
async function get(path,signal){
 const res=await fetch(path,{signal})
 if(!res.ok)throw Error('Unable to open the test scan.')
 return res.blob()
}
async function load(id,file,item=null,cached=null){
 if(!item&&id){
   const source=samples.find(c=>c.id===id)
   return startBatch([{id,label:source?.label||labels[id]||id,thumb:source?.thumb}],'#'+id)
 }
 $('scanIssue').hidden=true
 clearScreen()
 clearImport()
 if(!item)clearBatch()
 if(batchDialog.open)closeBatch()
 const token=++generation
 revision++
 clearTimeout(timer)
 worker?.terminate()
 original?.close();mac?.close()
 cleaned?.close()
 original=mac=reference=cleaned=frames=applied=download=null
 drag=null
 sheet.classList.remove('moving','cropping','snapX','snapY')
 marks.length=undone.length=0
 editMarks(false)
 sheet.style.translate=''
 if(!item&&!file){
   example=worker=null
   panel.hidden=sheet.hidden=$('busy').hidden=true
   settings.setAttribute('aria-expanded','false')
   setSection('')
   lastSection='artworks'
   history.replaceState(null,'',location.pathname)
   showEmptyEditor()
   return
 }
 // Keep the startup preference reachable even when it bypasses the empty sheet.
 if($('autoBatch')?.checked)panel.append($('startupChoice'))
 settings.disabled=false
 updateFrame()
 example=cases.find(c=>c.id===id)||samples.find(c=>c.id===id)
 $("paperInfo").textContent=""
 $('sampling').hidden=true
 history.replaceState(null,'',location.pathname+(item?batchHash:id?'#'+id:''))
 if($('examples'))$('examples').value=example?.asset?'':id||''
 $('sheet').hidden=$('report').hidden=true
 $('ref').hidden=!example?.paper
 ratio.value=item?.pendingRatio||ratio.querySelector('option[selected]').value
 freeBox=freeFrame=null
 frameTarget='paint'
 for(const input of document.querySelectorAll('form input,form select,#preset,#locked,#reset'))input.disabled=true
 artScale=1
 trackpad=pinch=null;splitStart=null;ignoreTap=false
 defaults()
 const state=item?.state
 if(!state&&item?.paperPreset){$('preset').value=item.paperPreset;values()}
 if(state){
   sample=state.sample
   $('locked').checked=state.locked
   $('preset').value=state.settings.paperPreset
   for(const [id] of controls)$(id).value=Math.round(state.settings[id]*100)
   values()
 }
 setSplit(state?.split??44)
 show(state?.mode||'alone')
 if(cached){
   worker=cached.worker
   done({data:{...item.result,revision,restored:true,original:cached.original,cleaned:cached.cleaned,frames:state.detected}})
   return
 }
 if(!item?.result)beginImport(item)
 status('Opening scan…',true)
 if(takeBackground(item)){status('Cleaning scan…',true);return}
 if(item?.result)showScreen(item)
 else stopBackground()
 try{
   if(item?.analysis){
     status(item.analysis.message||'Reading paper…',true)
     await item.analysis.ready
     if(token!==generation)return
     file=item.file
   }
   if(example&&(!file||example.paper)){
     const pair=await Promise.all([get(example.asset||'/scan/'+id),example.paper?get('/mac/'+id):null])
     if(token!==generation)return
     ;[file,reference]=pair
   }
   if(item&&!item.file)item.file=file
   worker=new Worker('worker.js')
   worker.onmessage=done
   worker.onerror=function(){if(this===worker)scanFailed()}
   if(item?.result){
     worker.postMessage({revision,file,reference,settings:state.settings,cached:item.result})
   }else render(file)
 }catch(e){if(token===generation)scanFailed(e.message)}
}
let samples=[]

// Encode before the Share tap so navigator.share runs with a fresh user gesture.
const mobileSave=matchMedia('(pointer:coarse)').matches||navigator.maxTouchPoints>0
if(mobileSave){
 $('save').querySelector('path').setAttribute('d','M12 15V2m-5 5 5-5 5 5M7 10H4v11h16V10h-3')
}
function compressFile(png,signal,colors,onProgress){
 signal.throwIfAborted()
 return new Promise((resolve,reject)=>{
   const processor=new Worker('worker.js')
   function release(){
     processor.terminate()
     signal.removeEventListener('abort',cancel)
   }
   function cancel(){release();reject(signal.reason)}
   signal.addEventListener('abort',cancel,{once:true})
   processor.onmessage=({data})=>{
     if(data.fraction!==undefined){onProgress?.(data.fraction);return}
     release()
     resolve(data.png?.size<png.size?data.png:png)
   }
   processor.onerror=()=>{release();resolve(png)}
   processor.postMessage({compress:png,colors})
 })
}
// A large mat can exceed the canvas budget even when the scan itself fits.
function outputSize(box,unit,budget){
 const [x,y,w,h]=box
 if(!unit||w*h<=budget&&Math.max(w,h)<=16384)return box
 const [a,b]=unit
 const n=maxUnits(a,b,budget)
 return [x,y,Math.max(1,Math.floor(n*a)),Math.max(1,Math.floor(n*b))]
}
function exportBox({applied:box,ratio:value}={applied,ratio:ratio.value},source=original){
 const longest=Math.max(box[2],box[3])
 const unit=value==='free'?[box[2]/longest,box[3]/longest]:units(value,source)
 return outputSize(box,unit,pixelBudget(source))
}
function drawComposition(canvas,image,box,scale,mask){
 const [ox,oy,sw,sh]=box.map(n=>n/scale)
 const [l,t,u,v]=mask||[0,0,image.width,image.height]
 const ctx=canvas.getContext('2d')
 if(!ctx)throw Error('Canvas unavailable')
 ctx.fillStyle='#fff'
 ctx.fillRect(0,0,canvas.width,canvas.height)
 ctx.scale(canvas.width/sw,canvas.height/sh)
 ctx.beginPath()
 ctx.rect(l-ox,t-oy,u,v)
 ctx.clip()
 ctx.imageSmoothingQuality='high'
 ctx.drawImage(image,-ox,-oy)
}
async function encodeComposition(image,box,scale,mask,size,quality,onRender){
 const output=document.createElement('canvas')
 output.width=size[2];output.height=size[3]
 try{
   drawComposition(output,image,box,scale,mask)
   onRender?.(output)
   const type=quality?'image/jpeg':'image/png'
   const blob=await new Promise(resolve=>output.toBlob(resolve,type,quality))
   if(!blob||blob.type!==type)throw Error('Could not encode this format. Try another export option.')
   return blob
 }finally{output.width=output.height=1}
}
async function exportComposition(quality,onRender){
 if(!quality&&artScale===1&&!freeBox&&!marks.length&&equalBox(applied,fullRect())){
   onRender?.($('right'))
   return download
 }
 return encodeComposition($('right'),applied,artScale,freeBox,exportBox(),quality,onRender)
}
document.ondragover=e=>{e.preventDefault();if(e.dataTransfer.types.includes('Files'))document.body.classList.add('drag')}
document.ondragleave=e=>{if(!e.relatedTarget)document.body.classList.remove('drag')}
document.ondrop=e=>{
 e.preventDefault();document.body.classList.remove('drag')
 if(e.dataTransfer.files.length&&!document.querySelector('dialog[open]'))openFiles([...e.dataTransfer.files])
}
function showEmptyEditor(){
 ignoreTap=false
 defaults()
 $('ref').hidden=$('busy').hidden=true
 document.querySelector('.testOptions')?.append($('startupChoice'))
 emptyCanvas.hidden=true
 $('dropNotice').hidden=true
 $('welcome').hidden=false
 $('framing').hidden=false
 $('framing').inert=true
 ratio.value=ratio.querySelector('option[selected]').value
 displayRatio()
 $('compare').checked=false
 settings.disabled=$('save').disabled=$('compare').disabled=$('moveTool').disabled=$('whiteout').disabled=true
 drawStrip()
}
