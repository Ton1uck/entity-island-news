import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const cachePath=new URL('./translation-cache.json',import.meta.url);
let translationCache;
async function cachedTranslation(url,fetcher) {
  if(fetcher!==fetch)return fetcher(url,{signal:AbortSignal.timeout(20000),redirect:'error'});
  if(!translationCache){try{const raw=await readFile(cachePath,'utf8');translationCache=raw.length<=2000000?JSON.parse(raw):{};}catch{translationCache={};}}
  const key=createHash('sha256').update(url.href).digest('hex');
  if(translationCache[key])return {ok:true,json:async()=>({responseStatus:200,responseData:{translatedText:translationCache[key]}})};
  const response=await fetcher(url,{signal:AbortSignal.timeout(20000),redirect:'error'});
  if(!response.ok)return response;
  const data=await response.json();
  if(Number(data.responseStatus)===200 && !data.quotaFinished && typeof data.responseData?.translatedText==='string') {
    translationCache[key]=data.responseData.translatedText;
    while(Buffer.byteLength(JSON.stringify(translationCache))>1900000)delete translationCache[Object.keys(translationCache)[0]];
    await writeFile(cachePath,JSON.stringify(translationCache));
  }
  return {ok:true,json:async()=>data};
}
export const languages = ['ru','en','fr','pt','es','ar','zh','de','sr','ko','ja'];
export const maxBytes = 524288;
export function validateFeed(feed) {
  if (feed?.version !== 1 || !Array.isArray(feed.items) || feed.items.length > 100 || Buffer.byteLength(JSON.stringify(feed)) > maxBytes) throw Error('Неверный формат или размер ленты');
  for (const item of feed.items) validateItem(item);
  return feed;
}
export function validateItem(item) {
  if (!item || typeof item.id !== 'string' || !/^[\w-]{1,100}$/.test(item.id) || !['news','patch','code'].includes(item.type) || !Number.isFinite(Date.parse(item.published))) throw Error('Неверная публикация');
  for (const key of ['titleRu','titleEn','bodyRu','bodyEn','code','url']) if (item[key] != null && (typeof item[key] !== 'string' || item[key].length > 12000)) throw Error('Слишком длинное поле');
  if (item.expires && !Number.isFinite(Date.parse(item.expires))) throw Error('Неверный срок действия');
  if (item.url) { const url = new URL(item.url); if (url.protocol !== 'https:' || url.username || url.password) throw Error('Нужна HTTPS-ссылка'); }
  for (const [lang, text] of Object.entries(item.translations || {})) {
    if (!languages.includes(lang) || typeof text?.title !== 'string' || typeof text?.body !== 'string' || text.title.length > 500 || text.body.length > 12000) throw Error('Неверный перевод');
  }
  for (const [lang,text] of Object.entries(item.fullTranslations || {})) if(!languages.includes(lang)||typeof text!=='string'||text.length>100000)throw Error('Неверный полный текст');
  return item;
}
export function mergeItem(feed, item) {
  validateFeed(feed); validateItem(item);
  if (feed.items.some(old => old.id === item.id)) return feed;
  return validateFeed({version:1,items:[item,...feed.items]});
}
export function chunks(text) {
  const result = [];
  for (const paragraph of text.split('\n')) {
    let part = '';
    for (const char of paragraph) {
      if (Buffer.byteLength(part + char) > 480) { result.push(part); part = ''; }
      part += char;
    }
    result.push(part);
    result.push('\n');
  }
  result.pop();
  return result;
}
export async function translate(text, source, target, fetcher = fetch) {
  if (!text || source === target) return text;
  let output = '';
  for (const segment of chunks(text)) {
    if (!segment.trim()) { output += segment; continue; }
    const url = new URL('https://api.mymemory.translated.net/get');
    url.searchParams.set('q',segment); url.searchParams.set('langpair',source+'|'+(target === 'zh' ? 'zh-CN' : target));
    const response = await cachedTranslation(url,fetcher);
    if (!response.ok) throw Error('Сервис перевода недоступен: HTTP '+response.status);
    const data = await response.json();
    if (Number(data.responseStatus) !== 200 || data.quotaFinished || typeof data.responseData?.translatedText !== 'string') throw Error('Перевод остановлен: лимит MyMemory или ошибка сервиса. Черновик сохранён.');
    output += data.responseData.translatedText;
  }
  return output;
}
export function plainText(html) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'').replace(/<\/(?:p|div|h[1-6]|li)>|<br\s*\/?\s*>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/\n\s*\n/g,'\n').trim();
}
