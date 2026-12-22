/* Copyright 2026 Marcel Wichmann · SPDX-License-Identifier: GPL-3.0-only */
importScripts('frame.js','profiles.js','color.js','paper.js')
let bitmap,rect,thumb,basePixels,baseKey
// The preview worker owns one small, ungraded copy. Never grade a previous
// preview, even when a gesture changes direction or a section is bypassed.
let proofBase,proofSource,proofSettings,proofPaper
// Approximate changes to paper while dragging from the measured white point
// and the difference between the source and the finished cleanup. Re-running
// detection on a smaller image changes its grain and makes pale edges jump.
// On release the full worker computes the actual spatial masks at native size.
function previewPaper(newPixels,s){
 const a=proofSource.data,b=newPixels.data,[R,G,B]=proofPaper
 const white=s.paper-proofSettings.paper
 const texture=s.texture-proofSettings.texture
 const faint=s.faint-proofSettings.faint
 if(!white&&!texture&&!faint)return
 for(let i=0;i<a.length;i+=4){
   const r=R-a[i],g=G-a[i+1],blue=B-a[i+2]
   const depth=max(r,g,blue),chroma=depth-min(r,g,blue)
   const lightArea=1-step(depth,9,38)
   const bare=lightArea*(1-step(chroma,2,9))
   const recover=step(chroma,1,7)*lightArea
   for(let j=0;j<3;j++){
     const tint=255-proofPaper[j],d=max(0,proofPaper[j]-a[i+j])
     const residual=255-b[i+j]-tint*(1-proofSettings.paper)
     const restore=max(0,d-residual)
     b[i+j]+=white*(tint+bare*d)+bare*texture*(texture<0?restore:max(0,residual))
       -faint*recover*(faint>0?restore:max(0,residual))
   }
 }
}
function previewEdit({base,raw,settings,override,revision,init,auto}){
 const s=resolveAdjustments(settings)
 if(init){
   proofBase=base
   proofSource=raw
   proofSettings=s
   proofPaper=override||auto
   return
 }
 const preview=new ImageData(proofBase.data.slice(),proofBase.width,proofBase.height)
 previewPaper(preview,s)
 gradePixels(preview,s)
 postMessage({preview,revision},[preview.data.buffer])
}
function cleanPaper(input,settings,override,progress){
 settings.profile=settings.custom||profileFor(settings.paperPreset)
 const {rgb:auto,source,texture}=detectPaper(thumb,settings.profile)
 if(texture){
   // Bound the extra grain removal to the range of the calibrated stocks.
   const grain={...settings.profile.grain,tone:[5+4*texture,13+5*texture],edge:[9+13*texture,17+25*texture]}
   settings.profile={...settings.profile,grain}
 }
 if(!override&&(settings.profile.adaptive||settings.profile.calibrated)){
   const model=scanModel(thumb,auto,settings.profile,source)
   settings.profile=model.profile
   levelPaper(input,model,settings.paper,auto)
 }
 progress?.()
 const result=processPixels(input,override||auto,{...settings,ink:settings.baseInk??settings.ink})
 if(settings.profile.fitted&&source==='scan'&&!override&&!settings.crop&&settings.paper){
   adaptPigment(result,auto,localPaperTint(thumb,auto),settings.paper,input,thumb)
 }
 return {result,auto,source}
}
function raster(source,box,limit=Infinity,transparent=false){
 const [x,y,w,h]=box, scale=min(1,limit/max(w,h))
 const canvas=new OffscreenCanvas(max(1,round(w*scale)),max(1,round(h*scale)))
 const ctx=canvas.getContext('2d',{willReadFrequently:true,colorSpace:'srgb'})
 if(!transparent){ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)}
 ctx.imageSmoothingQuality='high'
 ctx.drawImage(source,x,y,w,h,0,0,canvas.width,canvas.height)
 return ctx
}
function read(ctx){return ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height)}
function compare(actual,expected){
 if(actual.width!==expected.width||actual.height!==expected.height)throw Error('Different output sizes')
 const a=actual.data,b=expected.data
 let delta=0,peak=0,changed=0,white=0,macWhite=0,over5=0
 for(let i=0;i<a.length;i+=4){
   const r=abs(a[i]-b[i]),g=abs(a[i+1]-b[i+1]),v=abs(a[i+2]-b[i+2])
   delta+=r+g+v;peak=max(peak,r,g,v)
   if(r+g+v)changed++
   if(max(r,g,v)>5)over5++
   if(a[i]+a[i+1]+a[i+2]===765)white++
   if(b[i]+b[i+1]+b[i+2]===765)macWhite++
 }
 const n=a.length/4
 return {mae:delta/(3*n),peak,changed,over5,white,macWhite,n}
}
onmessage=async({data:message})=>{
 const {file,measureStock,reportWash,preview:makePreview,settings,reference,override,regions,revision,exportOnly,cached,compress,colors}=message
 if(message.proof){
   try{previewEdit(message)}catch(e){postMessage({revision,error:e.message})}
   return
 }
 if(compress){
   try{postMessage({png:await optimizePNG(compress,colors)})}
   catch{postMessage({png:compress})}
   return
 }
 try{
   const start=performance.now()
   let restored
   if(file){
     basePixels=null
     bitmap?.close()
     // Reject large PNGs before allocating their full bitmap.
     const head=new DataView(await file.slice(0,24).arrayBuffer())
     if(head.byteLength===24&&head.getUint32(0)===0x89504e47&&head.getUint32(16)*head.getUint32(20)>40000000)
       throw Error('Please use a scan under 40 megapixels.')
     try{
       bitmap=await createImageBitmap(file)
     }catch{
       throw Error(file.type==='image/tiff'||/\.tiff?$/i.test(file.name)?
         'This browser couldn’t read the TIFF. Save a PNG copy and open that instead.':
         'This image couldn’t be read. Try a fresh PNG or JPEG copy.')
     }
     if(cached)restored=await createImageBitmap(cached.png)
     const {width:w,height:h}=bitmap
     if(w*h>40000000)throw Error('Please use a scan under 40 megapixels.')
     if(measureStock){
       try{
         const preview=thumbnail(bitmap),stock=estimateStock(preview)
         stock.variation=marginVariation(preview,stock.rgb)
         if(stock.source==="scan")stock.art=artworkEvidence(preview,stock.rgb)
         const small=makePreview?raster(bitmap,[0,0,w,h],144).canvas.transferToImageBitmap():null
         postMessage({stock,preview:small},small?[small]:[])
       }
       finally{bitmap.close()}
       return
     }
     thumb=null
     const [x,y,cw,ch]=settings.crop||[0,0,1,1]
     const left=w*x,top=h*(1-(y+ch))
     rect=[floor(left),floor(top),Math.ceil(left+w*cw)-floor(left),Math.ceil(top+h*ch)-floor(top)]
   }
   if(cached){
     // Restore the original for Compare and keep the source ready for edits.
     // The saved composition supplies the frozen crop and Whiteout history.
     const cleaned=restored
     const original=raster(bitmap,rect).canvas.transferToImageBitmap()
     const mac=reference?await createImageBitmap(reference):null
     postMessage({...cached,revision,restored:true,original,cleaned,mac},[original,cleaned,mac].filter(Boolean))
     return
   }
   thumb??=thumbnail(bitmap)
   if(reportWash)postMessage({revision,washProgress:.4})
   const s=resolveAdjustments(settings)
   if(s.bypass?.includes('stock'))override=null
   const key=cleanupKey(s,override)
   const reuse=!file&&basePixels&&baseKey===key
   const ctx=reuse?new OffscreenCanvas(rect[2],rect[3]).getContext('2d'):raster(bitmap,rect)
   const original=file&&!exportOnly?ctx.canvas.transferToImageBitmap():null
   if(original)ctx.drawImage(original,0,0)
   const input=reuse?basePixels.result:read(ctx)
   const {result,auto,source}=reuse?
     {...basePixels,result:new ImageData(basePixels.result.data.slice(),input.width,input.height)}:
     cleanPaper(input,s,override,()=>{if(reportWash)postMessage({revision,washProgress:.65})})
   // Bound the extra RGBA cache and leave background workers transient.
   if(!reuse&&message.interactive&&input.width*input.height<=8000000){
     baseKey=key
     basePixels={auto,source,result:new ImageData(result.data.slice(),result.width,result.height)}
   }
   // Freeze suggestions on load so color edits never silently move a frame.
   let frames
   if(file && settings.framing && !settings.crop){
     const raw=raster(bitmap,rect,Infinity,true)
     frames=suggestFrame(read(raw),auto)
     raw.canvas.width=1
   }
   if(frames)balanceFrame(frames,result)
   let proxy
   if(s.baseInk!=null&&needsGrade(s)){
     if(!exportOnly){
       ctx.putImageData(result,0,0)
       proxy=read(raster(ctx.canvas,[0,0,result.width,result.height],640))
     }
     gradePixels(result,s)
   }
   if(exportOnly){
     ctx.putImageData(result,0,0)
     const cleaned=ctx.canvas.transferToImageBitmap()
     postMessage({cleaned,frames},[cleaned])
     return
   }
   ctx.putImageData(result,0,0)
   if(reportWash)postMessage({revision,washProgress:1})
   const png=await ctx.canvas.convertToBlob({type:'image/png'})
   const ms=round(performance.now()-start)
   let stats,mac
   if(reference){
     mac=await createImageBitmap(reference)
     const exported=await createImageBitmap(png)
     const decode=im=>raster(im,[0,0,im.width,im.height])
     const browser=decode(exported), native=decode(mac)
     stats=compare(read(browser),read(native))
     if(regions)stats.regions=regions.map(({id,sourceRect:[x,y,w,h]})=>{
       const patch=c=>c.getImageData(x-rect[0],y-rect[1],w,h)
       return {id,...compare(patch(browser),patch(native))}
     })
     exported.close()
   }
   const cleaned=ctx.canvas.transferToImageBitmap()
   postMessage({revision,frames,original,cleaned,mac,png,stats,auto,source,ms,rect,proxy},[original,cleaned,mac,proxy?.data.buffer].filter(Boolean))
 }catch(e){postMessage({revision,error:e.message})}
}

