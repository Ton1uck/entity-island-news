import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {languages,translate,validateFeed,validateItem,mergeItem,maxBytes} from './news-core.mjs';
import {importPatches} from './import-patches.mjs';
import {importCodes} from './import-codes.mjs';
const endpoint = 'repos/Ton1uck/entity-island-news/contents/feed.json';
function gh(args, input) {
  return new Promise((resolve,reject)=>{
    const child = spawn(process.env.GH_PATH || 'gh',args,{windowsHide:true,stdio:['pipe','pipe','pipe']});
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    let output='',error=''; const timeout=setTimeout(()=>child.kill(),30000);
    child.stdout.on('data',chunk=>{output+=chunk;if(output.length>6000000)child.kill();});
    child.stderr.on('data',chunk=>{if(error.length<5000)error+=chunk;});
    child.on('error',()=>{clearTimeout(timeout);reject(Error('GitHub CLI не найден. Нужен установленный gh с авторизацией.'));});
    child.on('close',code=>{clearTimeout(timeout);if(code!==0)reject(Error('GitHub не принял запрос. Проверь gh auth status и доступ к репозиторию.'));else {try{resolve(JSON.parse(output));}catch{reject(Error('Неверный ответ GitHub'));}}});
    child.stdin.on('error',()=>{});child.stdin.end(input || '');
  });
}
export async function syncOfficial(github=gh,translator=translate) {
  const current=await github(['api',endpoint+'?ref=main']);
  const feed=validateFeed(JSON.parse(Buffer.from(current.content,'base64').toString('utf8')));
  const result=await importPatches(feed,{translator});
  try { result.feed=await importCodes(result.feed); }
  catch(error) { console.warn('Code check failed; previous codes retained: '+error.message); }
  if(JSON.stringify(result.feed)!==JSON.stringify(feed))await github(['api','--method','PUT',endpoint,'--input','-'],JSON.stringify({message:'Update official patches and translations',branch:'main',sha:current.sha,content:Buffer.from(JSON.stringify(result.feed,null,2)+'\n').toString('base64')}));
  return {limited:result.limited,count:result.feed.items.length};
}
export function createEditor({github=gh,translator=translate}={}) {
  const token=randomBytes(32).toString('hex'); let busy=false;
  return http.createServer(async(req,res)=>{
    const origin='http://127.0.0.1:'+res.socket.localPort;
    const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
    if(req.headers.host!==new URL(origin).host) return send(403,{error:'Недопустимый адрес'});
    try {
      if(req.method==='GET' && req.url==='/') {
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});
        return res.end(await readFile(new URL('./editor.html',import.meta.url)));
      }
      if(req.method==='GET' && req.url==='/editor.js') {res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});return res.end(await readFile(new URL('./editor.js',import.meta.url)));}
      if(req.method==='GET' && req.url==='/news-preview.js') {res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});return res.end(await readFile(new URL('./news-preview.js',import.meta.url)));}
      if(req.method==='GET' && req.url==='/api/session') return send(200,{token,languages});
      if(req.method!=='POST') return send(404,{error:'Не найдено'});
      if(req.headers.origin!==origin || req.headers['x-editor-token']!==token || !req.headers['content-type']?.startsWith('application/json')) return send(403,{error:'Доступ запрещён'});
      const buffers=[];let bytes=0;
      for await(const chunk of req){bytes+=chunk.length;if(bytes>maxBytes)return send(413,{error:'Слишком большой запрос'});buffers.push(chunk);}
      const data=JSON.parse(Buffer.concat(buffers).toString('utf8'));
      if(busy)return send(409,{error:'Дождись завершения предыдущего действия'});
      busy=true;
      try {
        if(req.url==='/api/sync') return send(200,await syncOfficial(github,translator));
        if(req.url==='/api/translate') {
          if(!languages.includes(data.lang)||typeof data.title!=='string'||typeof data.body!=='string'||data.title.length>200||data.body.length>12000)throw Error('Неверный текст');
          return send(200,{title:await translator(data.title,'ru',data.lang),body:await translator(data.body,'ru',data.lang)});
        }
        if(req.url==='/api/publish') {
          const item=validateItem(data.item);
          if(languages.some(lang=>!item.translations?.[lang]?.title))throw Error('Сначала переведи новость на все языки');
          const current=await github(['api',endpoint+'?ref=main']);
          const feed=validateFeed(JSON.parse(Buffer.from(current.content,'base64').toString('utf8')));
          if(feed.items.some(old=>old.id===item.id))return send(200,{duplicate:true});
          const next=mergeItem(feed,item);
          const result=await github(['api','--method','PUT',endpoint,'--input','-'],JSON.stringify({message:'Publish news: '+item.id,branch:'main',sha:current.sha,content:Buffer.from(JSON.stringify(next,null,2)+'\n').toString('base64')}));
          return send(200,{url:result.commit?.html_url});
        }
        return send(404,{error:'Не найдено'});
      } finally {busy=false;}
    } catch(error) {send(400,{error:error.message});}
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  createEditor().listen(17388,'127.0.0.1',()=>console.log('Редактор: http://127.0.0.1:17388'));
  let syncing=false;
  async function refresh(){if(syncing)return;syncing=true;try{const result=await syncOfficial();console.log(result.limited?'Патчи обновлены, часть переводов ожидает квоты.':'Патчи и переводы обновлены.');}catch(error){console.warn(error.message);}finally{syncing=false;}}
  refresh();setInterval(refresh,60*60*1000).unref();
}
