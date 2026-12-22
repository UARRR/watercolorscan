/* Copyright 2026 Marcel Wichmann · SPDX-License-Identifier: GPL-3.0-only */
// Estimate paper from opaque samples, ignoring dark scanner edges.
function estimate({data:a,width:w,height:h}){
 let l=w,r=0,t=h,b=0
 const opaque=(x,y)=>a[(y*w+x)*4+3]>=250
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(opaque(x,y)){
   l=min(l,x);r=max(r,x+1);t=min(t,y);b=max(b,y+1)
 }
 const fallback=[238,237,223]
 if(!r)return fallback
 const W=r-l,H=b-t
 function dark(offset,start,size,column){
   let total=0,hits=0
   for(let p=start+floor(size/5);p<start+floor(size*4/5);p+=3){
     const x=column?offset:p,y=column?p:offset,i=(y*w+x)*4
     total++
     if(opaque(x,y)&&max(a[i],a[i+1],a[i+2])<185)hits++
   }
   return hits*5>total*3
 }
 const left=l,right=r,top=t,bottom=b
 for(let i=0;i<floor(W/20);i++){
   if(dark(left+i,top,H,true))l=left+i+1
   if(dark(right-i-1,top,H,true))r=right-i-1
 }
 for(let i=0;i<floor(H/20);i++){
   if(dark(top+i,left,W,false))t=top+i+1
   if(dark(bottom-i-1,left,W,false))b=bottom-i-3
 }
 const hist=fallback.map(()=>new Uint32Array(256))
 let n=0
 for(let y=t;y<b;y+=3)for(let x=l;x<r;x+=3)if(opaque(x,y)){
   n++
   for(let k=0;k<3;k++)hist[k][a[(y*w+x)*4+k]]++
 }
 return hist.map((bins,k)=>{
   let count=0
   const value=bins.findIndex(v=>(count+=v)>=max(1,floor(n*.7)))
   return value>=165?value:fallback[k]
 })
}