// Stream opaque sRGB exports in 64-row strips. Balanced uses RGB,
// numeric palette sizes use indexed color, and lossless uses row filters.
async function optimizePNG(file,colors){
 if(typeof CompressionStream==='undefined')return file
 const im=await createImageBitmap(file)
 const {width:w,height:h}=im
 const surface=new OffscreenCanvas(w,Math.min(64,h))
 const ctx=surface.getContext('2d',{willReadFrequently:true,colorSpace:'srgb'})
 function pixels(top,count){
   ctx.clearRect(0,0,w,count)
   ctx.drawImage(im,0,top,w,count,0,0,w,count)
   return ctx.getImageData(0,0,w,count).data
 }
 let indexed
 const stride=w*3
 const previous=new Uint8Array(stride)
 const filters=[0,1,2,4]
 const rows=filters.map(()=>new Uint8Array(stride))
 const stream=new CompressionStream('deflate')
 const writer=stream.writable.getWriter()
 const compressed=new Response(stream.readable).arrayBuffer()
 try{
   if(typeof colors==='number')indexed=makePalette(w,h,pixels,colors)
   for(let top=0;top<h;top+=64){
     const count=Math.min(64,h-top)
     if(top)postMessage({fraction:top/h})
     const raw=pixels(top,count)
     if(indexed){
       await writer.write(indexed.encode(raw,count))
       continue
     }
     if(colors==='balanced'){
       await writer.write(balancedRows(raw,w,count))
       continue
     }
     const block=new Uint8Array((stride+1)*count)
     let offset=0
     for(let y=0;y<count;y++){
       const scores=[0,0,0,0]
       for(let i=0,k=y*w*4;i<stride;i++,k++){
         if(i%3===0&&raw[k+3]!==255)throw Error('Non-opaque PNG')
         const value=raw[k],a=i<3?0:rows[0][i-3],b=previous[i],c=i<3?0:previous[i-3]
         const pa=Math.abs(b-c),pb=Math.abs(a-c),pc=Math.abs(a+b-2*c)
         rows[0][i]=value
         rows[1][i]=value-a
         rows[2][i]=value-b
         rows[3][i]=value-(pa<=pb&&pa<=pc?a:pb<=pc?b:c)
         for(let j=0;j<4;j++){
           const v=rows[j][i]
           scores[j]+=v<128?v:256-v
         }
         if(i%3===2)k++
       }
       previous.set(rows[0])
       const best=scores.indexOf(Math.min(...scores))
       block[offset++]=filters[best]
       block.set(rows[best],offset)
       offset+=stride
     }
     await writer.write(block)
   }
   await writer.close()
 }catch(err){
   compressed.catch(()=>{})
   await writer.abort().catch(()=>{})
   throw err
 }finally{im.close();surface.width=surface.height=1}
 const payload=new Uint8Array(await compressed)
 if(payload.length+70>=file.size)return file
 const table=new Uint32Array(256)
 for(let i=0;i<256;i++){
   let v=i
   for(let k=0;k<8;k++)v=(v>>>1)^((v&1)?0xedb88320:0)
   table[i]=v
 }
 function chunk(type,bytes=new Uint8Array()){
   const out=new Uint8Array(bytes.length+12),view=new DataView(out.buffer)
   view.setUint32(0,bytes.length)
   out.set(new TextEncoder().encode(type),4)
   out.set(bytes,8)
   let crc=-1
   for(let i=4;i<out.length-4;i++)crc=(crc>>>8)^table[(crc^out[i])&255]
   view.setUint32(out.length-4,~crc)
   return out
 }
 const header=new Uint8Array(13),view=new DataView(header.buffer)
 view.setUint32(0,w);view.setUint32(4,h)
 header[8]=8;header[9]=indexed?3:2
 return new Blob([new Uint8Array([137,80,78,71,13,10,26,10]),chunk('IHDR',header),
   chunk('sRGB',new Uint8Array([0])),...(indexed?[chunk('PLTE',indexed.palette)]:[]),chunk('IDAT',payload),chunk('IEND')],{type:'image/png'})
}

