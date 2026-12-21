/* Copyright 2026 Marcel Wichmann · SPDX-License-Identifier: GPL-3.0-only */
// Paper catalog shared by UI and worker. RGB numbers refer to decoded sRGB.
// tone and chroma are smoothstep intervals in units of 100 RGB levels.
const profiles = {
 other: {
   name:'Automatic profile', adaptive:true,
   tone:[.035,.13], chroma:[.022,.075], inkGain:.22,
   colorModel:'relative', density:[.8,.4],
   grain:{tone:[5,13],chroma:[2.5,6],edge:[9,17]}
 },
 britannia: {
   name: 'Hahnemühle Britannia',
   tone: [.035,.13], chroma: [.022,.075], inkGain: .27,
   colorModel: 'relative', density: [.8,.46],
   grain: {tone:[5,13], chroma:[2.5,6], edge:[9,17]},
   // Only use this scanner reference when a scan has little exposed stock.
   reference: {rgb:[241,242,235], tolerance:9, minCoverage:.06}
 },
 pith: {
   name: 'Pith Sketchbooks',
   tone: [.10,.24], chroma:[.055,.16], inkGain:.16,
   colorModel:'polynomial'
 },
 arches: {
   name: 'Arches Cold Pressed',
   tone:[.035,.12], chroma:[.018,.065], inkGain:.35,
   colorModel:'relative', density:[.75,.60],
   grain:{tone:[9,18], chroma:[3,7], edge:[22,42]}
 }
}
const defaultProfile='other'
function profileFor(key){
 if(!Object.hasOwn(profiles,key))throw Error('Unknown paper profile')
 return profiles[key]
}
for(const p of Object.values(profiles)){
 const pair=a=>Array.isArray(a)&&a.length===2&&a.every(Number.isFinite)
 const range=a=>pair(a)&&a[0]>=0&&a[0]<a[1]
 const ref=p.reference
 if(!p.name||!range(p.tone)||!range(p.chroma)||!Number.isFinite(p.inkGain)||
   !(p.colorModel==='polynomial'||(p.colorModel==='relative'&&pair(p.density)))||
   (p.grain&&![p.grain.tone,p.grain.chroma,p.grain.edge].every(range))||
   (ref&&!(ref.rgb.length===3&&ref.rgb.every(v=>Number.isInteger(v)&&v>=0&&v<=255)&&
     ref.tolerance>0&&ref.minCoverage>0&&ref.minCoverage<=1)))throw Error('Invalid profile: '+p.name)
}

// A profile is a small, scanner-specific set of measurements. Never persist
// the calibration image or a user's drawing.
const paperStore='watercolorscan.profiles.v1'
// With at most six samples we can check every subset. Require one
// unambiguous majority whose members agree with each other in every channel.
function sharedStock(samples){
 const good=samples.filter(s=>s.stock?.source==='scan')
 let best=[],tie=false
 for(let mask=1;mask<2**good.length;mask++){
   const group=good.filter((s,i)=>mask&(1<<i))
   if(group.length<3||group.length<=good.length/2||group.length<best.length)continue
   const channels=[0,1,2].map(i=>group.map(s=>s.stock.rgb[i]))
   if(channels.some(c=>Math.max(...c)-Math.min(...c)>7))continue
   tie=group.length===best.length
   best=group
 }
 if(tie||!best.length)return null
 return {included:best,stock:combineStock(best)}
}
function combineStock(best,automatic=false){
 function median(values){
   values.sort((a,b)=>a-b)
   const m=values.length>>1
   return (values[m]+values[(values.length-1)>>1])/2
 }
 const rgb=[0,1,2].map(i=>Math.round(median(best.map(s=>s.stock.rgb[i]))))
 const texture=median(best.map(s=>s.stock.texture))
 const measured=best.map(s=>s.stock.variation).filter(Boolean)
 // Keep occasional page-specific casts, but require corroboration from
 // the actual scan at render time before extending any cleanup threshold.
 const variation=measured.length>=(automatic?Math.min(3,best.length):3)?measured[0].map((_,k)=>Math.max(...measured.map(v=>v[k]))):null
 const fit=fitArtwork(best.map(s=>s.stock.art).filter(Boolean),automatic)
 return {rgb,texture,variation,fit}
}
// The manual chooser can exhaustively check six scans. Imports may be much
// larger. Sort by measurements, then require agreement with every member of
// the group to prevent gradual drift from joining two different stocks.
function matchPapers(items,existing=[]){
 const matches=(a,b)=>Math.max(...a.rgb.map((v,k)=>Math.abs(v-b.rgb[k])))<=7&&Math.abs(a.texture-b.texture)<=.35
 const groups=[]
 for(const item of existing){
   if(!item.generated||!item.stock)continue
   let group=groups.find(g=>g.profile===item.generated)
   if(!group)groups.push(group={profile:item.generated,members:[]})
   group.members.push(item)
 }
 const good=items.filter(i=>i.stock?.source==='scan')
 good.sort(({stock:a},{stock:b})=>a.rgb[0]-b.rgb[0]||a.rgb[1]-b.rgb[1]||a.rgb[2]-b.rgb[2]||a.texture-b.texture)
 for(const item of good){
   const candidates=groups.filter(g=>g.members.every(m=>matches(m.stock,item.stock)))
   // Never silently change an existing profile when appending scans.
   if(candidates.length===1)candidates[0].members.push(item)
   else groups.push({members:[item]})
 }
 for(const group of groups){
   const profile=group.profile||calibratedProfile({name:profiles.other.name,stock:combineStock(group.members,true)})
   for(const m of group.members)m.generated=profile
 }
}