// ArchesPaperCleanup.swift, using a sliding box sum and four-connected seeds.
function grain({data:a,width:w,height:h},out,paper,strength,config,texture=1,faint=0){
 const radius=max(2,min(24,floor(min(w,h)/180))), area=(2*radius+1)**2
 const columns=new Int32Array(w*3), mask=new Uint8Array(w*h), flags=new Uint8Array(w*h)
 function row(y,sign){
   let j=max(0,min(h-1,y))*w*4
   for(let i=0;i<columns.length;i+=3,j+=4){
     columns[i]+=sign*a[j];columns[i+1]+=sign*a[j+1];columns[i+2]+=sign*a[j+2]
   }
 }
 for(let y=-radius;y<=radius;y++)row(y,1)
 const [R,G,B]=paper,cast=config.cast
 const limits=cast?.limits,axis=cast?.axis,wash=config.wash
 for(let y=0;y<h;y++){
   let red=0,green=0,blue=0
   const add=(x,sign)=>{
     const j=max(0,min(x,w-1))*3
     red+=columns[j]*sign;green+=columns[j+1]*sign;blue+=columns[j+2]*sign
   }
   for(let x=-radius;x<=radius;x++)add(x,1)
   for(let x=0;x<w;x++){
     const i=y*w+x,j=i*4
     let r=R-red/area,g=G-green/area,b=B-blue/area
     const bare=(1-step((r+g+b)/3,...config.tone))*(1-step(max(r,g,b)-min(r,g,b),...config.chroma))
     let extra=0
     if(cast&&bare<1&&r+g+b<36){
       const gap=max(r-g-limits[0],g-r-limits[1],g-b-limits[2],b-g-limits[3],b-r-limits[4],r-b-limits[5])
       const amount=cast.dist[floor(y*cast.h/h)*cast.w+floor(x*cast.w/w)]/255
       const along=r*axis[0]+g*axis[1]+b*axis[2]
       extra=amount*step(along,1,3)*step(along/max(.1,max(r,g,b)-min(r,g,b)),.5,.75)*(1-step(gap,0,2))*(1-step((r+g+b)/3,8,12))
     }
     r=R-a[j];g=G-a[j+1];b=B-a[j+2]
     const darkness=(r+g+b)/3
     mask[i]=round(max(bare*(1-step(darkness,35,70)),
       extra*(1-step(darkness,13,20))*(1-step(max(r,g,b)-min(r,g,b),9,15)))*255)
     const candidate=(1-step(max(r,g,b)-min(r,g,b),3,9))*(1-step(darkness,...config.edge))
     flags[i]=round(candidate*63)|(candidate>.995&&(bare>.995||darkness<=0)?128:0)
     add(x-radius,-1);add(x+radius+1,1)
   }
   row(y-radius,-1);row(y+radius+1,1)
 }
 const stack=[]
 function visit(i){
   if(flags[i]>=45 && flags[i]<128){flags[i]|=128;stack.push(i)}
 }
 for(let i=0;i<flags.length;i++){
   if(!(flags[i]&128))continue
   let j=i
   do{
     if(j%w)visit(j-1)
     if(j%w!==w-1)visit(j+1)
     visit(j-w);visit(j+w)
     j=stack.pop()
   }while(j!==undefined)
 }
 const result=out.data
 for(let i=0;i<flags.length;i++){
   let amount=texture*max(mask[i]/255,flags[i]&128?step((flags[i]&63)/63,.5,.8):0)
   if(wash&&amount>0&&amount<1){
     const x=i%w,y=floor(i/w)
     const j=i*4,r=R-a[j],g=G-a[j+1],b=B-a[j+2]
     const color=max(r,g,b)-min(r,g,b)
     const k=floor(y*wash.h/h)*wash.w+floor(x*wash.w/w)
     // Do not reintroduce paper noise or tint from an adjacent ink edge.
     if(color>3&&wash.support[k]&&wash.axis[k]===pigmentAxis(r,g,b,color)){
       amount*=1-config.recovery*wash.support[k]/255*step(color,3,7)*(1-step(r+g+b,60,100))
     }
   }
   if(faint&&amount){
     const j=i*4,r=R-a[j],g=G-a[j+1],b=B-a[j+2]
     const color=step(max(r,g,b)-min(r,g,b),2,9)
     amount-=faint*color*(faint>0?amount:1-amount)
   }
   for(let j=i*4;j<i*4+3;j++){
     const target=255-(1-strength)*(255-paper[j-i*4])
     result[j]=round(result[j]+(target-result[j])*amount)
   }
 }
}

// Downsample directly from full-size sRGB rows. Repeated 8-bit browser
// mipmap reductions can bias the paper estimate toward darker colors.
function thumbnail(bitmap){
 const {width:w,height:h}=bitmap
 const scale=min(1,768/max(w,h)), W=max(1,round(w*scale)),H=max(1,round(h*scale))
 const out=new ImageData(W,H)
 const stepRows=max(1,floor(512*H/h))
 for(let top=0;top<H;top+=stepRows){
   const bottom=min(H,top+stepRows), y0=round(top*h/H), y1=round(bottom*h/H)
   const a=read(raster(bitmap,[0,y0,w,y1-y0],Infinity,true)).data
   for(let y=top;y<bottom;y++){
     const start=round(y*h/H)-y0,end=round((y+1)*h/H)-y0
     for(let x=0;x<W;x++){
       const left=round(x*w/W),right=round((x+1)*w/W)
       let r=0,g=0,b=0,alpha=0
       for(let j=start;j<end;j++){
         for(let i=(j*w+left)*4;i<(j*w+right)*4;i+=4){
           r+=a[i];g+=a[i+1];b+=a[i+2];alpha+=a[i+3]
         }
       }
       const n=(end-start)*(right-left),p=(y*W+x)*4
       out.data[p]=Math.ceil(r/n);out.data[p+1]=Math.ceil(g/n);out.data[p+2]=Math.ceil(b/n);out.data[p+3]=round(alpha/n)
     }
   }
 }
 return out
}

