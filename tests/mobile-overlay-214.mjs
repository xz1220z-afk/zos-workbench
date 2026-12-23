// Offline geometry test. Run with a local Playwright installation and browser.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = new URL('../',import.meta.url);
const index = await readFile(new URL('index.html',root),'utf8');
const sheets = Array.from(index.matchAll(/href="(assets\/[^"?]+\.css)/g), m=>m[1]);
const css = (await Promise.all(sheets.map(p=>readFile(new URL(p,root),'utf8')))).join('\n');
const browser = await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true});
let checked = 0;
try {
 const page = await browser.newPage({hasTouch:true,isMobile:true});
 await page.route('**/*',route=>route.abort());
 const panels = ['task-drawer','important-dates-drawer','agent-detail-drawer','decision-action-drawer',
   'intelligence-question-drawer','calendar-drawer calendar-editor-drawer','calendar-drawer calendar-delete-confirm',
   'calendar-drawer calendar-scope-dialog','modal','executiveDialog','studioLayoutDialog'];
 for(const [width,height,keyboard,offset] of [[320,640,310,0],[390,844,0,0],[844,390,177,45],[1024,768,340,0]]) {
   await page.setViewportSize({width,height});
   await page.setContent(`<meta name="viewport" content="width=device-width,initial-scale=1">
     <style>${css} * {animation:none!important;transition:none!important}
     html {font-size:20px;--keyboard-inset:${keyboard}px;--visible-height:${height-keyboard-offset}px}</style>
     <body class="zos-command"><div class="page active"></div><div id="bottomNav">导航</div></body>`);
   for(const panel of panels) {
     const result = await page.evaluate(panel=>{
       const page=document.querySelector('.page');
       const body='<header>核对资料</header><div style="height:1200px;flex-shrink:0"></div><footer><button>确认</button></footer>';
       page.innerHTML=panel==='modal' ? '<div id="modalOverlay" class="modal-overlay show"><div class="modal">'+body+'</div></div>'
         : panel.endsWith('Dialog') ? '<dialog id="'+panel+'">'+body+'</dialog>' : '<aside class="'+panel+'">'+body+'</aside>';
       const el=page.querySelector('aside,dialog,.modal');
       el.showModal?.();
       el.scrollTop=el.scrollHeight;
       const box=el.getBoundingClientRect();
       const action=el.querySelector('button').getBoundingClientRect();
       const hidden=getComputedStyle(document.querySelector('#bottomNav')).visibility==='hidden';
       el.close?.();
       page.innerHTML='';
       return {top:box.top,bottom:box.bottom,left:box.left,right:box.right,action:action.bottom,hidden,
         restored:getComputedStyle(document.querySelector('#bottomNav')).visibility!=='hidden'};
     },panel);
     assert.ok(result.top>=offset-1 && result.bottom<=height-keyboard+1 && result.left>=-1 && result.right<=width+1
       && result.action<=result.bottom+1 && result.action>result.top && result.hidden && result.restored,JSON.stringify({panel,width,result}));
     checked++;
   }
 }
 console.log('Verified mobile overlay layouts:',checked);
} finally {await browser.close();}
