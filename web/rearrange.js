/* Copyright 2026 Marcel Wichmann · SPDX-License-Identifier: GPL-3.0-only */
// History stores gestures in source coordinates, never a bitmap per cut.
// Each piece owns a silhouette and fragments of the original cleaned scan.
// The silhouette supplies opaque white wherever no source fragment remains.
const arrange = (() => {
 // Intersections with earlier cuts can produce almost coincident edges.
 // Retry a failed operation on a subpixel grid. Raster pixels never change.
 function robust(operation){
   return (...shapes)=>{
     try{return operation(...shapes)}
     catch{
       for(const precision of [4096,256,16]){
         const snap=value=>Math.round(value*precision)/precision
         const round=points=>typeof points[0]==='number'?points.map(snap):points.map(round)
         try{return operation(...shapes.map(round))}
         catch(error){if(precision===16)throw error}
       }
     }
   }
 }
 const intersection=robust(polygonClipping.intersection)
 const difference=robust(polygonClipping.difference)
 const union=robust(polygonClipping.union)
 const identity=()=>new DOMMatrix()
 const xy=(m,[x,y])=>[m.a*x+m.c*y+m.e,m.b*x+m.d*y+m.f]
 const map=(shape,m)=>shape.map(poly=>poly.map(ring=>ring.map(p=>xy(m,p))))
 const rect=([x,y,w,h])=>[[[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]]]]
 function path(shape){
   const p=new Path2D()
   for(const poly of shape)for(const ring of poly){
     p.moveTo(...ring[0])
     for(let i=1;i<ring.length;i++)p.lineTo(...ring[i])
     p.closePath()
   }
   return p
 }
 function bounds(shape){
   let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity
   for(const poly of shape)for(const [x,y] of poly[0]){
     l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)
   }
   return [l,t,r,b]
 }
 const empty=()=>({pieces:[],holes:[]})
 // Walk front to back. Subtract each visible area from the loop before
 // visiting the next piece, so covered artwork survives cuts and erasing.
 function apply(scene,op){
   const pieces=scene.pieces.slice(),holes=scene.holes.slice()
   if(op.move){
     const i=pieces.findIndex(p=>p.id===op.move)
     if(i<0)throw Error('Missing cutout')
     const [item]=pieces.splice(i,1)
     pieces.push({...item,m:new DOMMatrix(op.matrix)})
     return {pieces,holes}
   }
   const cutting=!!op.loop
   const outline=cutting?union([op.loop]):rect(op)
   if(!outline.length)throw Error('Empty loop')
   let remaining=outline
   const fragments=[]
   for(let i=pieces.length-1;i>=0&&remaining.length;i--){
     const piece=pieces[i],m=piece.m
     const footprint=map(piece.shape,m)
     const visible=intersection(remaining,footprint)
     if(!visible.length)continue
     const local=map(visible,m.inverse())
     if(cutting){
       for(const f of piece.fragments){
         const shape=intersection(visible,map(f.shape,m))
         if(shape.length)fragments.push({shape,m:m.multiply(f.m)})
       }
       const shape=difference(piece.shape,map(remaining,m.inverse()))
       if(shape.length)pieces[i]={...piece,shape}
       else pieces.splice(i,1)
     }else{
       // Erase geometry, so a later cut through Whiteout cannot sample
       // the covered ink along its antialiased boundary.
       const kept=piece.fragments.map(f=>({...f,shape:difference(f.shape,local)}))
       pieces[i]={...piece,fragments:kept.filter(f=>f.shape.length)}
     }
     remaining=difference(remaining,footprint)
   }
   if(remaining.length){
     if(cutting){
       // Only lift source pixels still on the page. Painting white over
       // missing areas after clipping leaves a hairline of the old drawing.
       const paper=intersection(remaining,rect(op.mask))
       const shape=paper.length&&holes.length?difference(paper,...holes):paper
       if(shape.length)fragments.push({shape,m:identity()})
     }
     holes.push(remaining)
   }
   if(cutting)pieces.push({id:op.id,shape:outline,fragments,m:identity()})
   return {pieces,holes}
 }
 // The last immutable command identifies its history prefix. Undo and
 // redo can reuse it, and discarded branches are garbage collected.
 const cache=new WeakMap()
 function scene(ops){
   const last=ops.at(-1)
   if(!last)return empty()
   if(cache.has(last))return cache.get(last)
   let result=empty()
   for(const op of ops)result=apply(result,op)
   cache.set(last,result)
   return result
 }
 const has=ops=>ops.some(op=>op.loop)
 function commit(op){
   try{
     const next=apply(scene(marks),op)
     cache.set(op,next)
   }catch{
     feedback('Couldn’t cut that shape. Try drawing the loop again.')
     return false
   }
   marks.push(op)
   undone.length=0
   refreshMarks()
   return true
 }
 function transform(ctx,m){ctx.transform(m.a,m.b,m.c,m.d,m.e,m.f)}
 function drawPieces(ctx,pieces,image,w,h){
   for(const piece of pieces){
     ctx.save()
     transform(ctx,piece.m)
     ctx.clip(path(piece.shape),'evenodd')
     ctx.fillStyle='#fff'
     ctx.fill(path(piece.shape),'evenodd')
     for(const f of piece.fragments){
       ctx.save()
       ctx.clip(path(f.shape),'evenodd')
       transform(ctx,f.m)
       ctx.drawImage(image,0,0,w,h)
       ctx.restore()
     }
     ctx.restore()
   }
 }
 function render(ctx,s,image,mask,w=image.width,h=image.height){
   ctx.save()
   ctx.fillStyle='#fff'
   ctx.clip(path(rect(mask||[0,0,w,h])))
   ctx.drawImage(image,0,0,w,h)
   for(const hole of s.holes)ctx.fill(path(hole),'evenodd')
   ctx.restore()
   drawPieces(ctx,s.pieces,image,w,h)
 }
 function sourcePoint(x,y){
   const {pieces,holes}=scene(marks)
   const hit=shape=>pen.isPointInPath(path(shape),x,y,'evenodd')
   for(const piece of pieces.slice().reverse()){
     if(!hit(map(piece.shape,piece.m)))continue
     for(const f of piece.fragments.slice().reverse()){
       if(hit(map(f.shape,piece.m)))return xy(piece.m.multiply(f.m).inverse(),[x,y])
     }
     return null
   }
   return holes.some(hit)?null:[x,y]
 }
 const page=$('arrangedPage'),overlay=$('arrangeOverlay')
 const pen=document.createElement('canvas').getContext('2d')
 const hint=$('arrangeHint'),outline=$('lassoOutline'),line=$('lassoPath')
 let active=false,selected=null,gesture=null,frame=0
 let priorRedo=[],lastNudge=null
 const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
 const point=(e,rect=sheet.getBoundingClientRect())=>{
   const [x,y,w,h]=sourceBox()
   return [x+(e.clientX-rect.left)*w/rect.width,y+(e.clientY-rect.top)*h/rect.height]
 }
 const units=()=>sourceBox()[2]/sheet.getBoundingClientRect().width
 function handles(piece,k){
   const [l,t,r,b]=bounds(piece.shape),m=piece.m
   const corners=[[l,t],[r,t],[r,b],[l,b]].map(p=>xy(m,p))
   const center=xy(m,[(l+r)/2,(t+b)/2]),top=xy(m,[(l+r)/2,t])
   const rot=xy(m,[(l+r)/2,t-32*k/Math.hypot(m.a,m.b)])
   return {corners,center,top,rot}
 }
 function hit(p,touch){
   // Committed pieces remain in the render history, but only the current
   // selection accepts transforms. A new loop can cut through any old one.
   const piece=selected&&scene(marks).pieces.find(a=>a.id===selected)
   if(piece){
     const k=units(),h=handles(piece,k),radius=k*(touch?18:10)
     if(distance(p,h.rot)<radius)return {piece,pivot:h.center,kind:'rotate'}
     const corner=h.corners.findIndex(q=>distance(p,q)<radius)
     if(corner>=0)return {piece,pivot:h.corners[(corner+2)%4],kind:'scale',corner}
     if(pen.isPointInPath(path(piece.shape),...xy(piece.m.inverse(),p),'evenodd'))return {piece,kind:'drag'}
   }
   return {kind:'loop'}
 }
 function context(canvas,w,h){
   const ratio=Math.min(devicePixelRatio,2,4096/Math.max(w,h))
   const width=Math.max(1,Math.round(w*ratio)),height=Math.max(1,Math.round(h*ratio))
   if(canvas.width!==width)canvas.width=width
   if(canvas.height!==height)canvas.height=height
   const ctx=canvas.getContext('2d')
   ctx.resetTransform()
   ctx.setLineDash([])
   ctx.clearRect(0,0,width,height)
   ctx.scale(canvas.width/w,canvas.height/h)
   return ctx
 }
 function paint(){
   frame=0
   if(!original||!applied||!cleaned||sheet.hidden||(!active&&!has(marks))){
     line.removeAttribute('d')
     page.hidden=overlay.hidden=true
     return
   }
   const [x,y,w,h]=sourceBox(),sw=sheet.offsetWidth,sh=sheet.offsetHeight
   if(!sw||!sh)return
   const k=w/sw
   let s=scene(marks)
   if(gesture?.piece&&gesture.matrix)s=apply(s,{move:gesture.piece.id,matrix:gesture.matrix})
   const image=$('quickLook').hidden?cleaned:$('quickLook')
   // Restrict both preview buffers to the viewport even at maximum zoom.
   const vw=viewport.clientWidth,vh=viewport.clientHeight
   const dx=active||marking?(vw-sw)/2+viewX:0
   const dy=active||marking?(vh-sh)/2+viewY:0
   const left=Math.max(0,-dx-80),top=Math.max(0,-dy-80)
   const width=Math.min(sw,vw+160),height=Math.min(sh,vh+160)
   page.hidden=false
   Object.assign(page.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'})
   const c=context(page,width,height)
   c.fillStyle='#fff';c.fillRect(0,0,width,height)
   c.translate(-left,-top);c.scale(sw/w,sh/h);c.translate(-x,-y)
   render(c,s,image,freeBox,original.width,original.height)
   overlay.hidden=!active
   if(!active){
     if(overlay.width>1)overlay.width=overlay.height=1
     return
   }
   Object.assign(overlay.style,{left:(-dx-80)+'px',top:(-dy-80)+'px',width:(vw+160)+'px',height:(vh+160)+'px'})
   const ctx=context(overlay,vw+160,vh+160)
   ctx.translate(dx+80,dy+80);ctx.scale(sw/w,sh/h);ctx.translate(-x,-y)
   const outside=s.pieces.filter(piece=>{
     const [l,t,r,b]=bounds(map(piece.shape,piece.m))
     return l<x||t<y||r>x+w||b>y+h
   })
   drawPieces(ctx,outside,image,original.width,original.height)
   ctx.clearRect(x,y,w,h)
   ctx.globalCompositeOperation='destination-in'
   ctx.fillStyle='rgba(0,0,0,.30)'
   ctx.fillRect(x-(dx+80)*k-2,y-(dy+80)*h/sh-2,(vw+160)*k+4,(vh+160)*h/sh+4)
   ctx.globalCompositeOperation='source-over'
   const piece=s.pieces.find(a=>a.id===selected)
   const ink='#176bea'
   function dot(q,r){
     ctx.beginPath();ctx.arc(...q,r*k,0,2*Math.PI)
     ctx.fillStyle='white';ctx.fill();ctx.strokeStyle=ink;ctx.lineWidth=1.6*k;ctx.stroke()
   }
   outline.setAttribute('viewBox',[x,y,w,h].join(' '))
   const ringPath=ring=>'M'+ring.join(' ')
   if(gesture?.loop){
     line.setAttribute('d',ringPath(gesture.loop))
   }else if(piece){
     line.setAttribute('d',map(piece.shape,piece.m).flat().map(ring=>ringPath(ring)+'Z').join(''))
     const {corners,rot,top}=handles(piece,k)
     ctx.strokeStyle=ink;ctx.lineWidth=1.3*k
     ctx.beginPath();for(const q of corners)ctx.lineTo(...q)
     ctx.closePath();ctx.moveTo(...top);ctx.lineTo(...rot);ctx.stroke()
     corners.forEach(q=>dot(q,5))
     dot(rot,9)
     ctx.beginPath();ctx.arc(...rot,4.5*k,-1,Math.PI*1.35);ctx.stroke()
   }else line.removeAttribute('d')
   const label=gesture?.angle!=null?gesture.angle+'°':piece?(matchMedia('(pointer:coarse)').matches?
     'Drag to move · Tap outside to set':
     'Drag to move · Click outside to set'):
     'Draw a loop around the artwork you want to move.'
   if(hint.textContent!==label)hint.textContent=label
 }
 function update(){
   if(!active&&!has(marks)){
     line.removeAttribute('d')
     page.hidden=overlay.hidden=true
     if(page.width>1)page.width=page.height=1
   }
   else if(!frame)frame=requestAnimationFrame(paint)
 }
 function fitAll(){
   const [x,y,w,h]=sourceBox()
   let l=x,t=y,r=x+w,b=y+h
   for(const p of scene(marks).pieces){
     const box=bounds(map(p.shape,p.m))
     l=Math.min(l,box[0]);t=Math.min(t,box[1]);r=Math.max(r,box[2]);b=Math.max(b,box[3])
   }
   const z=Math.min(1,w/(r-l),h/(b-t))
   positionInspection(z,(x+w/2-(l+r)/2)*fitWidth*z/w,(y+h/2-(t+b)/2)*fitHeight*z/h)
 }
 function cancel(){
   gesture=null
   overlay.style.cursor=''
   update()
 }
 function deselect(){
   selected=null
   priorRedo=[]
   lastNudge=null
 }
 function key(e){
   if(e.key==='Shift'&&gesture?.rawAngle!=null){
     rotate(gesture,e.shiftKey)
     update()
     return true
   }
   if(e.key==='Escape'&&e.repeat)return true
   if(!selected||gesture?.loop)return false
   if(e.key==='Escape'){
     // The cut id is its one-based history position. Only transforms of
     // this selection have been appended since the lasso was closed.
     marks.splice(selected-1)
     undone.length=0
     undone.push(...priorRedo)
     deselect()
     cancel()
     refreshMarks()
     return true
   }
   if(gesture||e.ctrlKey||e.metaKey||e.altKey||!e.key.startsWith('Arrow'))return false
   const step=e.shiftKey?10:1
   const dx=e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0
   const dy=e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0
   const piece=scene(marks).pieces.find(p=>p.id===selected)
   const op={move:selected,matrix:matrix(identity().translate(dx,dy).multiply(piece.m))}
   // One undo step per key press, even when held down.
   if(e.repeat&&lastNudge===marks.at(-1))marks.pop()
   if(commit(op))lastNudge=op
   return true
 }
 function toggle(on){
   active=on;deselect();cancel()
   if(!on)overlay.width=overlay.height=1
   $('rearrange').hidden=marking
   surface.hidden=!marking||on
   $('whiteHint').hidden=$('markCount').hidden=on
   hint.hidden=!on
   $('fitView').hidden=on
   if(!on)line.removeAttribute('d')
   if(on)overlay.hidden=false
 }
 $('rearrange').onclick=()=>{
   show('alone')
   editMarks(true,true)
   fitAll()
   overlay.focus({preventScroll:true})
 }
 function matrix(m){return [m.a,m.b,m.c,m.d,m.e,m.f]}
 overlay.onpointerdown=e=>{
   if(!active||pinch||gesture||!e.isPrimary||e.button>1)return
   e.preventDefault()
   settleSheet()
   overlay.setPointerCapture(e.pointerId)
   overlay.focus({preventScroll:true})
   const start=point(e),touch=e.pointerType==='touch'
   const g=gesture={...hit(start,touch),start,id:e.pointerId,x:e.clientX,y:e.clientY}
   if(spaceDown||e.button===1){
     g.kind='pan';g.vx=viewX;g.vy=viewY;overlay.style.cursor='grabbing'
   }else if(g.kind==='loop'){
     g.loop=[start]
     overlay.style.cursor='crosshair'
   }else overlay.style.cursor='grabbing'
 }
 function rotate(g,shift){
   const [x,y]=g.pivot
   const m=g.piece.m
   const start=Math.atan2(m.b,m.a)*180/Math.PI
   const target=start+g.rawAngle
   const nearest=Math.round(target/90)*90
   const angle=shift&&Math.abs(target-nearest)<=6?nearest:target
   g.angle=(Math.round(angle)+720)%360
   g.matrix=matrix(identity().translate(x,y).rotate(angle-start).translate(-x,-y).multiply(m))
 }
 document.addEventListener('keyup',e=>{
   if(e.key==='Shift'&&gesture?.rawAngle!=null){
     rotate(gesture,false)
     update()
   }
 })
 function track(e){
   const g=gesture
   if(!g){
     if(pinch||!active||e.pointerType==='touch')return
     const h=hit(point(e),false)
     overlay.style.cursor=spaceDown?'grab':h.kind==='scale'?
       (h.corner%2?'nesw-resize':'nwse-resize'):h.kind==='rotate'?'alias':h.piece?'grab':'crosshair'
     return
   }
   if(e.pointerId!==g.id)return
   if(g.kind==='pan'){
     positionInspection(viewZoom,g.vx+e.clientX-g.x,g.vy+e.clientY-g.y)
     return
   }
   const rect=sheet.getBoundingClientRect(),k=sourceBox()[2]/rect.width
   const threshold=k*(e.pointerType==='touch'?5:2)
   if(g.loop){
     // A fast stroke may arrive as a single event containing many samples.
     const sample=event=>{
       const p=point(event,rect)
       if(!g.moved&&distance(p,g.start)<threshold)return
       g.moved=true
       if(distance(p,g.loop.at(-1))>=k*1.5)g.loop.push(p)
     }
     for(const event of e.getCoalescedEvents?.()||[])sample(event)
     sample(e)
   }else{
     const p=point(e,rect)
     if(!g.moved&&distance(p,g.start)<threshold)return
     g.moved=true
     if(g.kind==='rotate'){
       const [x,y]=g.pivot
       const angle=([a,b])=>Math.atan2(b-y,a-x)
       g.rawAngle=(angle(p)-angle(g.start))*180/Math.PI
       rotate(g,e.shiftKey)
     }else{
       const m=identity()
       if(g.kind==='scale'){
         const [x,y]=g.pivot
         const scale=distance(p,g.pivot)/Math.max(.001,distance(g.start,g.pivot))
         const current=Math.hypot(g.piece.m.a,g.piece.m.b)
         m.translateSelf(x,y).scaleSelf(Math.max(.02/current,Math.min(32/current,scale))).translateSelf(-x,-y)
       }else m.translateSelf(p[0]-g.start[0],p[1]-g.start[1])
       g.matrix=matrix(m.multiply(g.piece.m))
     }
   }
   update()
 }
 // Near the start, small reversals can form a self-crossing tail that
 // prevents polygon clipping from closing the entire ring. Snap only the
 // final approach, in screen pixels, with a smaller radius for small loops.
 function closeLoop(points,k){
   if(points.length<3)return null
   const [l,t,r,b]=bounds([[points]])
   const size=Math.min(r-l,b-t)
   if(size<4*k)return null
   const radius=Math.min(10*k,size*.2)
   // The release may already be past the start. Check the last short
   // stretch of the stroke, including passes between recorded samples.
   let travel=0
   const [x,y]=points[0]
   for(let i=points.length-1;i>=3&&travel<=radius*3;i--){
     const a=points[i],b=points[i-1]
     const dx=b[0]-a[0],dy=b[1]-a[1],len=distance(a,b)
     const t=len?Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(len*len))):0
     if(travel+t*len<=radius*3&&Math.hypot(a[0]+t*dx-x,a[1]+t*dy-y)<=radius){
       points.length=i
       while(points.length>3&&distance(points.at(-1),points[0])<=radius+1.5*k)points.pop()
       break
     }
     travel+=len
   }
   return points
 }
 function finish(e,includeRelease=true){
   const g=gesture
   if(!g||e.pointerId!==g.id)return
   if(includeRelease)track(e)
   cancel()
   if(g.kind==='pan')return
   if(g.loop){
     deselect()
     const loop=closeLoop(g.loop,units())
     if(!loop)return
     const id=marks.length+1
     const redo=undone.slice()
     if(commit({id,loop,mask:freeBox||fullRect()})){
       selected=id
       priorRedo=redo
     }
   }else if(g.matrix)commit({move:selected,matrix:g.matrix})
   update()
 }
 // Finalize once even when the release lands outside the canvas. A mouse
 // move with no buttons down means the release was missed. Don't append
 // the hover position to the lasso in that case.
 window.addEventListener('pointerup',e=>{if(gesture)finish(e)},true)
 window.addEventListener('pointermove',e=>{
   if(gesture?.id!==e.pointerId)return
   if(e.pointerType==='mouse'&&!e.buttons)finish(e,false)
   else track(e)
 },true)
 overlay.onpointermove=e=>{if(!gesture)track(e)}
 overlay.onlostpointercapture=e=>{
   if(gesture?.id!==e.pointerId)return
   if(e.pointerType!=='mouse')cancel()
   else if(!e.buttons)finish(e,false)
 }
 window.addEventListener('pointercancel',e=>{
   if(gesture?.id===e.pointerId)cancel()
 },true)
 overlay.oncontextmenu=e=>e.preventDefault()
 return {has,scene,render,sourcePoint,commit,update,toggle,cancel,key,
   get active(){return active},get busy(){return !!gesture},
   clear(){deselect();cancel()}}
})()