// Look for light, quiet patches away from scanner edges. A whole-page
// percentile can mistake a large wash for the color of the paper.
function estimateStock({width:w,height:h,data}){
 const patches=[],side=8,area=side*side
 let total=0
 for(let y=floor(h*.04);y+side<=h*.96;y+=side){
   for(let x=floor(w*.04);x+side<=w*.96;x+=side){
     let r=0,g=0,b=0,squares=0,count=0
     for(let j=y;j<y+side;j++){
       for(let i=4*(j*w+x);i<4*(j*w+x+side);i+=4){
         if(data[i+3]<250)continue
         count++
         r+=data[i];g+=data[i+1];b+=data[i+2]
         squares+=((data[i]+data[i+1]+data[i+2])/3)**2
       }
     }
     if(count!==area)continue
     total++
     const rgb=[r/area,g/area,b/area],light=(r+g+b)/(3*area)
     const grain=Math.sqrt(max(0,squares/area-light*light))
     if(light>=185&&span(rgb)<=32&&grain<10)patches.push({rgb,light,grain})
   }
 }
 // Without credible bare paper, preserve color rather than subtracting
 // the dominant wash. A manual sample can still supply the white point.
 if(patches.length<max(4,total*.03))return {rgb:[255,255,255],source:'uncertain',texture:0}
 patches.sort((a,b)=>a.light-b.light)
 const bright=patches.slice(floor(patches.length*.65))
 const median=values=>values.sort((a,b)=>a-b)[floor(values.length/2)]
 const rgb=[0,1,2].map(i=>round(median(bright.map(p=>p.rgb[i]))))
 const texture=step(median(bright.map(p=>p.grain)),1,5)
 return {rgb,texture,source:bright.length<total*.06?'uncertain':'scan'}
}

// A paint-heavy page can move the 70th percentile into the artwork.
// Check coverage against a measured paper patch before trusting that estimate.
function detectPaper(thumb,profile){
 if(profile.adaptive)return estimateStock(thumb)
 const estimateRGB=estimate(thumb)
 const ref=profile.reference
 if(!ref)return {rgb:estimateRGB,source:'scan'}
 const {data:a}=thumb
 let count=0,total=0
 const hist=ref.rgb.map(()=>new Uint32Array(256))
 for(let i=0;i<a.length;i+=4){
   if(a[i+3]<250)continue
   total++
   const r=ref.rgb[0]-a[i],g=ref.rgb[1]-a[i+1],b=ref.rgb[2]-a[i+2]
   if(max(abs(r),abs(g),abs(b))>ref.tolerance||max(r,g,b)-min(r,g,b)>4)continue
   count++
   for(let k=0;k<3;k++)hist[k][a[i+k]]++
 }
 if(!count||count<total*ref.minCoverage)return {rgb:ref.rgb,source:'profile'}
 const rgb=hist.map(bins=>{
   let n=0
   return bins.findIndex(v=>(n+=v)>=count*.5)
 })
 return {rgb,source:'scan'}
}

