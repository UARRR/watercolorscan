/* Copyright 2026 Marcel Wichmann · SPDX-License-Identifier: GPL-3.0-only */
// Existing locally saved profiles can still be used or removed.
$('calClose').onclick=()=>$('calibration').close()
function manageSavedProfiles(){
   const modal=$('calibration')
   if(!Object.keys(savedPapers).length){
     $('preset').querySelector('[value="manageSaved"]').remove()
     modal.close()
     return
   }
   if(!modal.open)modal.showModal()
   const note=text=>$('calMessage').textContent=text
   note('')
   const saved=$('calSaved')
   saved.replaceChildren()
   for(const [key,p] of Object.entries(savedPapers)){
     const row=document.createElement('div'),label=document.createElement('strong'),remove=document.createElement('button')
     row.className='calRow'
     label.textContent=p.name
     remove.textContent='Forget'
     remove.onclick=()=>{
       if($('preset').value===key||batch.some(i=>i!==current&&(i.state?.settings.paperPreset||i.paperPreset)===key)){
         note('Switch the artworks using this paper to another profile first.');return
       }
       if(!confirm('Forget “'+p.name+'” in this browser?'))return
       const remaining={...savedPapers}
       delete remaining[key]
       try{localStorage.setItem(paperStore,JSON.stringify(remaining))}
       catch{note('Couldn’t update saved profiles in this browser.');return}
       delete savedPapers[key]
       delete profiles[key]
       $('preset').querySelector('[value="'+key+'"]').remove()
       manageSavedProfiles()
     }
     row.append(label,remove)
     saved.append(row)
   }
}
