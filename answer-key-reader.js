/* Local, non-AI blue-bubble answer-key reader.
 * Supports the five-panel (5 questions per panel, A-D columns) answer grid used
 * by the supplied MedQs PDF. If the geometry is not unambiguous it returns no
 * visual answers; the text answer-key parser remains the fallback.
 */
(function () {
  'use strict';
  const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  let pdfPromise;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!pdfPromise) pdfPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = PDFJS_URL;
      script.onload = () => { if (!window.pdfjsLib) reject(new Error('تعذر تحميل قارئ PDF المحلي.')); else { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; resolve(window.pdfjsLib); } };
      script.onerror = () => reject(new Error('تعذر تحميل مكتبة قراءة PDF. تحقق من الاتصال بالإنترنت.'));
      document.head.appendChild(script);
    });
    return pdfPromise;
  }
  function components(imageData, width, height) {
    const d = imageData.data, seen = new Uint8Array(width * height), found = [];
    const isBlue = (i) => { const r=d[i],g=d[i+1],b=d[i+2]; return b>125 && g>75 && b>r*1.35 && g>r*1.15 && b-g<105; };
    for (let y=0;y<height;y++) for(let x=0;x<width;x++) {
      const start=y*width+x, pi=start*4;
      if(seen[start] || !isBlue(pi)) continue;
      const stack=[start]; seen[start]=1; let minX=x,maxX=x,minY=y,maxY=y,count=0,sumX=0,sumY=0;
      while(stack.length){const p=stack.pop(),cx=p%width,cy=(p/width)|0;count++;sumX+=cx;sumY+=cy;minX=Math.min(minX,cx);maxX=Math.max(maxX,cx);minY=Math.min(minY,cy);maxY=Math.max(maxY,cy);
        for(let yy=Math.max(0,cy-1);yy<=Math.min(height-1,cy+1);yy++)for(let xx=Math.max(0,cx-1);xx<=Math.min(width-1,cx+1);xx++){const q=yy*width+xx;if(!seen[q]&&isBlue(q*4)){seen[q]=1;stack.push(q);}}
      }
      const w=maxX-minX+1,h=maxY-minY+1;
      if(count>500 && w>22 && h>22 && w/h>.72 && w/h<1.35) found.push({x:sumX/count/width,y:sumY/count/height,area:count,w:w/width,h:h/height});
    }
    return found;
  }
  async function detect(file) {
    const lib=await loadPdfJs();
    const pdf=await lib.getDocument({data:new Uint8Array(await file.arrayBuffer()),useWorkerFetch:false,isEvalSupported:false}).promise;
    let candidates=[];
    for(let n=1;n<=pdf.numPages;n++){
      const page=await pdf.getPage(n), viewport=page.getViewport({scale:1.8});
      const canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      await page.render({canvasContext:ctx,viewport}).promise;
      const marks=components(ctx.getImageData(0,0,canvas.width,canvas.height),canvas.width,canvas.height);
      if(marks.length>=20) candidates.push({page:n,marks});
      canvas.width=canvas.height=1;
    }
    if(!candidates.length) return {answers:{},message:'لم يتم العثور على صفحة مفتاح دوائر زرقاء واضحة؛ سيُستخدم مفتاح الإجابات النصي إن وُجد.'};
    candidates.sort((a,b)=>b.marks.length-a.marks.length);
    const {page,marks}=candidates[0];

    // Discover answer panels from the horizontal gaps between groups of four bubbles.
    // No fixed panel count or fixed row count is assumed. Ambiguous geometry fails closed.
    const xs=marks.map(m=>m.x).sort((a,b)=>a-b);
    const unique=[];
    for(const x of xs){const last=unique[unique.length-1];if(last&&Math.abs(x-last.mean)<.009){last.values.push(x);last.mean=last.values.reduce((a,b)=>a+b,0)/last.values.length;}else unique.push({mean:x,values:[x]});}
    if(unique.length<4)return {answers:{},message:'عدد مواضع الدوائر غير كافٍ لتحديد أعمدة الاختيارات الأربعة بثقة.'};
    const gaps=unique.slice(1).map((v,i)=>v.mean-unique[i].mean);
    const sortedGaps=[...gaps].sort((a,b)=>a-b);
    const within=sortedGaps[Math.floor((sortedGaps.length-1)*.65)]||.04;
    const splitAt=Math.max(.075,within*1.8);
    const xGroups=[];let current=[unique[0]];
    for(let i=1;i<unique.length;i++){if(unique[i].mean-unique[i-1].mean>splitAt){xGroups.push(current);current=[];}current.push(unique[i]);}xGroups.push(current);

    const panels=[];
    for(const group of xGroups){
      const gx0=group[0].mean-.025,gx1=group[group.length-1].mean+.025;
      const panelMarks=marks.filter(m=>m.x>=gx0&&m.x<=gx1);
      if(!panelMarks.length)continue;
      // Four answer columns must be represented by four separated bubble-center clusters.
      const centers=group.map(g=>g.mean);
      if(centers.length!==4)return {answers:{},message:'تعذر تحديد أعمدة A-D في أحد الجداول الأربعة بوضوح؛ لم نخمن الإجابات.'};
      const ys=panelMarks.map(m=>m.y).sort((a,b)=>a-b),rows=[];
      for(const y of ys){const last=rows[rows.length-1];if(last&&Math.abs(y-last.mean)<.012){last.values.push(y);last.mean=last.values.reduce((a,b)=>a+b,0)/last.values.length;}else rows.push({mean:y,values:[y]});}
      if(rows.length<1)continue;
      panels.push({x:centers.reduce((a,b)=>a+b,0)/4,y:rows[0].mean,centers,rows,marks:panelMarks});
    }
    if(!panels.length)return {answers:{},message:'لم يتم اكتشاف جداول إجابات واضحة.'};
    // Panels on the same horizontal band are read left-to-right; bands top-to-bottom.
    panels.sort((a,b)=>Math.abs(a.y-b.y)>.035?a.y-b.y:a.x-b.x);
    const answers={};let questionNumber=1;
    for(const panel of panels){
      for(const row of panel.rows){
        const rowMarks=panel.marks.filter(m=>Math.abs(m.y-row.mean)<.012);
        if(rowMarks.length!==1)return {answers:{},message:'يوجد صف به أكثر من دائرة زرقاء أو لا توجد علامة وحيدة؛ لم نخمن الإجابة.'};
        const mark=rowMarks[0];
        const distances=panel.centers.map((x,j)=>({j,dist:Math.abs(mark.x-x)})).sort((a,b)=>a.dist-b.dist);
        if(!distances[0]||distances[0].dist>.018||(distances[1]&&distances[1].dist-distances[0].dist<.012))return {answers:{},message:'موضع إحدى الدوائر لا يطابق أعمدة A-D بوضوح؛ لم نخمن الإجابة.'};
        answers[String(questionNumber++)]='ABCD'[distances[0].j];
      }
    }
    if(questionNumber<=1)return {answers:{},message:'لم يتم العثور على صفوف إجابات.'};
    return {answers,message:`تم التعرف على ${questionNumber-1} إجابة من ${panels.length} جدول/جداول في الصفحة ${page}، بصفوف متغيرة.`};
  }
  window.MedQAnswerKeyReader={detect};
})();