// Estimate broad illumination changes from nearly neutral paper only.
// Each grid cell needs evidence of paper, otherwise correction fades to zero.
function scanModel(thumb,paper,profile,source){
 const {width:w,height:h,data}=thumb
 const grid=6,n=grid*grid,bins=Array.from({length:n},()=>[]),noise=[],ink=[]
 for(let y=1;y<h-1;y+=2)for(let x=1;x<w-1;x+=2){
   const i=(y*w+x)*4
   if(data[i+3]<250)continue
   const r=paper[0]-data[i],g=paper[1]-data[i+1],b=paper[2]-data[i+2]
   const d=(r+g+b)/3
   if(d>145&&max(r,g,b)-min(r,g,b)<35&&x>w*.06&&x<w*.94&&y>h*.06&&y<h*.94)ink.push(d)
   if(abs(d)>10||max(r,g,b)-min(r,g,b)>3)continue
   const diff=abs(data[i+1]-data[i+5])
   if(diff>12)continue
   bins[floor(y*grid/h)*grid+floor(x*grid/w)].push(d)
   noise.push(diff)
 }
 const quantile=(a,q)=>a.sort((x,y)=>x-y)[floor(a.length*q)]
 const threshold=max(8,w*h/(4*n)*.16)
 const map=bins.map(a=>a.length<threshold?0:max(-5,min(5,quantile(a,.45))))
 const next={...profile}
 if(profile.variation&&source==='scan'){
   next.grain={...profile.grain,cast:paperCast(thumb,paper,profile.variation)}
 }
 if(profile.recovery&&source==='scan'){
   next.grain={...next.grain,wash:washSupport(thumb,paper,profile.variation),recovery:profile.recovery}
 }
 if(profile.adaptive&&source==='scan'){
   const grain=noise.length?min(1,quantile(noise,.8)/6):0
   next.tone=[.024+grain*.022,.088+grain*.048]
   next.chroma=[.016+grain*.009,.053+grain*.021]
   if(ink.length>=max(24,w*h*.0005))next.inkGain=max(.04,min(.30,246/(1.2*quantile(ink,.85))-1))
 }
 return {profile:next,grid,map:source==='scan'&&map.some(x=>abs(x)>=1)?map:null}
}
function levelPaper({width:w,height:h,data},model,strength,paper){
 if(!model?.map||!strength)return
 const {map,grid:g}=model
 const row=new Float32Array(g)
 for(let y=0;y<h;y++){
   const v=max(0,min(g-1,y*g/h-.5)),j=floor(v)
   for(let k=0;k<g;k++)row[k]=map[j*g+k]*(1-v+j)+map[min(g-1,j+1)*g+k]*(v-j)
   for(let x=0,i=y*w*4;x<w;x++,i+=4){
     const u=max(0,min(g-1,x*g/w-.5)),l=floor(u)
     const delta=(row[l]*(1-u+l)+row[min(g-1,l+1)]*(u-l))*strength
     const r=paper[0]-data[i],a=paper[1]-data[i+1],b=paper[2]-data[i+2]
     const correction=round(delta*(1-step(max(r,a,b)-min(r,a,b),3,9))*(1-step((r+a+b)/3,9,24)))
     data[i]+=correction;data[i+1]+=correction;data[i+2]+=correction
   }
 }
}

// Learn the direction of color casts as well as their magnitude. Only use
// quiet, near-white margin tiles. A colored wash in the middle of the page
// must not teach the profile to erase that color.
function marginVariation({width:w,height:h,data:a},white){
 const bins=Array.from({length:6},()=>[])
 const side=8
 for(let y=floor(h*.05);y+side<h*.95;y+=side)for(let x=floor(w*.05);x+side<w*.95;x+=side){
   if(x>w*.16&&x<w*.84&&y>h*.16&&y<h*.84)continue
   let r=0,g=0,b=0,sq=0,n=0
   for(let j=y;j<y+side;j++)for(let i=4*(j*w+x);i<4*(j*w+x+side);i+=4){
     if(a[i+3]<250)continue
     const dr=white[0]-a[i],dg=white[1]-a[i+1],db=white[2]-a[i+2]
     r+=dr;g+=dg;b+=db;sq+=((dr+dg+db)/3)**2;n++
   }
   if(n!==side*side)continue
   r/=n;g/=n;b/=n
   const tone=(r+g+b)/3
   if(tone>9||tone< -5||min(r,g,b)< -4||max(r,g,b)-min(r,g,b)>7||sq/n-tone*tone>12)continue
   const edges=[r-g,g-r,g-b,b-g,b-r,r-b]
   edges.forEach((v,k)=>bins[k].push(v))
 }
 if(bins[0].length<40)return null
 return bins.map(values=>max(0,values.sort((a,b)=>a-b)[floor(values.length*.98)]))
}

