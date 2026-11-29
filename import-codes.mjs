import {validateFeed} from './news-core.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const runFile = promisify(execFile);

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
    fetcher = async () => {
      const {stdout} = await runFile('curl', ['--fail','--location','--silent','--show-error','--max-time','30','https://nightlight.gg/codes'],
        {windowsHide:true,maxBuffer:2 * 1024 * 1024});
      return {ok:true,text:async()=>stdout};
    };
  }
  const response = await fetcher('https://nightlight.gg/codes', {signal:AbortSignal.timeout(30000)});
  if (!response.ok) throw Error('NightLight HTTP ' + response.status);
  const codes = parseCodes(await response.text());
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
  next.items = next.items.filter(item => !item.id.startsWith('nightlight-'));
  for (const [expiry, entries] of groups) {
    for (let index = 0; index < entries.length; index += 30) {
      const chunk = entries.slice(index, index + 30);
      const id = 'nightlight-' + expiry.replace(/[^a-z0-9]/gi, '-') + '-' + index;
      const previous = feed.items.find(item => item.id === id);
      const bodyEn = 'Active according to NightLight. Checked ' + now.toISOString().slice(0, 10) + '.\n' +
        chunk.map(entry => entry.code + ' — ' + entry.title.trim()).join('\n');
      const bodyRu = 'Активны по данным NightLight. Проверено ' + now.toISOString().slice(0, 10) + '.\n' +
        chunk.map(entry => entry.code + ' — ' + entry.title.trim()).join('\n');
      next.items.push({id, type:'code', published:previous?.published || now.toISOString(),
        titleRu:'Коды Dead by Daylight', titleEn:'Dead by Daylight codes',
        bodyRu, bodyEn, url:'https://nightlight.gg/codes', pinned:false,
        codes:chunk.map(entry => entry.code), code:chunk[0].code,
        ...(expiry === 'permanent' ? {} : {expires:expiry})});
    }
  }
  return validateFeed(next);
}
