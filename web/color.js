/* Copyright 2026 Marcel Wichmann · SPDX-License-Identifier: GPL-3.0-only */
// Pith calibration from ScanProcessor.swift. Columns correspond to R,G,B,
// mean*R,G,B and the three squared deficits.
const coefficients = [
 [ .52492130,-.10974654,.32009947,.26095423,.00483721,.13931876,.07172526,-.17874192,.05249481],
 [-.09941539,.56222689,.53919888,.041749,.09724628,.04547463,-.07637552,.11907019,-.02802440],
 [-.01154087,.39729840,1.24399185,-.02123483,-.11786406,.04871664,-.00203927,-.18724377,.18682086]
]
const {min,max,abs,round,floor,fround}=Math
function step(x,a=0,b=1){
 const t=min(1,max(0,(x-a)/(b-a)))
 return t*t*(3-2*t)
}
const clamp=x=>max(0,min(255,x))
const light=c=>(c[0]+2*c[1]+c[2])/4
const span=c=>max(...c)-min(...c)
function mix(c,target,w){
 for(let i=0;i<3;i++) c[i]+=(target[i]-c[i])*w
}
function anchor(d,c,limit=Infinity){
 const src=d.map(x=>255-x*100), range=span(src)
 if(range<=.001)return c.slice()
 const clipped=c.map(clamp), l=light(clipped), s=light(src)
 const direction=src.map(x=>(x-s)/range)
 let width=min(limit,span(clipped))
 for(const x of direction) if(x) width=min(width,((x>0?255:0)-l)/x)
 return direction.map(x=>l+x*width)
}
function hue([r,g,b]){
 const hi=max(r,g,b),delta=hi-min(r,g,b)
 return delta ? ((hi===r?(g-b)/delta:hi===g?(b-r)/delta+2:(r-g)/delta+4)+6)%6 : 0
}
function rotate(c,shift){
 const h=(hue(c)+6+shift*6)%6, v=max(...c), m=min(...c), d=v-m
 const x=d*(1-abs(h%2-1))
 return [[d,x,0],[x,d,0],[0,d,x],[0,x,d],[x,0,d],[d,0,x]][floor(h)].map(a=>a+m)
}
function correct(input,paper,s){
 const profile=s.profile, useRelative=profile.colorModel==='relative'
 const d=input.map((x,i)=>max(0,paper[i]-x)/100)
 const [r,g,b]=d, mean=(r+g+b)/3, chroma=span(d)
 let detail=max(step(mean,...profile.tone),step(chroma,...profile.chroma))
 // At lower texture removal, also retain fine neutral variations that
 // would otherwise disappear before the optional grain pass.
 if(s.texture<1)detail+=(1-detail)*(1-s.texture)*(1-step(chroma,.02,.08))
 // Change the threshold only for weak, chromatic marks.
 if(s.faint){
   const evidence=step(chroma,.012,.08)*(1-step(mean,.09,.28))
   detail+=evidence*s.faint*(s.faint>0?1-detail:detail)
 }
 const ink=(1-step(chroma,.06,.45))*step(mean,.5,1.65)*s.ink
 const gain=100*(1-s.paper*(1-detail))*(1+profile.inkGain*ink)
 // Inferred contrast is least reliable at the paper boundary. Keep
 // the original response there and ease into the fit in stronger paint.
 const depth=profile.fitted?step(max(r,g,b),.12,.4):1
 const colorGain=useRelative?profile.density[0]+(profile.fitted ? .4+(profile.density[1]-.4)*depth:profile.density[1])*s.color:0
 const c=coefficients.map((k,i)=>{
   const fit=r*k[0]+g*k[1]+b*k[2]+mean*(r*k[3]+g*k[4]+b*k[5])+r*r*k[6]+g*g*k[7]+b*b*k[8]
   return 255-gain*max(0,useRelative?d[i]*colorGain:s.color*fit+(1-s.color)*d[i])
 })
 const [R,G,B]=c, l=light(c), paint=step(chroma,.035,.20)*step(l,20,110)*(1-step(l,230,255))
 const lead=R-max(G,B), h=(G-B)/max(1,R-min(G,B))
 const red=step(lead,5,32)*(1-step(abs(h),.22,.72))
 const peach=step(lead,4,26)*step(h,.18,.48)*(1-step(h,.65,.92))
 const green=step(r-g,.02,.12)*step(b-max(r,g),.035,.20)
 const yellow=(1-step(r-g,0,.1))*step(b-max(r,g),.06,.25)
 const shift=min(18,max(0,G-R+min(max(0,(g-r)*100),max(0,b-max(r,g))*30)))*yellow/3
 const correction=[5*red-6*green+2*shift,-9*red+6*green-shift,4*red-9*green-shift]
 for(let i=0;i<3;i++){
   c[i]+=paint*((useRelative?0:(correction[i]+9*peach)*s.color)+[14,2,-22][i]*s.warmth)-(255-paper[i])*(1-s.paper)
 }
 const relative=chroma/max(.1,mean)
 if(!useRelative){
   const muted=(1-step(relative,.14,.4))*step(light(c),45,110)*step(mean,.15,.4)*(1-step(min(r,g)-b,0,.025))
   if(muted)mix(c,chroma<.00001?[light(c),light(c),light(c)]:anchor(d,c,chroma*150),muted)
 }
 const protection=step(relative,.08,.22)*step(light(c),15,70)*step(255-min(...c),3,15)
 const blue=step(r-b,.025,.12)*(1-step((b-g)/max(.001,chroma),.1,.55))*protection
 if(blue || (useRelative && protection)){
   const original=anchor(d,c)
   if(useRelative){
     const angle=hue(d.map(x=>255-100*x))
     const warm=angle<2||angle>=5.5?1:angle<3?1-step(angle-2):step(angle,4.5,5.5)
     mix(c,original,warm*max(0,protection-blue))
   }
   if(blue)mix(c,s.blue?rotate(original,s.blue):original,blue)
 }
 return c.map(x=>floor(clamp(fround(x))))
}

