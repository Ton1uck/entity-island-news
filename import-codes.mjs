import {validateFeed,plainText} from './news-core.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const runFile = promisify(execFile);
const dexerto = 'https://www.dexerto.com/dead-by-daylight/how-to-redeem-dead-by-deadlight-codes-1664016/';

export function parseDexerto(html) {
  const table = [...html.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)]
    .map(match => match[0]).find(table => /Expiry Date/i.test(table) && /Reward/i.test(table));
  if (!table) throw Error('Dexerto changed table format');
  const rows = [...table.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)];
  const codes = [];
  for (const [row] of rows) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(match => match[1]);
    if (!cells.length) continue;
    const code = plainText(cells[0].match(/<strong[^>]*>([\s\S]*?)<\/strong>/i)?.[1] || '').trim();
    const title = plainText(cells[1] || '').trim();
    const expires = Date.parse(plainText(cells[2] || '').trim());
    if (!/^[a-z0-9_-]{1,100}$/i.test(code) || !title || !Number.isFinite(expires)) throw Error('Invalid Dexerto row');
    // A date without a time is treated conservatively as midnight UTC.
    codes.push({code,title,expired:false,expires_at:new Date(expires).toISOString()});
  }
  if (!codes.length) throw Error('Empty Dexerto table');
  return codes;
}

export function parseCodes(html) {
  const match = html.match(/streamController.enqueue\(("(?:[^"\\]|\\.)*")\)/);
  if (!match) throw Error('NightLight changed page format');
  const values = JSON.parse(JSON.parse(match[1]));
  const codes = values.filter(value => value && !Array.isArray(value) && typeof value === 'object')
    .map(value => Object.fromEntries(Object.entries(value).map(([key, index]) =>
      [values[Number(key.slice(1))], index < 0 ? null : values[index]])))
    .filter(value => typeof value.code === 'string' && typeof value.expired === 'boolean');
  if (codes.length < 10 || !codes.some(code => !code.expired)) throw Error('NightLight incomplete response');
  return codes;
}

export async function importCodes(feed, {fetcher, now = new Date()} = {}) {
  if (!fetcher) {
    fetcher = async (url) => {
      const {stdout} = await runFile('curl', ['--fail','--location','--silent','--show-error','--max-time','30',url],
        {windowsHide:true,maxBuffer:2 * 1024 * 1024});
      return {ok:true,text:async()=>stdout};
    };
  }
  let codes;
  let source = 'NightLight';
  let sourceUrl = 'https://nightlight.gg/codes';
  try {
    const response = await fetcher(sourceUrl, {signal:AbortSignal.timeout(30000)});
    if (!response.ok) throw Error('NightLight HTTP ' + response.status);
    codes = parseCodes(await response.text());
  } catch (error) {
    console.warn('NightLight unavailable; checking Dexerto');
    const response = await fetcher(dexerto, {signal:AbortSignal.timeout(30000)});
    if (!response.ok) throw Error('Dexerto HTTP ' + response.status);
    codes = parseDexerto(await response.text());
    source = 'Dexerto';
    sourceUrl = dexerto;
  }
  const groups = new Map();
  for (const entry of codes) {
    if (entry.expired || entry.platform) continue;
    const expires = entry.no_expiry ? '' : entry.expires_at;
    if (expires && (!Number.isFinite(Date.parse(expires)) || Date.parse(expires) <= now.getTime())) continue;
    if (!entry.code.trim() || entry.code.length > 100) throw Error('Invalid code');
    const key = expires || 'permanent';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  const next = structuredClone(feed);
  next.items = next.items.filter(item => !item.id.startsWith('dexerto-') &&
    (!item.id.startsWith('nightlight-') || (source === 'Dexerto' && !item.expires)));
  for (const [expiry, entries] of groups) {
    for (let index = 0; index < entries.length; index += 30) {
      const chunk = entries.slice(index, index + 30);
      const id = source.toLowerCase() + '-' + expiry.replace(/[^a-z0-9]/gi, '-') + '-' + index;
      const previous = feed.items.find(item => item.id === id);
      const bodyEn = 'Active according to ' + source + '. Checked ' + now.toISOString().slice(0, 10) + '.\n' +
        chunk.map(entry => entry.code + ' — ' + entry.title.trim()).join('\n');
      const bodyRu = 'Активны по данным ' + source + '. Проверено ' + now.toISOString().slice(0, 10) + '.\n' +
        chunk.map(entry => entry.code + ' — ' + entry.title.trim()).join('\n');
      next.items.push({id, type:'code', published:previous?.published || now.toISOString(),
        titleRu:'Коды Dead by Daylight', titleEn:'Dead by Daylight codes',
        bodyRu, bodyEn, url:sourceUrl, pinned:false,
        codes:chunk.map(entry => entry.code), code:chunk[0].code,
        ...(expiry === 'permanent' ? {} : {expires:expiry})});
    }
  }
  console.log('Code check completed via ' + source + ': ' + [...groups.values()].flat().length);
  return validateFeed(next);
}
