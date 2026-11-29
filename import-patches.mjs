import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {languages,translate,validateFeed,plainText,maxBytes} from './news-core.mjs';
import {importCodes} from './import-codes.mjs';
const root='https://support.deadbydaylight.com';
export async function importPatches(feed,{fetcher=fetch,translator=translate}={}) {
  validateFeed(feed);
  const response=await fetcher(root+'/api/v2/help_center/en-us/sections/6713961045524/articles.json?sort_by=created_at&sort_order=desc&per_page=10',{signal:AbortSignal.timeout(30000),redirect:'error'});
  if(!response.ok)throw Error('DBD API HTTP '+response.status);
  const data=await response.json();
  if(!Array.isArray(data.articles))throw Error('DBD API изменил формат');
  // First run imports the latest article only, avoiding an unexpected historical flood.
  const existing=feed.items.filter(item=>item.id.startsWith('dbd-'));
  const cutoff=existing.length ? Math.max(...existing.map(item=>Date.parse(item.published))) : 0;
  const articles=data.articles.filter(a=>!a.draft&&!a.title?.match(/\bPTB\b/i)&&Number.isFinite(Date.parse(a.created_at))).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
  const selected=existing.length ? articles.filter(a=>Date.parse(a.created_at)>=cutoff) : articles.slice(0,1);
  const next=structuredClone(feed);
  for(const article of selected.reverse()) {
    if(!Number.isSafeInteger(article.id)||typeof article.title!=='string'||typeof article.body!=='string')throw Error('Неверная статья DBD');
    const url=new URL(article.html_url);
    if(url.origin!==root||!url.pathname.startsWith('/hc/'))throw Error('Неверная ссылка DBD');
    const id='dbd-'+article.id;
    const full=plainText(article.body);
    let saved=next.items.find(item=>item.id===id);
    if(saved) {
      if(!saved.fullTranslations) saved.fullTranslations={en:full};
      continue;
    }
    const excerpt=Array.from(full).slice(0,350).join('')+(full.length>350?'…':'');
    next.items.unshift({id,type:'patch',published:article.created_at,titleEn:article.title,bodyEn:excerpt,titleRu:'',bodyRu:'',url:url.href,pinned:false,fullTranslations:{en:full},translations:{en:{title:article.title,body:excerpt}}});
  }
  for(const item of next.items.filter(item=>item.id.startsWith('dbd-')&&!item.officialTranslationsChecked)) {
    try {
      const translated=await fetcher(root+'/api/v2/help_center/articles/'+item.id.slice(4)+'/translations.json',{signal:AbortSignal.timeout(30000),redirect:'error'});
      if(!translated.ok)continue;
      const localized=await translated.json();
      if(!Array.isArray(localized.translations))continue;
      item.fullTranslations ||= {};
      for(const variant of localized.translations) {
        const lang=String(variant.locale||'').split('-')[0];
        if(!variant.draft&&languages.includes(lang)&&typeof variant.body==='string') {
          const body=plainText(variant.body);
          if(body.length<=100000)item.fullTranslations[lang]=body;
        }
      }
      item.officialTranslationsChecked=true;
    }catch{ /* Keep the English original and retry official translations next time. */ }
  }
  let limited=false;
  for(const item of next.items.filter(item=>item.id.startsWith('dbd-'))) {
    item.translations ||= {en:{title:item.titleEn,body:item.bodyEn}};
    for(const lang of languages) {
      if(item.translations[lang])continue;
      try {
        item.translations[lang]={title:plainText(await translator(item.titleEn,'en',lang)),body:plainText(await translator(item.bodyEn,'en',lang))};
        if(lang==='ru'){item.titleRu=item.translations.ru.title;item.bodyRu=item.translations.ru.body;}
      } catch(error) { console.warn('Translation '+lang+': '+error.message);limited=true;break; }
    }
    if(limited)break;
  }
  // Bound the public feed while retaining the latest entries, including manual posts.
  next.items.sort((a,b)=>Date.parse(b.published)-Date.parse(a.published));
  while(next.items.length>100 || Buffer.byteLength(JSON.stringify(next))>maxBytes) {
    const index=next.items.findLastIndex(item=>!item.pinned);
    if(index<0)throw Error('Лента заполнена закреплёнными публикациями');
    next.items.splice(index,1);
  }
  return {feed:validateFeed(next),limited};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const current=JSON.parse(await readFile(new URL('./feed.json',import.meta.url),'utf8'));
  const result=await importPatches(current);
  try { result.feed=await importCodes(result.feed); }
  catch(error) { console.warn('Code check failed; previous codes retained: '+error.message); }
  await writeFile(new URL('./feed.json',import.meta.url),JSON.stringify(result.feed,null,2)+'\n');
  console.log(result.limited?'Патчи импортированы; недостающие переводы будут повторены позже.':'Импорт и переводы завершены.');
}