// A margin cast has to recur on this page in the same direction. Keep
// the normal rendering around pigment, including its soft outer transition.
function paperCast(thumb,white,learned){
 const local=marginVariation(thumb,white)
 if(!local)return null
 const limits=local.map((v,k)=>min(6.5,v+1.5,learned[k]+1.5))
 const peak=max(...limits)
 if(peak<=4.5)return null
 const axis=[[1,-1,0],[-1,1,0],[0,1,-1],[0,-1,1],[-1,0,1],[1,0,-1]][limits.indexOf(peak)]
 const {width:w,height:h,data:a}=thumb
 const radius=max(6,round(min(w,h)*.085))
 const dist=new Uint8Array(w*h).fill(255)
 for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){
   const i=y*w+x,j=i*4
   if(a[j+3]<250)continue
   // Average a neighborhood so an isolated grain cannot shield an
   // entire patch. Individual dark or colorful pixels remain protected.
   let r=0,g=0,b=0
   for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
     const k=j+4*(dy*w+dx)
     r+=a[k];g+=a[k+1];b+=a[k+2]
   }
   r=white[0]-r/25;g=white[1]-g/25;b=white[2]-b/25
   const color=max(r,g,b)-min(r,g,b)
   const along=r*axis[0]+g*axis[1]+b*axis[2]
   // Give a wash in the same hue a wider safety margin. An unrelated
   // color nearby should not leave a halo of scanner tint.
   if(color>8&&along>color*.48&&color*9>r+g+b)dist[i]=0
   else if(color>10||r+g+b>54)dist[i]=radius-5
 }
 // Two-pass distance to paint on the small preview, independent of scan dpi.
 for(let i=w;i<dist.length;i++)dist[i]=min(dist[i],1+min(dist[i-w],i%w?dist[i-1]:255))
 for(let i=dist.length-w-1;i>=0;i--)dist[i]=min(dist[i],1+min(dist[i+w],(i+1)%w?dist[i+1]:255))
 const weight=step(peak,4.5,5.5)
 for(let i=0;i<dist.length;i++)dist[i]=round(255*weight*step(dist[i],radius-2,radius+4))
 return {limits,axis,dist,w,h}
}

// Quantiles only. Never pass an image, coordinates or paper identifier to
// the optimizer. Give each drawing one vote regardless of size or coverage.
function artworkEvidence(thumb,white){
 const {data:a,width:w,height:h}=thumb
 const ink=[],paint=[],wash=[],paper=[]
 for(let y=floor(h*.07);y<h*.93;y+=2)for(let x=floor(w*.07);x<w*.93;x+=2){
   const j=4*(y*w+x)
   if(a[j+3]<250)continue
   const r=white[0]-a[j],g=white[1]-a[j+1],b=white[2]-a[j+2]
   const tone=(r+g+b)/3,peak=max(r,g,b),color=peak-min(r,g,b)
   if(tone>135&&color<30)ink.push(tone)
   if(color>24&&tone>20)paint.push(peak)
   if(color>=5&&color<14&&tone>=3&&tone<24)wash.push(color)
   if(tone>=0&&tone<8&&color<5)paper.push(color)
 }
 function stats(values){
   if(values.length<max(32,w*h*.00025))return null
   values.sort((a,b)=>a-b)
   return [.2,.5,.9,.98].map(q=>values[floor(q*values.length)])
 }
 return {ink:stats(ink),paint:stats(paint),wash:stats(wash),paper:stats(paper)}
}