// Cache repeated 24-bit colors. Keep the table bounded for noisy scans.
function processPixels(image,paper,s){
 const a=image.data, keys=new Uint32Array(1<<18), values=new Uint32Array(keys.length)
 const amount=s.texture??1
 const config=s.profile.grain|| (amount>1?{tone:[5,13],chroma:[2.5,6],edge:[9,17]}:null)
 const out=config?new ImageData(image.width,image.height):image
 const pixels=new Uint32Array(out.data.buffer)
 for(let i=0;i<a.length;i+=4){
   const key=1+(a[i]<<16)+(a[i+1]<<8)+a[i+2], slot=Math.imul(key,0x9e3779b1)>>>14
   if(keys[slot]!==key){
     const [r,g,b]=correct([a[i],a[i+1],a[i+2]],paper,s)
     keys[slot]=key
     values[slot]=0xff000000|(b<<16)|(g<<8)|r
   }
   pixels[i/4]=values[slot]
 }
 if(config&&amount){
   const scale=max(0,amount-1)
   const mask=scale?{...config,tone:config.tone.map(n=>n*(1+.6*scale)),edge:config.edge.map(n=>n*(1+.5*scale))}:config
   grain(image,out,paper,s.paper,mask,s.profile.grain?min(amount,1):scale,s.faint||0)
 }
 return out
}

// Older drafts can still carry calibration overrides. New edits operate on the
// calibrated pixels and never change the fitted density or the paper profile.
function resolveAdjustments(s){
 const off=s.bypass||[]
 const active={...s}
 if(off.includes('stock'))Object.assign(active,{paper:1,texture:1,faint:0})
 if(off.includes('tone'))Object.assign(active,{brightness:0,contrast:0,highlights:0,shadows:0,ink:1})
 if(off.includes('pigment'))Object.assign(active,{vibrance:0,saturation:0,temperature:0,tint:0})
 if(off.includes('mixer'))active.mixes=[]
 return active
}
function cleanupKey(s,override){
 return JSON.stringify([s.paperPreset,s.paper,s.texture,s.faint,s.color,s.warmth,s.blue,s.baseInk,override])
}
function needsGrade(s){
 return s.brightness||s.contrast||s.shadows||s.highlights||s.temperature||s.tint||
   s.vibrance||s.saturation||s.ink!==1||s.mixes?.some(m=>m.hue||m.saturation||m.lightness)
}

