/* Copyright 2026 Marcel Wichmann · SPDX-License-Identifier: GPL-3.0-only */
// Integer, top-left source coordinates. Cropping is a view on the finished
// page. Never whiten a margin or run the color filter on a cropped image.
function suggestFrame({width:w,height:h,data:a}, paper){
 const full=[0,0,w,h]
 if(Math.min(w,h)<160)return {page:full,art:full,paint:full}
 let l=w,r=0,t=h,b=0
 for(let y=0;y<h;y++){
   for(let x=0,i=y*w*4;x<w;x++,i+=4){
     if(!a[i+3])continue
     if(x<l)l=x
     if(x>=r)r=x+1
     if(y<t)t=y
     if(y>=b)b=y+1
   }
 }
 if(r-l<100||b-t<100)return {page:full,art:full,paint:full}
 const W=r-l,H=b-t
 // A sheet may cast a gray shadow or expose a pale strip of scanner
 // backing. Compare with nearby paper along each normal so the decision
 // is independent of the chosen paper preset. Require a bright seam for
 // low-contrast backing, which otherwise resembles a light wash.
 function scannerStrip(n,length,index){
   const limit=Math.floor(n*.025),gap=Math.max(3,Math.ceil(n*.002))
   if(limit<gap+3)return 0
   const samples=[]
   for(let j=0;j<160;j++){
     const pos=Math.floor(length*(.03+.94*j/160))
     let sum=0
     for(let k=0;k<4;k++){
       const i=index(limit+k,pos)*4
       sum+=a[i]+a[i+1]+a[i+2]
     }
     if(sum/12>185)samples.push([pos,sum/12])
   }
   if(samples.length<144)return 0
   let shadow=false,seam=false,clear=0
   for(let d=0;d<limit;d++){
     let dark=0,dim=0,bright=0,blank=0
     for(const [pos,ref] of samples){
       const i=index(d,pos)*4
       if(a[i+3]<250)continue
       const R=a[i],G=a[i+1],B=a[i+2]
       if(Math.max(R,G,B)-Math.min(R,G,B)>18)continue
       const delta=ref-(R+G+B)/3
       if(delta>28)dark++
       if(delta>7)dim++
       if(delta< -9)bright++
       if(Math.abs(delta)<11)blank++
     }
     if(d===0){
       shadow=dark>=140
       if(!shadow&&dim<112)return 0
     }
     if(bright>=100)seam=true
     clear=(shadow||seam)&&blank>=130?clear+1:0
     if(clear>=gap){
       // A signature or brushstroke can fall between sample positions.
       // Veto cuts through ink or pigment, ignoring adjacent scanner corners.
       const corner=Math.ceil(length*.025)
       for(let j=corner;j<length-corner;j++){
         const i=index(d,j)*4
         const lo=Math.min(a[i],a[i+1],a[i+2])
         if(lo<145||Math.max(a[i],a[i+1],a[i+2])-lo>36)return 0
       }
       return d+1
     }
   }
   return 0
 }
 // Accept near-black strips only if continuous from the outer edge,
 // narrow, and followed by a band of paper. Ignore isolated dark strokes.
 function border(n,length,index,binding){
   let last=-1,black=0,clear=0
   const limit=Math.floor(n*.045)
   for(let d=0;d<limit;d++){
     let dark=0,shade=0,blank=0
     for(let j=0;j<160;j++){
       const i=index(d,Math.floor(length*(.08+.84*j/160)))*4
       const R=paper[0]-a[i],G=paper[1]-a[i+1],B=paper[2]-a[i+2]
       if(Math.max(a[i],a[i+1],a[i+2])<100)dark++
       if((R+G+B)>48)shade++
       if(Math.abs(R+G+B)<29 && Math.max(R,G,B)-Math.min(R,G,B)<10)blank++
     }
     if(dark>=155&&black===d)black++
     if(!binding&&!black)return scannerStrip(n,length,index)
     if((black||binding)&&shade>(binding?68:110)){last=d;clear=0}
     else if(last>=0&&blank>132)clear++
     else clear=0
     if(clear>=Math.max(4,Math.floor(n*.003))&&(black>=2||binding))return last+1+clear
   }
   return 0
 }

 const right=border(W,H,(d,j)=>(t+j)*w+r-1-d,false)
 const top=border(H,W,(d,j)=>(t+d)*w+l+j,false)
 const bottom=border(H,W,(d,j)=>(b-1-d)*w+l+j,false)
 const left=border(W,H,(d,j)=>(t+j)*w+l+d,l>0&&bottom>0)
 l+=left;r-=right;t+=top;b-=bottom
 const page=[l,t,r-l,b-t]
 // Use raw source signals, including light chromatic washes that could be
 // lost during whitening. Treat ink and saturated marks independently of surrounding washes.
 const tile=Math.max(4,Math.round(Math.min(W,H)/220))
 const cols=Math.ceil((r-l)/tile),rows=Math.ceil((b-t)/tile)
 let coreL=r,coreR=l,coreT=b,coreB=t
 const tiles=new Uint8Array(cols*rows),soft=new Uint8Array(cols*rows)
 // The wide crop stays available for inspection. Measure a separate
 // composition from connected paint, ink and coherent low-contrast washes.
 const evidence=new Uint8Array(tiles.length)
 const haze=new Uint8Array(tiles.length)
 let x0=r,x1=l,y0=b,y1=t
 // Spread the remainder across all tiles so a 1–2 pixel scanner fringe
 // cannot dominate a short final tile.
 for(let row=0;row<rows;row++){
   const y=t+Math.floor(row*(b-t)/rows),endY=t+Math.floor((row+1)*(b-t)/rows)
   for(let col=0;col<cols;col++){
     const x=l+Math.floor(col*(r-l)/cols),endX=l+Math.floor((col+1)*(r-l)/cols)
     let R=0,G=0,B=0,n=0,marks=0,ink=0,edgeInk=false
     for(let j=y;j<endY;j++){
       for(let i=4*(w*j+x);i<4*(w*j+endX);i+=4){
         if(!a[i+3])continue
         const dr=paper[0]-a[i],dg=paper[1]-a[i+1],db=paper[2]-a[i+2]
         if(dr+dg+db>320){
           ink++
           if(j===t||j===b-1||i===4*(w*j+l)||i===4*(w*j+r-1))edgeInk=true
         }
         R+=dr;G+=dg;B+=db;n++
         if(dr+dg+db>120||Math.max(dr,dg,db)-Math.min(dr,dg,db)>22)marks++
       }
     }
     if(!n)continue
     const edge=!col||!row||col===cols-1||row===rows-1
     const tone=(R+G+B)/(3*n),color=(Math.max(R,G,B)-Math.min(R,G,B))/n
     // A thin neutral scanner shadow at the page boundary is common.
     // Keep colored edge pigment and sharp ink, even in small islands.
     const strong=edgeInk||ink>=tile||color>12||tone>45
     const faint=color>4.5||(!edge&&tone>12)||marks>8
     const pigment=edgeInk||ink>=tile||color>16||tone>60
     const key=row*cols+col
     soft[key]=tone>2.5||color>2.5
     evidence[key]=edgeInk||ink>=tile||color>28?2:color>8?1:0
     haze[key]=color>2.5||tone>5
     const wash=edge&&color>8
     tiles[row*cols+col]=pigment||wash?3:strong?2:faint?1:0
   }
 }
 // Follow very faint tails from the outer paper inward. Require a
 // coherent strip reaching into the page, not just a discolored rim.
 function reaches(n,across,index){
   const depth=Math.max(4,Math.ceil(n*.035))
   let run=0
   for(let j=0;j<across;j++){
     let count=0
     for(let i=0;i<depth;i++)count+=soft[index(i,j)]
     run=count>=depth*.9?run+1:0
     if(run>=4)return true
   }
   return false
 }
 // Reject isolated texture noise. Linked faint tiles extend a wash right
 // through its pale outskirts. Disconnected marks are evaluated separately.
 const seeds=[]
 for(let start=0;start<tiles.length;start++){
   if(!tiles[start])continue
   let pigment=false,strong=false,xmin=cols,ymin=rows,xmax=0,ymax=0
   const queue=[]
   function visit(k){
     if(!tiles[k])return
     if(tiles[k]>=2)strong=true
     if(tiles[k]===3)pigment=true
     tiles[k]=0
     queue.push(k)
   }
   visit(start)
   for(let j=0;j<queue.length;j++){
     const k=queue[j],u=k%cols,v=Math.floor(k/cols)
     xmin=Math.min(xmin,u);xmax=Math.max(xmax,u)
     ymin=Math.min(ymin,v);ymax=Math.max(ymax,v)
     for(let dy=-1;dy<=1;dy++){
       if(u)visit(k+dy*cols-1)
       visit(k+dy*cols)
       if(u+1<cols)visit(k+dy*cols+1)
     }
   }
   const rim=(xmax<2||ymax<2||xmin>=cols-2||ymin>=rows-2)
   // Slender, neutral bands at a paper edge are often shadows. An
   // isolated stroke reaching the edge still counts, even at one pixel.
   const band=xmax<cols*.06||ymax<rows*.06||xmin>=cols*.94||ymin>=rows*.94
   const stroke=queue.some(k=>evidence[k]===2)
   const tinted=queue.some(k=>evidence[k])
   if(stroke||(!rim&&queue.length>=8&&(!band||tinted&&Math.min(xmax-xmin,ymax-ymin)>=3))){
     for(const k of queue)seeds.push(k)
   }
   if(!pigment&&rim)continue
   if(!strong&&queue.length<10)continue
   const X=l+Math.floor(xmin*(r-l)/cols),Y=t+Math.floor(ymin*(b-t)/rows)
   const R=l+Math.ceil((xmax+1)*(r-l)/cols),B=t+Math.ceil((ymax+1)*(b-t)/rows)
   x0=Math.min(x0,X);x1=Math.max(x1,R)
   y0=Math.min(y0,Y);y1=Math.max(y1,B)
   // Retain the old tighter measurement for regression comparisons.
   if(!rim&&queue.length>=15){
     coreL=Math.min(coreL,X);coreR=Math.max(coreR,R)
     coreT=Math.min(coreT,Y);coreB=Math.max(coreB,B)
   }
 }
 if(x1<=x0||y1<=y0)return {page,art:page,paint:page}
 if(reaches(cols,rows,(i,j)=>j*cols+i))x0=l
 if(reaches(cols,rows,(i,j)=>j*cols+cols-1-i))x1=r
 if(reaches(rows,cols,(i,j)=>i*cols+j))y0=t
 if(reaches(rows,cols,(i,j)=>(rows-1-i)*cols+j))y1=b
 const pad=Math.ceil(Math.min(W,H)*.04)
 function padded(x,y,right,bottom){
   const X=Math.max(l,x-pad),Y=Math.max(t,y-pad)
   return [X,Y,Math.min(r,right+pad)-X,Math.min(b,bottom+pad)-Y]
 }
 const art=padded(x0,y0,x1,y1)
 const tight=coreL<coreR?padded(coreL,coreT,coreR,coreB):art
 // Extend into pale gradients only where neighboring tiles support
 // them. Use raw data here, before whitening can erase a wash.
 // A soft, continuous neutral gradient can be only three levels away
 // from the paper. Require local agreement to avoid following random grain.
 for(let y=2;y<rows-2;y++)for(let x=2;x<cols-2;x++){
   const k=y*cols+x
   if(!soft[k]||haze[k])continue
   let solid=true
   for(let dy=-2;dy<=2&&solid;dy++){
     const start=k+dy*cols-2
     for(let j=start;j<start+5;j++)if(!soft[j]){solid=false;break}
   }
   if(solid)haze[k]=1
 }
 const included=new Uint8Array(tiles.length)
 for(const k of seeds)included[k]=1
 for(let i=0;i<seeds.length;i++){
   const k=seeds[i],u=k%cols
   for(const j of [u?k-1:-1,u+1<cols?k+1:-1,k-cols,k+cols]){
     if(!haze[j]||included[j])continue
     const x=j%cols
     const support=(x?haze[j-1]:0)+(x+1<cols?haze[j+1]:0)+(haze[j-cols]||0)+(haze[j+cols]||0)
     if(support<3)continue
     included[j]=1
     seeds.push(j)
   }
 }
 let X=cols,Y=rows,R=0,B=0
 for(const k of seeds){
   const u=k%cols,v=Math.floor(k/cols)
   X=Math.min(X,u);Y=Math.min(Y,v);R=Math.max(R,u+1);B=Math.max(B,v+1)
 }
 const guard=Math.ceil(Math.min(W,H)*.015)
 const L=Math.max(l,l+Math.floor(X*(r-l)/cols)-guard)
 const T=Math.max(t,t+Math.floor(Y*(b-t)/rows)-guard)
 const endX=Math.min(r,l+Math.ceil(R*(r-l)/cols)+guard)
 const endY=Math.min(b,t+Math.ceil(B*(b-t)/rows)+guard)
 // When a wash fades to the edge, the wider pass can still see the
 // final few tiles. Keep those weak tails even with zero extra space.
 const px=L-l<W*.04&&x0===l?l:L
 const py=T-t<H*.04&&y0===t?t:T
 const pr=r-endX<W*.04&&x1===r?r:endX
 const pb=b-endY<H*.04&&y1===b?b:endY
 const paint=seeds.length?[px,py,pr-px,pb-py]:art
 return {page,art,tight,paint}
}

