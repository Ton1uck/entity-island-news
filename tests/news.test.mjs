import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chunks,mergeItem,translate,validateFeed} from '../news-core.mjs';
import {importPatches} from '../import-patches.mjs';
import {createEditor} from '../editor-server.mjs';
const item={id:'manual-1',type:'news',published:'2026-11-29T10:00:00Z',titleRu:'Новость',bodyRu:'Текст'};
test('UTF8 chunks preserve paragraphs, emoji and maximum request size',()=>{
 const text=('Привет 👋 '.repeat(150))+'\nНовый абзац';const parts=chunks(text);
 assert.equal(parts.join(''),text);assert.ok(parts.every(part=>Buffer.byteLength(part)<=480));
});
test('merge preserves existing news and deduplicates retries',()=>{
 const next=mergeItem({version:1,items:[item]},{...item,id:'manual-2'});
 assert.deepEqual(next.items.map(x=>x.id),['manual-2','manual-1']);assert.equal(mergeItem(next,item).items.length,2);
 assert.throws(()=>validateFeed({version:1,items:[{...item,url:'file:///C:/secret'}]}));
});
test('translation quota failure is not accepted as translated text',async()=>{
 await assert.rejects(translate('Привет','ru','en',async()=>({ok:true,json:async()=>({responseStatus:403,responseData:{translatedText:'LIMIT'}})})),/лимит/);
});
const article={id:55705675383956,title:'10.3.0 Patch Notes',created_at:'2026-11-16T16:42:44Z',html_url:'https://support.deadbydaylight.com/hc/en-us/articles/55705675383956',body:'<p>New patch</p><p>Fixes</p>'};
const fetcher=async()=>({ok:true,json:async()=>({articles:[article]})});
test('official importer keeps manual posts, translates, and never duplicates',async()=>{
 const translator=async(text,source,lang)=>lang+':'+text;
 const first=await importPatches({version:1,items:[item]},{fetcher,translator});
 assert.equal(first.feed.items.length,2);assert.equal(first.feed.items[1].translations.fr.title,'fr:10.3.0 Patch Notes');
 const second=await importPatches(first.feed,{fetcher,translator});assert.equal(second.feed.items.length,2);
});
test('full patch preserves final paragraphs and official localized text',async()=>{
 const body='<p>Start</p><p>'+('Content '.repeat(1000))+'</p><p>Last fix</p>';
 const localizedFetcher=async url=>({ok:true,json:async()=>String(url).endsWith('/translations.json')?{translations:[{locale:'ja',draft:false,body:'<p>日本語</p>'}]}:{articles:[{...article,body}]}});
 const result=await importPatches({version:1,items:[]},{fetcher:localizedFetcher,translator:async text=>text});
 assert.ok(result.feed.items[0].fullTranslations.en.endsWith('Last fix'));
 assert.equal(result.feed.items[0].fullTranslations.ja,'日本語');assert.ok(result.feed.items[0].bodyEn.length<400);
});
test('import survives translation outage but source outage leaves input unchanged',async()=>{
 const original={version:1,items:[item]};
 const result=await importPatches(original,{fetcher,translator:async()=>{throw Error('quota');}});
 assert.equal(result.limited,true);assert.equal(result.feed.items[1].titleEn,'10.3.0 Patch Notes');assert.equal(original.items.length,1);
 await assert.rejects(importPatches(original,{fetcher:async()=>({ok:false,status:503})}));assert.equal(original.items.length,1);
});
test('local editor refuses foreign origins, tokens and oversized input; publishes with current SHA',async()=>{
 const calls=[];const server=createEditor({github:async(args,input)=>{calls.push({args,input});return input?{commit:{html_url:'https://github.com/example/commit/1'}}:{sha:'current-sha',content:Buffer.from(JSON.stringify({version:1,items:[item]})).toString('base64')};}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try {
  const base='http://127.0.0.1:'+server.address().port;
  const {token,languages}=await (await fetch(base+'/api/session')).json();
  const post=(body,origin=base,key=token)=>fetch(base+'/api/publish',{method:'POST',headers:{Origin:origin,'X-Editor-Token':key,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post({},'https://evil.example')).status,403);assert.equal((await post({},base,'wrong')).status,403);
  assert.equal((await post({padding:'x'.repeat(524289)})).status,413);
  const publication={...item,id:'new-1',translations:Object.fromEntries(languages.map(lang=>[lang,{title:'Hello',body:'Text'}]))};
  assert.equal((await post({item:publication})).status,200);
  const sent=JSON.parse(calls[1].input);assert.equal(sent.sha,'current-sha');assert.equal(JSON.parse(Buffer.from(sent.content,'base64').toString()).items[1].id,'manual-1');
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