// Quantize each composition separately. Reserve exact paper white and black,
// so neither the mat nor whiteout picks up color from nearby artwork.
function makePalette(w,h,pixels,limit){
 const key=(r,g,b)=>((r>>2)<<12)|((g>>2)<<6)|(b>>2)
 const bins=new Array(1<<18)
 const points=[]
 for(let top=0;top<h;top+=64){
   const raw=pixels(top,Math.min(64,h-top))
   for(let i=0;i<raw.length;i+=4){
     if(raw[i+3]!==255)throw Error('Non-opaque PNG')
     const r=raw[i],g=raw[i+1],b=raw[i+2]
     if(r+g+b===765||r+g+b===0)continue
     const k=key(r,g,b)
     let point=bins[k]
     if(!point){
       point=bins[k]=[0,0,0,0]
       points.push(point)
     }
     point[0]+=r;point[1]+=g;point[2]+=b;point[3]++
   }
 }
 for(const p of points){
   for(let c=0;c<3;c++)p[c]/=p[3]
   // Give small accents a chance alongside broad fields of pale paint.
   p[3]=Math.pow(p[3],0.8)
 }
 // Split the color cloud with the most remaining weighted variance.
 function cluster(group){
   const mean=[0,0,0],variance=[0,0,0]
   let weight=0
   for(const p of group){
     weight+=p[3]
     for(let c=0;c<3;c++)mean[c]+=p[c]*p[3]
   }
   for(let c=0;c<3;c++)mean[c]/=weight
   for(const p of group){
     for(let c=0;c<3;c++)variance[c]+=p[3]*(p[c]-mean[c])**2
   }
   const score=Math.max(...variance)
   return {group,mean,score,axis:variance.indexOf(score)}
 }
 const groups=points.length?[cluster(points)]:[]
 while(groups.length&&groups.length<limit-2){
   let best=0
   for(let i=1;i<groups.length;i++)if(groups[i].score>groups[best].score)best=i
   const {group,mean,score,axis}=groups[best]
   if(score<1e-8)break
   const left=[],right=[]
   for(const p of group)(p[axis]<mean[axis]?left:right).push(p)
   groups[best]=cluster(left)
   groups.push(cluster(right))
 }
 const palette=new Uint8ClampedArray([255,255,255,0,0,0,...groups.flatMap(g=>g.mean)])
 // Cache nearest palette entries in a 7-bit grid. Zero is the empty
 // sentinel, so the cache needs room for index 255 plus one.
 const cache=new Uint16Array(1<<21)
 function nearest(r,g,b){
   const k=((r>>1)<<14)|((g>>1)<<7)|(b>>1)
   if(cache[k])return cache[k]-1
   let best=0,distance=Infinity
   for(let j=0;j<palette.length;j+=3){
     const d=(r-palette[j])**2+1.4*(g-palette[j+1])**2+(b-palette[j+2])**2
     if(d<distance){best=j/3;distance=d}
   }
   cache[k]=best+1
   return best
 }
 // Carry a fraction of the quantization error across rows to soften
 // banding. Bound the error so ink edges cannot bleed far into a wash.
 let row=new Float32Array((w+2)*3),next=new Float32Array(row.length)
 const adjusted=new Uint8ClampedArray(3)
 function encode(raw,count){
   const block=new Uint8Array((w+1)*count)
   let i=0,out=0
   for(let y=0;y<count;y++){
     out++ // PNG filter 0 for palette indices
     for(let x=0;x<w;x++,i+=4,out++){
       const sum=raw[i]+raw[i+1]+raw[i+2]
       if(sum===765)continue
       if(sum===0){block[out]=1;continue}
       const pos=(x+1)*3
       for(let c=0;c<3;c++)adjusted[c]=raw[i+c]+row[pos+c]
       const index=nearest(adjusted[0],adjusted[1],adjusted[2])
       block[out]=index
       for(let c=0;c<3;c++){
         const e=Math.max(-12,Math.min(12,adjusted[c]-palette[index*3+c]))/20
         row[pos+c+3]+=7*e
         next[pos+c-3]+=3*e
         next[pos+c]+=5*e
         next[pos+c+3]+=e
       }
     }
     const old=row
     row=next
     next=old
     next.fill(0)
   }
   return block
 }
 return {palette,encode}
}

