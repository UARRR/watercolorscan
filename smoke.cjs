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