// Measure visible weight after cleanup, before Whiteout or any manual edits.
function balanceFrame(frames,{data,width,height}){
 const [x,y,w,h]=frames.paint
 const step=Math.max(2,Math.round(Math.min(width,height)/240))
 const cols=Math.ceil(w/step),rows=Math.ceil(h/step)
 const weights=new Float32Array(cols*rows)
 const dark=new Uint8Array(weights.length)
 let total=0
 for(let v=0;v<rows;v++)for(let u=0;u<cols;u++){
   const endX=Math.min(w,(u+1)*step),endY=Math.min(h,(v+1)*step)
   let weight=0,ink=false
   for(let j=v*step;j<endY;j++){
     let k=((y+j)*width+x+u*step)*4
     for(let i=u*step;i<endX;i++,k+=4){
       const contrast=255-Math.min(data[k],data[k+1],data[k+2])
       if(contrast>5){
         weight+=Math.min(1,Math.sqrt((contrast-5)/80))
         if(Math.max(data[k],data[k+1],data[k+2])<110)ink=true
       }
     }
   }
   weight/=step*step
   if(weight<.035)continue
   weights[v*cols+u]=weight
   dark[v*cols+u]=ink
   total+=weight
 }
 // Link nearby strokes into words and panels. Ignore a small detached
 // mark only when there is substantial artwork elsewhere.
 if(total<300)return
 const seen=new Uint8Array(weights.length)
 const small=[]
 let left=cols,top=rows,right=0,bottom=0,mass=0,mx=0,my=0
 for(let i=0;i<weights.length;i++){
   if(!weights[i]||seen[i])continue
   const queue=[i]
   seen[i]=1
   let l=cols,t=rows,r=0,b=0,sum=0,sx=0,sy=0,inkTiles=0
   for(let j=0;j<queue.length;j++){
     const k=queue[j],u=k%cols,v=Math.floor(k/cols)
     l=Math.min(l,u);r=Math.max(r,u+1);t=Math.min(t,v);b=Math.max(b,v+1)
     sum+=weights[k];sx+=(u+.5)*weights[k];sy+=(v+.5)*weights[k]
     inkTiles+=dark[k]
     for(let q=Math.max(0,v-3);q<=Math.min(rows-1,v+3);q++){
       for(let n=q*cols+Math.max(0,u-3),end=q*cols+Math.min(cols-1,u+3);n<=end;n++){
         if(weights[n]&&!seen[n]){seen[n]=1;queue.push(n)}
       }
     }
   }
   // Keep ink flush with the top of the sheet (dates and signatures).
   // Only classify a detached note as disposable when there is also a
   // gutter above it. Measure against the page, not the tight paint box.
   const nearTop=y+t*step-(frames.page?.[1]??0)<=(b-t)*step
   const shortNote=!nearTop&&inkTiles>=4&&r-l>=2*(b-t)&&r-l<=34&&b-t<=10&&t<rows*.18
   const fringe=(l===0||r===cols)&&r-l===1&&inkTiles<queue.length*.1
   const speck=sum<total*.0006&&(fringe||Math.max(r-l,b-t)<34&&Math.min(r-l,b-t)<=8)
   if(sum<total*.009&&(shortNote||speck)){
     small.push([l,t,r,b])
     continue
   }
   left=Math.min(left,l);right=Math.max(right,r);top=Math.min(top,t);bottom=Math.max(bottom,b)
   mass+=sum;mx+=sx;my+=sy
 }
 if(mass<total*.94)return
 // Preserve nearby details and extend a safety border into the raw scan.
 // Discard islands only across a clear gutter, never erase individual pixels.
 let L=0,T=0,R=w,B=h
 for(const [l,t,r,b] of small){
   if(b+4<=top)T=Math.max(T,(b+1)*step)
   else if(t-4>=bottom)B=Math.min(B,(t-1)*step)
   else if(r+4<=left)L=Math.max(L,(r+1)*step)
   else if(l-4>=right)R=Math.min(R,(l-1)*step)
 }
 // Keep the original bounds on sides without separated outliers.
 if(L)L=Math.max(L,(left-5)*step)
 if(T)T=Math.max(T,(top-5)*step)
 if(R<w)R=Math.min(R,(right+5)*step)
 if(B<h)B=Math.min(B,(bottom+5)*step)
 // If an island overlaps the protected drawing, keep it whole. This
 // prevents clipping just a few digits off a date beside a speech bubble.
 for(const [l,t,r,b] of small){
   if(r*step<=L||l*step>=R||b*step<=T||t*step>=B)continue
   if(l*step<L)L=0
   if(t*step<T)T=0
   if(r*step>R)R=w
   if(b*step>B)B=h
 }
 frames.paint=[x+L,y+T,R-L,B-T]
 // Balance the silhouette with the center of the visible ink and washes.
 // Limiting the pull avoids an extreme shift toward a dark panel.
 function focus(a,b,mean){
   const middle=(a+b)/2,limit=.06*(b-a)
   return middle+Math.max(-limit,Math.min(limit,.55*(mean-middle)))
 }
 frames.center=[x+focus(left*step,right*step,mx*step/mass),y+focus(top*step,bottom*step,my*step/mass)]
}

if(typeof module!=='undefined')module.exports=Object.assign(suggestFrame,{balanceFrame})