// Pick the nearer of two interleaved RGB grids. Repeated triples
// compress well with filter 0, without a 256-color limit for the page.
const colorGrid=Uint8ClampedArray.from({length:256},(_,i)=>Math.round(i/13)*13)
const halfGrid=Uint8ClampedArray.from({length:256},(_,i)=>(Math.floor(i/13)+.5)*13)
function balancedRows(raw,w,count){
 const block=new Uint8Array((w*3+1)*count)
 const lut=colorGrid,alt=halfGrid
 for(let i=0,j=0;i<raw.length;i+=4){
   if(i%(4*w)===0)j++
   if(raw[i+3]!==255)throw Error('Non-opaque PNG')
   const r=raw[i],g=raw[i+1],b=raw[i+2]
   const peak=255-Math.min(r,g,b)
   // Finer steps near white. Keep the final two levels exact so no
   // nonwhite pixel rounds to paper white, including at the wash edge.
   if(peak<=24){
     for(let c=0;c<3;c++){
       const d=255-raw[i+c]
       block[j++]=peak<=2?raw[i+c]:255-5*Math.round(d/5)
     }
   }else{
     const v=(r-lut[r])**2+(g-lut[g])**2+(b-lut[b])**2
     const u=(r-alt[r])**2+(g-alt[g])**2+(b-alt[b])**2
     const t=u<v?alt:lut
     block[j++]=t[r];block[j++]=t[g];block[j++]=t[b]
   }
 }
 return block
}
