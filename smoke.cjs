// SPDX-License-Identifier: GPL-3.0-only
const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const origin=process.env.TEST_ORIGIN||'http://127.0.0.1:8080'
async function test(engine){
 const browser=await engine.launch()
 try{
  const p=await browser.newPage()
  const errors=[]
  p.on('dialog',d=>d.accept())
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>{
   if(/^https?:/.test(r.url())&&(new URL(r.url()).origin!==origin||r.method()!=='GET'))errors.push(r.url())
  })
  await p.goto(origin)
  await p.waitForSelector('#welcome:visible')
  assert.deepEqual(errors,[])
  const png=await p.evaluate(()=>{
   const c=document.createElement('canvas')
   c.width=640
   c.height=800
   const ctx=c.getContext('2d')
   ctx.fillStyle='#efece6'
   ctx.fillRect(0,0,640,800)
   const wash=ctx.createLinearGradient(100,0,540,0)
   wash.addColorStop(0,'#677793')
   wash.addColorStop(1,'#edeae6')
   ctx.fillStyle=wash
   ctx.fillRect(100,200,440,400)
   ctx.strokeRect(140,240,240,200)
   return c.toDataURL().split(',')[1]
  })
  await p.setInputFiles('#file',['one.png','two.png'].map(name=>({name,mimeType:'image/png',buffer:Buffer.from(png,'base64')})))
  await p.waitForSelector('#save:enabled')
  await p.evaluate(()=>selectItem(batch[1]))
  await p.waitForSelector('#save:enabled')
  await p.waitForFunction(()=>knownDraft?.selected===1)
  await p.reload()
  await p.waitForSelector('#save:enabled')
  assert.deepEqual(await p.evaluate(()=>[batch.length,current.label]),[2,'two'])
  // Use a clean scan as a reference. Check full-size pixels independently
  // of the provisional drag layer and the optional PNG compression pass.
  const ready=()=>p.waitForSelector('#save:enabled')
  const pixels=()=>p.evaluate(()=>{
   const c=$('right')
   const a=c.getContext('2d').getImageData(0,0,c.width,c.height).data
   return [a[0],a[1],a[2],...a.slice(4*(320*c.width+175),4*(320*c.width+175)+3)]
  })
  const before=await pixels()
  await p.click('#settings')
  await p.fill('#contrastVal','55')
  await p.press('#contrastVal','Enter')
  await ready()
  const after=await pixels()
  assert.deepEqual(after.slice(0,3),[255,255,255])
  assert.notDeepEqual(after,before)
  await p.click('#undoColor')
  await ready()
  assert.deepEqual(await pixels(),before)
  await p.click('#redoColor')
  await ready()
  assert.deepEqual(await pixels(),after)
  await p.click('#group-tone .eye')
  await ready()
  assert.deepEqual(await pixels(),before)
  await p.click('#group-tone .eye')
  await ready()
  await p.click('#applyLook')
  await p.waitForFunction(()=>batch[0].result)
  assert(await p.evaluate(async()=>{
    const decode=async blob=>{
      const im=await createImageBitmap(blob)
      const c=document.createElement('canvas')
      c.width=im.width;c.height=im.height
      const ctx=c.getContext('2d')
      ctx.drawImage(im,0,0)
      im.close()
      return ctx.getImageData(0,0,c.width,c.height).data
    }
    const a=await decode(await exportComposition())
    const b=await decode(await renderItem(batch[0],new AbortController().signal))
    return a.length===b.length&&a.every((v,i)=>v===b[i])
  }))
  await p.click('#settings')
  await p.click('#compare')
  assert(await p.isVisible('#split'))
  await p.click('#moveTool')
  assert(await p.isHidden('#split'))
  await p.keyboard.down('Space')
  assert(await p.isVisible('#comparison'))
  await p.keyboard.up('Space')
  assert(await p.isHidden('#comparison'))
  await p.click('#whiteout')
  await p.waitForSelector('#toolDock',{state:'hidden',timeout:2000})
  await p.click('#finishMarks')
  assert.equal(await p.getAttribute('#moveTool','aria-pressed'),'true')
  await p.click('#save')
  await p.click('#toNames')
  await p.click('#prepareExport')
  await p.waitForSelector('#exportReady')
  assert.equal(await p.locator('#fileSizes li').count(),2)
  await p.evaluate(()=>closeBatch())
  await p.click('#removeScan')
  await p.waitForFunction(()=>knownDraft?.items.length===1)
  await p.click('#removeScan')
  await p.waitForFunction(()=>!knownDraft)
  assert.equal(await p.evaluate(async()=>requestValue((await database()).transaction('session').objectStore('session').count())),0)
  await p.reload()
  await p.waitForSelector('#welcome:visible')
  assert.deepEqual(errors,[])
  console.log(engine.name(),'passed')
 }finally{await browser.close()}
}
;(async()=>{for(const engine of [chromium,webkit])await test(engine)})()
