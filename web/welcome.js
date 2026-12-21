/* Copyright 2026 Marcel Wichmann · SPDX-License-Identifier: GPL-3.0-only */
;(()=>{
 // Keep gaze independent of the blink and the page tilt.
 const pals=document.querySelectorAll('#start .paperPal')
 let pointer,frame
 function look(){
   frame=0
   if($('welcome').hidden)return
   for(const pal of pals){
     const box=pal.getBoundingClientRect()
     const x=pointer.clientX-box.left-box.width/2
     const y=pointer.clientY-box.top-box.height/2
     const distance=Math.hypot(x,y,85)
     pal.style.setProperty('--look-x',1.45*x/distance+'px')
     pal.style.setProperty('--look-y',1.05*y/distance+'px')
   }
 }
 function rest(){
   cancelAnimationFrame(frame)
   frame=pointer=null
   for(const pal of pals){
     pal.style.removeProperty('--look-x')
     pal.style.removeProperty('--look-y')
   }
 }
 function follow(event){
   if(event.pointerType!=='mouse'||reduceMotion.matches||$('welcome').hidden)return
   pointer=event
   if(!frame)frame=requestAnimationFrame(look)
 }
 document.addEventListener('pointermove',follow,{passive:true})
 document.documentElement.addEventListener('pointerleave',rest)
 window.addEventListener('blur',rest)
 reduceMotion.addEventListener('change',rest)

})()

async function openEditor(){
 try{
   if(typeof initDevelopment==='function')await initDevelopment()
   else if(!await restoreDraft()&&!generation)showEmptyEditor()
 }finally{document.documentElement.classList.remove('restoring')}
}
openEditor()