// Keep the neutral axis separate from the pigment. A smooth roll-off at both
// ends preserves gradients and keeps paper white, even under strong contrast.
function gradePixels(image,s){
 if(!needsGrade(s))return image
 const a=image.data
 const bands=(s.mixes||[]).filter(m=>m.hue||m.saturation||m.lightness)
 const {brightness=0,contrast=0,shadows=0,highlights=0,temperature=0,tint=0,
   vibrance=0,saturation=0,ink=1,protect=true}=s
 // Precompute the tone response at quarter-level intervals.
 const curve=new Float32Array(1021),inkCurve=new Float32Array(1021)
 const expose=(x,v)=>x/(x+(1-x)*Math.exp(-v))
 function tone(l,amount){
   // Each exposure is monotone across the slider range. Apply them
   // sequentially so stacked negative slopes cannot reverse the ramp.
   let x=l/255
   x=expose(x,amount*1.65*(1-x)**2)
   x=expose(x,1.8*(shadows*(1-x)**2+highlights*x*x))
   const y=255*expose(x,brightness*1.25+contrast*(2*x-1)*1.75)
   if(!protect)return y
   const depth=255-l
   if(y<=l)return l+(y-l)*step(depth,3,48)
   // Cap positive lift with an increasing shoulder, instead of fading
   // a brightened pixel back towards a darker neighbor near paper white.
   const t=max(0,depth-4)
   return min(y,l+.94*t*t/(t+25))
 }
 for(let i=0;i<curve.length;i++){
   curve[i]=tone(i/4,0)
   inkCurve[i]=ink===1?curve[i]:tone(i/4,1-ink)
 }
 for(let i=0;i<a.length;i+=4){
   let r=a[i],g=a[i+1],b=a[i+2]
   const high=max(r,g,b),low=min(r,g,b),chroma=high-low
   if(low===255||!high)continue
   const l=(r+2*g+b)*.25
   const weight=protect?step(255-low,2,48):1
   const pigment=step(chroma,1,16)
   const neutral=1-step(chroma,5,50)
   let sat=1+saturation,lum=curve[l*4]+neutral*(inkCurve[l*4]-curve[l*4])
   if(bands.length&&chroma){
     const angle=((high===r?(g-b)/chroma:high===g?(b-r)/chroma+2:(r-g)/chroma+4)+6)%6*60
     let turn=0,shift=0,mult=1
     for(const band of bands){
       const diff=abs(angle-band.center)
       const w=pigment*(1-step(min(diff,360-diff),0,band.width))
       turn+=w*band.hue
       shift+=w*band.lightness
       mult*=1+w*band.saturation
     }
     // Preserve the channel range during rotation. Avoid allocating
     // temporary RGB arrays in the interactive mixer.
     if(turn){
       const h=((angle+turn+360)%360)/60
       const x=low+chroma*(1-abs(h%2-1))
       r=h<1||h>=5?high:h<2||h>=4?x:low
       g=h>=1&&h<3?high:h<4?x:low
       b=h>=3&&h<5?high:h>=2?x:low
     }
     sat*=mult
     lum+=weight*shift*lum*(255-lum)/255
   }
   sat*=1+vibrance*(1-step(chroma,15,192))
   const pivot=(r+2*g+b)*.25, warmth=pigment*temperature*30, cast=pigment*tint*19
   const dr=(r-pivot)*sat+warmth+cast,dg=(g-pivot)*sat-cast,db=(b-pivot)*sat-warmth+cast
   const gamut=min(1,(255-lum)/max(.001,dr,dg,db),lum/max(.001,-dr,-dg,-db))
   a[i]=lum+weight*gamut*dr+(1-weight)*(a[i]-l)
   a[i+1]=lum+weight*gamut*dg+(1-weight)*(a[i+1]-l)
   a[i+2]=lum+weight*gamut*db+(1-weight)*(a[i+2]-l)
 }
 return image
}
