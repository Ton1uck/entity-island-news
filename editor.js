const byId=id=>document.getElementById(id);
let token,translations={},translatedSource='',postId=crypto.randomUUID(),busy=false;
const fields=['type','ru','bodyRu','code','expires','url','pinned'];
function save(){localStorage.setItem('entity-news-draft',JSON.stringify({fields:Object.fromEntries(fields.map(id=>[id,byId(id).type==='checkbox'?byId(id).checked:byId(id).value])),translations,translatedSource,postId}));}
try{const draft=JSON.parse(localStorage.getItem('entity-news-draft'));if(draft){for(const id of fields)if(id in draft.fields){if(byId(id).type==='checkbox')byId(id).checked=draft.fields[id];else byId(id).value=draft.fields[id];}translations=draft.translations||{};translatedSource=draft.translatedSource||'';postId=draft.postId||postId;}}catch{}
for(const id of fields)byId(id).addEventListener('input',save);
async function api(path,data){const response=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-Editor-Token':token},body:JSON.stringify(data)});const result=await response.json();if(!response.ok)throw Error(result.error);return result;}
function decode(text){const parser=new DOMParser();return parser.parseFromString(text,'text/html').documentElement.textContent;}
byId('show').onclick=()=>{byId('preview').hidden=false;byId('preview').textContent=byId('ru').value+'\n\n'+byId('bodyRu').value+'\n\n'+byId('code').value;};
byId('form').onsubmit=async event=>{
  event.preventDefault();if(busy)return;busy=true;byId('publish').disabled=true;
  try{
    if(!token)throw Error('Запусти редактор через Открыть редактор.ps1');
    const title=byId('ru').value.trim(),body=byId('bodyRu').value.trim(),source=JSON.stringify([title,body]);
    if(byId('url').value.trim()){const url=new URL(byId('url').value.trim());if(url.protocol!=='https:'||url.username||url.password)throw Error('Используй HTTPS-ссылку без логина и пароля');}
    if(source!==translatedSource){translations={ru:{title,body}};translatedSource=source;save();}
    for(const lang of ['en','fr','pt','es','ar','zh','de','sr','ko','ja']){
      if(translations[lang])continue;
      byId('status').textContent='Перевод: '+lang+'… Уже готово '+Object.keys(translations).length+' из 11';
      const text=await api('translate',{title,body,lang});translations[lang]={title:decode(text.title),body:decode(text.body)};save();
    }
    byId('status').textContent='Публикация на GitHub…';
    const item={id:postId,type:byId('type').value,published:new Date().toISOString(),titleRu:title,bodyRu:body,titleEn:translations.en.title,bodyEn:translations.en.body,translations,code:byId('code').value.trim(),url:byId('url').value.trim(),pinned:byId('pinned').checked,expires:byId('expires').value?new Date(byId('expires').value).toISOString():''};
    await api('publish',{item});byId('status').textContent='Опубликовано! Новость появится в приложении при обновлении ленты.';
    byId('form').reset();translations={};translatedSource='';postId=crypto.randomUUID();save();
  }catch(error){byId('status').textContent=error.message+' Черновик сохранён, можно повторить.';save();}
  finally{busy=false;byId('publish').disabled=false;}
};
fetch('/api/session').then(r=>{if(!r.ok)throw Error();return r.json();}).then(data=>{token=data.token;byId('status').textContent='Готов к публикации. Черновик сохраняется автоматически.';}).catch(()=>{byId('status').textContent='Для публикации открой «Открыть редактор.ps1».';});
