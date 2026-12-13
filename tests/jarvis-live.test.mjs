import assert from 'node:assert/strict';
import test from 'node:test';
import {createJarvisLive,validateLiveIndex} from '../src/app/jarvis-live.mjs';

const sample = (second = 0) => ({
  schemaVersion:'agent-os-index-v1', sourceRoot:'Jarvis · Mini',
  generatedAt: new Date(2026,1,1,0,0,second).toISOString(),
  logs:[{logId:'t_f0000000'}], jarvisTasks:[{id:'t_f0000000',version:second}],
  agents:[{agentId:'JARVIS-001'}], skills:[], workflows:[], evaluations:[], runbooks:[],
});
function fixture(){
  const data={value:sample(),saved:null,count:0,watch:null,last:null};
  const handle={
    kind:'directory',name:'Jarvis-Live',queryPermission:async()=>data.denied?'prompt':'granted',
    async getFileHandle(name){
      assert.equal(name,'Jarvis-Agent-OS.json');
      return {getFile:async()=>({size:500,text:async()=>JSON.stringify(data.value)})};
    },
  };
  const browser=Object.assign(new EventTarget(),{
    FileSystemObserver:class {
      constructor(callback){this.callback=callback;}
      async observe(dir,options){assert.equal(dir,handle);assert.equal(options.recursive,false);data.watch=this.callback;}
      disconnect(){data.watch=null;}
    },
    async showDirectoryPicker(options){assert.equal(options.mode,'read');return handle;},
  });
  data.live=createJarvisLive({owner:'unit',browser,isActive:()=>true,current:()=>data.last,
    apply:index=>{data.count++;data.last=index;},status:state=>{data.state=state;},
    storage:async(op,value)=>{if(op==='put')data.saved=value;if(op==='delete')data.saved=null;return data.saved;}});
  return data;
}
const drain=()=>new Promise(resolve=>setImmediate(resolve));
test('live feed observes atomically replaced files, restores on restart and detaches on disconnect',async()=>{
  const f=fixture();await f.live.start();await f.live.connect();
  assert.equal(f.count,1);assert.equal(f.state,'watching');
  f.value=sample(2);f.watch([{type:'appeared'}]);f.watch([{type:'modified'}]);await drain();
  assert.equal(f.count,2);assert.equal(f.last.jarvisTasks[0].version,2);
  f.live.stop();assert.equal(f.watch,null);
  f.value=sample(3);await f.live.start();assert.equal(f.count,3);
  await f.live.disconnect();assert.equal(f.saved,null);assert.equal(f.watch,null);
});
test('malformed, stale, wrong-source updates preserve local data and do not block recovery',async()=>{
  const f=fixture();f.value=sample(3);await f.live.start();await f.live.connect();
  for(const entry of [sample(1),{}, {...sample(4),sourceRoot:'other'}]){
    f.value=entry;f.watch([]);await drain();assert.equal(f.count,1);
  }
  f.value=sample(5);f.watch([]);await drain();assert.equal(f.count,2);
  f.last={...sample(6),sourceRoot:'another'};f.value=sample(7);f.watch([]);await drain();
  assert.equal(f.count,2);assert.equal(f.watch,null);
});
test('queued reads stop at sign-out; a lost permission never prompts on load',async()=>{
  const f=fixture();await f.live.start();await f.live.connect();
  f.value=sample(5);f.watch([]);f.live.stop();await drain();assert.equal(f.count,1);
  f.denied=true;await f.live.start();assert.equal(f.state,'paused');assert.equal(f.watch,null);
});
test('no owner or missing browser APIs disables live access; no foreign logs',()=>{
  assert.equal(createJarvisLive({owner:'',browser:{}}),null);
  assert.equal(createJarvisLive({owner:'owner',browser:{}}),null);
  assert.throws(()=>validateLiveIndex({...sample(),jarvisTasks:[{id:'t_00000000'}]}));
});