// Score a small bounded grid on anonymous measurements. Reference profiles
// and benchmark scores are deliberately absent. Count a drawing once even
// when it has much more ink or covers much more of the page than the rest.
function fitArtwork(rows,automatic=false){
 const n=rows.length
 if(!n||(!automatic&&n<3))return null
 const enough=key=>rows.filter(a=>a[key]).length>n/2
 const ink=enough('ink'),paint=enough('paint'),wash=enough('wash')&&enough('paper')
 if(!ink&&!paint&&!wash)return null
 const square=x=>x*x,clip=x=>Math.max(0,Math.min(1,x))
 let best,cost=Infinity
 for(const density of paint?[1.16,1.18,1.20,1.22,1.24,1.26,1.28]:[1.2]){
   for(const gain of ink?[.14,.16,.18,.20,.22,.24,.26,.28,.30]:[.22]){
     for(const recovery of wash?[0,.15,.3,.45,.6]:[0]){
       const scores=rows.map(a=>{
         const confidence=a.paper&&a.wash?clip((a.wash[1]-a.paper[2])/6):0
         let error=square((density-1.2)/.08)+square((gain-.22)/.10)+square(recovery)
         if(ink&&a.ink){
           // Bring typical ink close to black without crushing lighter strokes.
           const dark=density*(1+gain)
           error+=square(Math.max(0,255-a.ink[1]*dark)/12)+square(Math.max(0,a.ink[0]*dark-234)/8)
         }
         if(paint&&a.paint){
           // Use the available range only where pigment is distinguishable
           // from paper. Penalize clipping more heavily than spare headroom.
           // Do not stretch a low-contrast wash to fill the gamut.
           // Require good separation of the palest paint from paper.
           const peak=a.paint[3]*density
           error+=confidence**3*square((peak-232)/16)+square(Math.max(0,peak-247)/5)
         }
         if(wash&&a.wash&&a.paper){
           const overlap=clip(a.paper[3]/a.wash[0])
           error+=square((1-recovery)*confidence*2)+square(recovery*overlap*2)
         }
         return error
       })
       // A single unusual page should not set the contrast of the batch.
       scores.sort((a,b)=>a-b)
       const score=(scores[(n-1)>>1]+scores[n>>1])/2+scores.reduce((a,b)=>a+b)/n*.25
       if(score<cost){best={density,gain,recovery};cost=score}
     }
   }
 }
 // Median ink can already be black while fine strokes remain intact.
 // Only lower overall ink contrast if lighter strokes also risk clipping
 // on a majority of pages. Density contributes to ink contrast as well.
 const usual=1.2*(1+.22)
 if(rows.filter(a=>a.ink&&a.ink[0]*usual>234).length<=n/2){
   best.gain=Math.max(best.gain,usual/best.density-1)
 }
 // With only one or two originals, shrink estimates toward default
 // settings rather than treating a single drawing as a full calibration.
 if(n<3){
   best.density=1.2+(best.density-1.2)*n/3
   best.gain=.22+(best.gain-.22)*n/3
   best.recovery*=n/3
 }
 return best
}
function calibratedProfile({name,patches,stock}){
 if(stock){
   const {rgb,texture:t,variation}=stock
   if(variation!=null&&(!Array.isArray(variation)||variation.length!==6||
     !variation.every(v=>Number.isFinite(v)&&v>=0&&v<=7)))throw Error('Invalid margin measurements.')
   if(typeof name!=='string'||!name.trim()||name.length>60||!Array.isArray(rgb)||rgb.length!==3||
     !rgb.every(v=>Number.isInteger(v)&&v>=150&&v<=255)||!Number.isFinite(t)||t<0||t>1)
     throw Error('Invalid paper measurements.')
   const {density=1.2,gain=.22,recovery=0}=stock.fit||{}
   if(![density,gain,recovery].every(Number.isFinite)||density<1.16||density>1.28||
     gain<.14||gain>.30||recovery<0||recovery>.6)throw Error('Invalid artwork measurements.')
   return {...profiles.other,name:name.trim(),adaptive:false,calibrated:true,variation,fitted:!!stock.fit,
     density:[.8,Math.round((density-.8)*100)/100],inkGain:gain,recovery,
     grain:{tone:[5+4*t,13+5*t],chroma:[2.5,6],edge:[9+13*t,17+25*t]},
     reference:{rgb,tolerance:Math.round(7+5*t),minCoverage:.04}}
 }
 if(typeof name!=='string'||!name.trim()||name.length>60||!Array.isArray(patches)||patches.length!==6||
   patches.some(p=>!Array.isArray(p)||p.length!==5||p.some(x=>!Number.isFinite(x)||x<0||x>255)))throw Error('Invalid paper measurements.')
 const bound=(x,l,h)=>Math.max(l,Math.min(x,h))
 const [a,b,pale,mid,rich,black]=patches
 const rgb=a.slice(0,3).map((v,i)=>Math.round((v+b[i])/2))
 const depth=p=>rgb.map((v,i)=>Math.max(0,v-p[i]))
 const mean=p=>p.reduce((x,y)=>x+y)/p.length
 const spread=p=>Math.max(...p)-Math.min(...p)
 const paperNoise=(a[3]+b[3])/2, tintNoise=(a[4]+b[4])/2
 const low=depth(pale),middle=depth(mid),high=depth(rich),ink=depth(black)
 if(Math.min(...rgb)<165||Math.max(...a.slice(0,3).map((v,i)=>Math.abs(v-b[i])))>22||paperNoise>18)
   throw Error('Pick two clean, light paper areas away from shadows and paint.')
 if(Math.max(...low)<3||Math.max(...low)>85)throw Error('Choose a faint but visible part of the wash for point 3.')
 if(Math.max(...middle)<Math.max(...low)+5||Math.max(...high)<Math.max(...middle)+5)
   throw Error('Pick three visibly different strengths of the same color, from pale to deep.')
 if(high[0]-high[2]<12)throw Error('Choose a saturated blue area for point 5, away from black ink.')
 if(mean(ink)<110||spread(ink)>75)throw Error('Choose the middle of a solid black ink mark for point 6.')
 const tone=bound(Math.min(paperNoise*1.35+1,mean(low)*.55),.8,9)
 const chroma=bound(Math.min(tintNoise+1,spread(low)*.5),.7,5)
 const density=bound(1+(1-Math.max(...high)/255)*.22+(1-2*Math.max(...middle)/Math.max(...high))*.08,1.02,1.22)
 const texture=bound((paperNoise-1)/7,0,1)
 return {name:name.trim(),calibrated:true,colorModel:'relative',
   tone:[tone/100,bound(mean(low)*.94,tone+2,15)/100],
   chroma:[chroma/100,bound(spread(low)*.9,chroma+1.5,9)/100],
   density:[.8,Math.round((density-.8)*100)/100],inkGain:bound(246/(density*mean(ink))-1,0,.4),
   grain:{tone:[tone, tone+bound(mean(low)*.6,3,9)],chroma:[chroma,chroma+3],edge:[5+texture*10,10+texture*16]},
   reference:{rgb,tolerance:Math.round(7+5*texture),minCoverage:.04}}
}
function readPapers(){
 const saved={}
 try{
   for(const [key,record] of Object.entries(JSON.parse(localStorage.getItem(paperStore)||'{}'))){
     if(!/^local-[a-f0-9-]+$/.test(key))continue
     try{profiles[key]=calibratedProfile(record);saved[key]=record}catch{}
   }
 }catch{}
 return saved
}
const savedPapers=typeof window==='undefined'?{}:readPapers()
