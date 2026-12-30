// SPDX-License-Identifier: GPL-3.0-only
// Run against the local editor on port 8080. The only test artwork is generated in memory.
import {chromium,webkit} from 'playwright'
import assert from 'node:assert/strict'
const url=(process.env.TEST_ORIGIN||'http://127.0.0.1:8080')+'/'
for(const engine of [chromium,webkit]){
 const browser=await engine.launch()
 try{
  const p=await browser.newPage({viewport:{width:1080,height:890},reducedMotion:'reduce',hasTouch:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto(url)
  const png=await p.evaluate(()=>{
   const c=document.createElement('canvas')
   c.width=600;c.height=800
   const ctx=c.getContext('2d')
   ctx.fillStyle='white';ctx.fillRect(0,0,600,800)
   ctx.fillStyle='#fe4529';ctx.fillRect(80,100,140,170)
   ctx.fillStyle='#275add';ctx.fillRect(360,100,140,170)
   ctx.fillStyle='#091418';ctx.fillRect(100,560,400,120)
   return c.toDataURL().split(',')[1]
  })
  await p.setInputFiles('#file',{name:'paint.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
  await p.waitForSelector('#rearrange:enabled')
  const open=async()=>{
   await p.click('#rearrange')
   await p.waitForSelector('#arrangeOverlay:visible')
  }
  const done=()=>p.click('#finishMarks')
  async function drag(...points){
   const [x,y,w,h]=await p.evaluate(()=>sourceBox())
   const b=await p.locator('#sheet').boundingBox()
   const go=([i,j],steps=1)=>p.mouse.move(b.x+(i-x)*b.width/w,b.y+(j-y)*b.height/h,{steps})
   await go(points.shift());await p.mouse.down()
   for(const pt of points)await go(pt,5)
   await p.mouse.up()
  }
  const colors=()=>p.evaluate(()=>{
   const c=document.createElement('canvas')
   c.width=600;c.height=800
   drawComposition(c,$('right'),[0,0,600,800],1,null)
   const rgb=(x,y)=>Array.from(c.getContext('2d').getImageData(x,y,1,1).data.slice(0,3))
   return [rgb(150,180),rgb(430,180),rgb(430,380),rgb(410,180),rgb(410,380)]
  })
  const [red,blue,white]=await colors()
  assert(red[0]>red[2]&&blue[2]>blue[0])
  // A diagonal lasso passes over ink removed by a previous cut or Whiteout.
  // The destination is white, so even one tinted pixel is a regression.
  const stray=await p.evaluate(async()=>{
    const image=document.createElement('canvas')
    image.width=600;image.height=500
    const c=image.getContext('2d')
    c.fillStyle='white';c.fillRect(0,0,600,500)
    c.fillStyle='black';c.fillRect(70,80,100,100)
    c.fillStyle='#ffa090';c.fillRect(70,180,100,100)
    const mask=[0,0,600,500]
    const first={id:1,mask,loop:[[30,32],[215,40],[200,320],[24,327]]}
    const cut={id:3,mask,loop:[[103,44],[270,40],[258,303],[128,300],[82,199]]}
    const move={move:3,matrix:[1,0,0,1,320,100]}
    const counts=[]
    for(const history of [[first,{move:1,matrix:[1,0,0,1,210,0]}],[first,[55,65,135,230]],[[55,65,135,230]]]){
      const out=document.createElement('canvas')
      out.width=600;out.height=500
      drawComposition(out,image,mask,1,null,[...history,{...cut},{...move}])
      const saved=await createImageBitmap(await new Promise(resolve=>out.toBlob(resolve)))
      const ctx=out.getContext('2d')
      ctx.clearRect(0,0,600,500)
      ctx.drawImage(saved,0,0)
      saved.close()
      const pixels=ctx.getImageData(390,100,210,370).data
      counts.push(pixels.reduce((n,v)=>n+(v!==255),0))
    }
    return counts
  })
  assert.deepEqual(stray,[0,0,0])
  // Repeated transformations always sample the same original fragments.
  assert(await p.evaluate(()=>{
    const image=document.createElement('canvas')
    image.width=600;image.height=800
    const c=image.getContext('2d')
    const gradient=c.createLinearGradient(0,0,600,0)
    gradient.addColorStop(0,'#ffffff');gradient.addColorStop(1,'#e7f5fe')
    c.fillStyle=gradient;c.fillRect(0,0,600,800)
    const cut={id:1,mask:[0,0,600,800],loop:[[80,80],[220,80],[220,280],[80,280]]}
    const move={move:1,matrix:[1,0,0,1,100,30]}
    function pixels(ops){
      const out=document.createElement('canvas')
      out.width=600;out.height=800
      drawComposition(out,image,[0,0,600,800],1,null,ops)
      return out.getContext('2d').getImageData(0,0,600,800).data
    }
    const a=pixels([cut,move])
    const b=pixels([cut,...Array.from({length:20},(_,i)=>({move:1,matrix:[0,.25,-.25,0,120+i,50]})),{...move}])
    return a.every((v,i)=>v===b[i])&&a[4*(150*600+200)]===c.getImageData(100,120,1,1).data[0]
  }))
  await open()
  // The final sample can cross the start between frames. Simulate a
  // batched move, capture loss and a release followed by immediate hover.
  for(const missedUp of [false,true]){
    assert(await p.evaluate(missedUp=>{
      const el=$('arrangeOverlay'),rect=$('sheet').getBoundingClientRect()
      const [x,y,w,h]=sourceBox()
      const pos=(i,j)=>({clientX:rect.left+(i-x)*rect.width/w,clientY:rect.top+(j-y)*rect.height/h})
      const event=(type,i,j,buttons)=>new PointerEvent(type,{
        ...pos(i,j),pointerId:91,pointerType:'mouse',isPrimary:true,buttons,bubbles:true
      })
      el.setPointerCapture=()=>{}
      try{
        el.dispatchEvent(event('pointerdown',60,80,1))
        const move=event('pointermove',60,290,1)
        Object.defineProperty(move,'getCoalescedEvents',{value:()=>[pos(240,80),pos(240,290)]})
        el.dispatchEvent(move)
        el.dispatchEvent(event('lostpointercapture',60,290,1))
        document.dispatchEvent(event(missedUp?'pointermove':'pointerup',60,60,missedUp?1:0))
        document.dispatchEvent(event('pointermove',480,480,0))
        el.dispatchEvent(event('lostpointercapture',480,480,0))
        return !arrange.busy&&marks.length===1&&marks[0].loop.length===4
      }finally{delete el.setPointerCapture}
    },missedUp))
    await drag([150,180],[430,180])
    assert.deepEqual((await colors()).slice(0,2),[white,red])
    await p.click('#undoMark')
    await p.click('#undoMark')
  }
  await p.emulateMedia({reducedMotion:'no-preference'})
  await drag([60,80],[240,80],[230,610],[90,640],[60,80])
  const offset=()=>getComputedStyle(document.querySelector('#lassoOutline use')).strokeDashoffset
  const initial=await p.evaluate(offset)
  await p.waitForFunction(value=>getComputedStyle(document.querySelector('#lassoOutline use')).strokeDashoffset!==value,initial,{timeout:2000})
  await p.click('#undoMark')
  await p.waitForSelector('#lassoPath[d]',{state:'detached'})
  await p.emulateMedia({reducedMotion:'reduce'})
  // Nudge in page coordinates. Shift toggles the snap even mid-drag.
  await drag([60,80],[240,80],[240,290],[60,290],[60,80])
  await p.keyboard.press('ArrowRight')
  await p.keyboard.press('Shift+ArrowUp')
  assert.deepEqual(await p.evaluate(()=>marks.at(-1).matrix.slice(4)),[1,-10])
  const [handle,end]=await p.evaluate(()=>{
    const [x,y,w,h]=sourceBox(),b=sheet.getBoundingClientRect()
    const cx=b.left+(151-x)*b.width/w,cy=b.top+(175-y)*b.height/h
    const radius=105*b.height/h+32
    return [[cx,cy-radius],[cx+radius,cy-radius*.065]]
  })
  await p.mouse.move(...handle)
  await p.mouse.down()
  await p.mouse.move(...end)
  await p.waitForFunction(()=>/^8[4-8]°$/.test($('arrangeHint').textContent),null,{timeout:2000})
  await p.keyboard.down('Shift')
  await p.waitForFunction(()=>$('arrangeHint').textContent==='90°',null,{timeout:2000})
  await p.keyboard.up('Shift')
  await p.waitForFunction(()=>/^8[4-8]°$/.test($('arrangeHint').textContent),null,{timeout:2000})
  await p.keyboard.down('Shift')
  await p.mouse.up()
  await p.keyboard.up('Shift')
  assert(await p.evaluate(()=>Math.abs(marks.at(-1).matrix[0])<1e-6))
  await p.keyboard.press('Escape')
  assert(await p.evaluate(()=>arrange.active&&!marks.length&&undone.length===1))
  assert.deepEqual((await colors()).slice(0,2),[red,blue])
  // Finishing near the start can include a tiny crossed loop or retrace.
  // The actual pointer path must still make one selectable, movable piece.
  for(const tail of [
    [[240,180]], [[239,177]], [[242,183],[238,177],[241,180],[239,175],[236,174],[242,183]]
  ]){
    const ring=Array.from({length:33},(_,i)=>{
      const a=i*2*Math.PI/33
      return [Math.round(150+90*Math.cos(a)),Math.round(180+110*Math.sin(a))]
    })
    await drag(...ring,...tail)
    assert(await p.evaluate(()=>{
      const cut=marks.at(-1)
      if(!cut?.loop)return false
      const first=cut.loop[0],last=cut.loop.at(-1)
      return arrange.scene(marks).pieces.at(-1).shape.length===1&&
        Math.hypot(first[0]-last[0],first[1]-last[1])>5
    }))
    await drag([150,180],[430,180])
    assert.deepEqual((await colors()).slice(0,2),[white,red])
    await p.click('#undoMark')
    await p.click('#undoMark')
  }
  await drag([60,80],[240,80],[240,290],[60,290],[60,80])
  await drag([150,180],[430,180])
  assert.deepEqual((await colors()).slice(0,2),[white,red])
  // A click outside sets the selection without leaving the tool or
  // creating an undo step. Dragging inside that area now starts a lasso.
  await drag([305,360])
  assert(await p.evaluate(()=>arrange.active&&marks.length===2))
  await drag([390,140],[470,140],[470,220],[390,220],[390,140])
  await drag([430,180],[430,380])
  await p.keyboard.press('Escape')
  assert(await p.evaluate(()=>arrange.active&&marks.length===2))
  assert.deepEqual((await colors()).slice(0,3),[white,red,white])
  await drag([430,180])
  assert.equal(await p.evaluate(()=>marks.length),2)
  await drag([390,140],[470,140],[470,220],[390,220],[390,140])
  assert(await p.evaluate(()=>!!marks.at(-1).loop))
  await drag([430,180],[430,380])
  assert.deepEqual(await colors(),[white,blue,red,blue,red])
  await p.click('#undoMark')
  assert.deepEqual((await colors()).slice(1,3),[red,white])
  await p.click('#redoMark')
  await done()
  await p.click('#whiteout')
  await drag([400,370],[419,390])
  await done()
  await open()
  // Done committed the earlier cutout. Pick up its Whiteout with a new loop.
  await drag([390,340],[470,340],[470,420],[390,420],[390,340])
  assert(await p.evaluate(()=>!!marks.at(-1).loop))
  await drag([430,380],[430,180])
  assert.deepEqual(await colors(),[white,red,white,white,white])
  await drag([430,180],[430,380])
  await drag([470,420],[510,460])
  const scale=await p.evaluate(()=>arrange.scene(marks).pieces.at(-1).m.a)
  assert(Math.abs(scale-1.5)<.05)
  const rotation=await p.evaluate(()=>32*sourceBox()[2]/sheet.getBoundingClientRect().width)
  await drag([450,340-rotation],[510+rotation,400])
  assert(Math.abs(await p.evaluate(()=>arrange.scene(marks).pieces.at(-1).m.b)-1.5)<.08)
  await drag([450,400],[700,400])
  assert(await p.isHidden('#fitView'))
  await done()
  await open()
  assert(await p.evaluate(()=>viewZoom<1))
  await done()
  const count=await p.evaluate(()=>marks.length)
  await p.waitForFunction(n=>knownDraft?.items[0].state?.marks.length===n,count)
  await p.reload()
  await p.waitForSelector('#save:enabled')
  assert.equal(await p.evaluate(()=>marks.length),count)
  assert(await p.evaluate(async()=>{
    const first=await exportComposition(0)
    const second=await renderEdited(cleaned,editState(),0)
    const a=new Uint8Array(await first.arrayBuffer()),b=new Uint8Array(await second.arrayBuffer())
    return a.length===b.length&&a.every((v,i)=>v===b[i])
  }))
  await p.setViewportSize({width:375,height:812})
  await open()
  assert(await p.evaluate(()=>$('canvasTools').offsetWidth<=innerWidth))
  const touch=await p.evaluate(()=>{
    const r=sheet.getBoundingClientRect(),[x,y,w,h]=sourceBox()
    return [r.left+(360-x)*r.width/w,r.top+(119-y)*r.height/h]
  })
  await p.evaluate(([clientX,clientY])=>{
    // A touch drag over a committed piece starts a lasso immediately.
    const el=$('arrangeOverlay')
    const down=new PointerEvent('pointerdown',{clientX,clientY,pointerId:22,isPrimary:true,pointerType:'touch'})
    el.setPointerCapture=()=>{}
    el.dispatchEvent(down)
  },touch)
  await p.evaluate(([x,y])=>{
    const el=$('arrangeOverlay')
    for(const [a,b] of [[22,0],[22,25],[0,25],[0,0]])
      el.dispatchEvent(new PointerEvent('pointermove',{clientX:x+a,clientY:y+b,pointerId:22,pointerType:'touch'}))
    el.dispatchEvent(new PointerEvent('pointerup',{clientX:x,clientY:y,pointerId:22,pointerType:'touch'}))
    delete el.setPointerCapture
  },touch)
  assert.equal(await p.evaluate(()=>marks.length),count+1)
  assert(await p.evaluate(()=>!!marks.at(-1).loop))
  await p.touchscreen.tap(Math.round(touch[0]-50),Math.round(touch[1]+90))
  await p.waitForFunction(()=>$('arrangeHint').textContent.startsWith('Draw a loop'))
  assert(await p.evaluate(()=>arrange.active))
  assert.deepEqual(errors,[])
  console.log(engine.name(),'Rearrange passed')
 }finally{await browser.close()}
}