// Grow connected areas from definite pigment through progressively fainter
// pixels of the same hue. Operate on the small preview, never a full-size
// label map. Only relax grain removal where there is continuous evidence.
function pigmentAxis(r,g,b,c){
 return c===r-g?1:c===g-r?2:c===g-b?3:c===b-g?4:c===b-r?5:6
}
function washSupport({width:w,height:h,data:a},white,variation){
 const n=w*h,queue=new Uint32Array(n),axis=new Uint8Array(n),support=new Uint8Array(n)
 let end=0
 for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
   const i=y*w+x
   if(a[i*4+3]<250)continue
   let r=0,g=0,b=0
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
     const j=(i+dy*w+dx)*4
     r+=a[j];g+=a[j+1];b+=a[j+2]
   }
   r=white[0]-r/9;g=white[1]-g/9;b=white[2]-b/9
   const c=max(r,g,b)-min(r,g,b)
   if(c<3||r+g+b<3||r+g+b>330)continue
   const k=pigmentAxis(r,g,b,c)-1
   const floorColor=max(3,(variation?.[k]||0)+1)
   if(c<=floorColor)continue
   axis[i]=k+1
   support[i]=round(255*step(c,floorColor,floorColor+3))
   if(c>=13){queue[end++]=i;axis[i]|=128}
 }
 function grow(i,key){
   if(axis[i]===key){axis[i]|=128;queue[end++]=i}
 }
 for(let j=0;j<end;j++){
   const i=queue[j],key=axis[i]&127
   grow(i-1,key);grow(i+1,key);grow(i-w,key);grow(i+w,key)
 }
 for(let i=0;i<n;i++){
   if(axis[i]<128)support[i]=0
   axis[i]&=127
 }
 return {w,h,support,axis}
}

// Estimate spatial tint separately from the brightness map in scanModel.
// In areas without enough unpainted paper, retain the global white point.
function localPaperTint({width:w,height:h,data:a},paper){
 const N=10,cells=Array.from({length:N*N},()=>[[],[],[]])
 for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){
   const j=4*(y*w+x)
   if(a[j+3]<250)continue
   const r=paper[0]-a[j],g=paper[1]-a[j+1],b=paper[2]-a[j+2]
   if(max(r,g,b)>8||min(r,g,b)< -7||max(r,g,b)-min(r,g,b)>4)continue
   const c=cells[floor(y*N/h)*N+floor(x*N/w)]
   c[0].push(-r);c[1].push(-g);c[2].push(-b)
 }
 const map=new Float32Array(N*N*3)
 for(let i=0;i<cells.length;i++){
   const cell=cells[i],len=cell[0].length
   const weight=step(len*4*N*N/(w*h),.18,.55)
   if(!weight)continue
   const center=cell.map(ch=>ch.sort((a,b)=>a-b)[floor(len/2)])
   const shade=light(center)
   // Ignore quantization noise in nearly uniform regions.
   const confidence=step(span(center),1,3)
   for(let k=0;k<3;k++)map[i*3+k]=weight*confidence*max(-2,min(2,center[k]-shade))
 }
 return {map,N}
}
// Look for a recurring tint between bare paper and near-neutral ink.
// Measure the component along the paper tint only. Require agreement in
// several independent areas so one colored outline cannot set the balance.
function edgeBias({width:w,height:h,data:a},paper){
 const avg=light(paper),tint=paper.map(x=>x-avg)
 const norm=Math.hypot(...tint)
 if(norm<4)return null
 const axis=tint.map(x=>x/norm)
 const grid=4,bins=Array.from({length:grid*grid},()=>[])
 const radius=max(2,round(min(w,h)/380)),stride=max(1,floor(min(w,h)/900))
 const offsets=[radius*4,-radius*4,w*radius*4,-w*radius*4]
 const left=max(radius,floor(w*.06)),top=max(radius,floor(h*.06))
 const scale=paper.map(x=>(avg+14)/(x+14))
 for(let y=top;y<h-top;y+=stride)for(let x=left;x<w-left;x+=stride){
   const i=(y*w+x)*4
   const r=(paper[0]-a[i])*scale[0],g=(paper[1]-a[i+1])*scale[1],b=(paper[2]-a[i+2])*scale[2]
   const depth=(r+2*g+b)/4
   if(depth<20||depth>100||max(r,g,b)-min(r,g,b)>24)continue
   for(const off of offsets){
     const j=i+off,k=i-off
     const hi=max(a[j],a[j+1],a[j+2])
     if(hi>90||hi-min(a[j],a[j+1],a[j+2])>18)continue
     if(max(abs(a[k]-paper[0]),abs(a[k+1]-paper[1]),abs(a[k+2]-paper[2]))>10)continue
     const shift=(r-depth)*axis[0]+(g-depth)*axis[1]+(b-depth)*axis[2]
     bins[floor(y*grid/h)*grid+floor(x*grid/w)].push(shift)
     break
   }
 }
 const median=a=>a.sort((x,y)=>x-y)[floor(a.length/2)]
 const cells=bins.filter(b=>b.length>=24).map(median)
 if(cells.length<4)return null
 const shift=median(cells),spread=median(cells.map(x=>abs(x-shift)))
 // Do not amplify noisy or uncorroborated estimates.
 const confidence=step(shift,1,2.5)*(1-step(spread,1.5,4))
 if(!confidence)return null
 return axis.map(x=>x*min(shift,norm*.6,6)*confidence)
}
// Independently check whether the cast at ink edges also grows in
// faint paper shadows. Work on the source thumbnail, before cleanup.
function paperEvidence({width:w,height:h,data:a},paper,bias){
 const len=Math.hypot(...bias)
 const axis=bias.map(x=>x/len),cells=Array.from({length:16},()=>[[],[]])
 for(let y=floor(.05*h);y<.95*h;y+=2)for(let x=floor(.05*w);x<.95*w;x+=2){
   const i=(y*w+x)*4
   if(a[i+3]<250)continue
   const r=paper[0]-a[i],g=paper[1]-a[i+1],b=paper[2]-a[i+2]
   const d=(r+2*g+b)/4
   if(d< -3||d>8||max(r,g,b)-min(r,g,b)>7)continue
   if(d>1&&d<3)continue
   // Ignore samples bordering a darker mark or saturated color.
   if(i<4*w||i>=a.length-4*w)continue
   if(abs(a[i+1]-a[i+5])>6||abs(a[i+1]-a[i-3])>6||
      abs(a[i+1]-a[i+1+4*w])>6||abs(a[i+1]-a[i+1-4*w])>6)continue
   cells[floor(y*4/h)*4+floor(x*4/w)][d<=1?0:1].push((r-d)*axis[0]+(g-d)*axis[1]+(b-d)*axis[2])
 }
 const median=a=>a.sort((x,y)=>x-y)[floor(a.length/2)]
 // Compare locally, so a light gradient or one tinted corner cannot
 // qualify the whole sheet. Count each region at most once.
 const quadrants=new Set()
 let usable=0,votes=0
 cells.forEach(([bright,shade],i)=>{
   if(bright.length<64||shade.length<32)return
   usable++
   const dark=median(shade)
   if(dark<1||dark-median(bright)<.5)return
   votes++
   quadrants.add((i>>3)*2+((i%4)>>1))
 })
 if(votes<4||quadrants.size<3)return 0
 return step(votes/usable,.25,.5)*step(len,1.5,2.5)
}
// Model the cleaned pigment deficit as filtered reflected light. On the
// power branch of sRGB, normalizing a linear-light transmission to neutral
// paper scales the encoded deficit by (neutral + .055*255)/(paper + .055*255).
// This is an approximation after tone mapping. Fade out before deep shadows,
// and never change existing near-white pixels or the grain removal decision.
function adaptPigment(out,paper,local,strength=1,input=null,thumb=null){
 const {width:w,height:h,data:a}=out,{map,N}=local
 const row=new Float32Array(3*N),avg=light(paper)
 const raw=input?.data,top=max(...paper),range=top-min(...paper)
 const bias=raw&&edgeBias(input,paper)
 const support=bias&&thumb?paperEvidence(thumb,paper,bias):0
 const inkWeight=raw?strength*step(range,2,7):0
 for(let y=0;y<h;y++){
   const v=max(0,min(N-1,y*N/h-.5)),j=floor(v)
   for(let k=0;k<N*3;k++)row[k]=map[j*N*3+k]*(1-v+j)+map[min(N-1,j+1)*N*3+k]*(v-j)
   for(let x=0,i=y*w*4;x<w;x++,i+=4){
     const peak=255-min(a[i],a[i+1],a[i+2]),c=max(a[i],a[i+1],a[i+2])+peak-255
     // Opaque neutral ink hides the tint of the sheet. Subtracting the
     // paper color still leaves its complement in those strokes. Only
     // correct channels lifted by that tint, with evidence in the source.
     if(inkWeight&&peak>155&&c>0){
       const lo=min(raw[i],raw[i+1],raw[i+2]),hi=max(raw[i],raw[i+1],raw[i+2])
       const weight=inkWeight*step(peak,155,230)*(1-step(hi-lo,10,30))*(1-step(hi,96,140))
       if(weight){
         const base=255-peak
         for(let k=0;k<3;k++){
           // Discount a few levels of scanner noise, retaining real source hue.
           const hue=max(0,raw[i+k]-lo-4)*1.5
           const excess=max(0,a[i+k]-base-hue)
           const cast=min(excess,(top-paper[k])*peak/165)
           a[i+k]-=round(weight*cast)
         }
       }
     }
     if(peak<=24||peak>=210||c<=2)continue
     const f=strength*step(peak,24,48)*(1-step(peak,140,210))*step(c,2,12)
     // Anchor the brightest channel as the wash approaches paper white.
     // A uniform RGB offset otherwise turns a cast correction into a hue shift.
     let anchor=0,amount=0,strong=0,wide=0,blend=0
     if(bias&&peak<175){
       const high=255-peak+c
       let sum=0
       for(let k=0;k<3;k++){
         const weight=max(0,1-(high-a[i+k])/12)
         sum+=weight
         anchor+=weight*bias[k]
       }
       const reference=anchor/sum
       anchor=.5*reference*(1-step(peak-c,12,48))
       // Smoothly increase correction through midtones. Limit changes
       // in low-chroma areas and leave dark pen strokes alone.
       amount=1.2*step(peak,24,52)*(1-step(peak,125,175))*step(c,3,18)
         *step(max(raw[i],raw[i+1],raw[i+2]),96,135)
       if(support&&amount){
         wide=reference*(1-step(peak-c,20,100))
         strong=min(2.5,1.2+peak/100)*step(peak,24,64)*(1-step(peak,125,175))*step(c,3,18)
         blend=support*step(peak,36,64)*step(c,10,26)*step(max(raw[i],raw[i+1],raw[i+2]),96,135)
       }
     }
     const u=max(0,min(N-1,x*N/w-.5)),l=floor(u)
     for(let k=0;k<3;k++){
       const delta=(row[l*3+k]*(1-u+l)+row[min(N-1,l+1)*3+k]*(u-l))
       const depth=255-a[i+k]
       const ratio=max(.9,min(1.1,(avg+14)/(paper[k]+delta+14)))
       const corrected=(depth+delta)*ratio
       let offset=amount?(bias[k]-anchor)*amount:0
       if(blend){
         const limit=min(c*.2,peak*.15)
         offset+=blend*max(-limit,min(limit,(bias[k]-wide)*strong-offset))
       }
       a[i+k]=255-round(depth+f*(corrected-depth-offset))
     }
   }
 }
}
