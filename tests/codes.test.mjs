import {test} from 'node:test';
import assert from 'node:assert/strict';
import {importCodes,parseCodes} from '../import-codes.mjs';

function page() {
  const values = ['code', 'expired', 'title', 'expires_at', 'no_expiry', 'platform'];
  for (let index = 0; index < 12; index++) {
    const start = values.length;
    values.push('CODE' + index, index === 0, 'Reward', '2027-01-01T00:00:00Z', false, null);
    values.push({_0:start,_1:start+1,_2:start+2,_3:start+3,_4:start+4,_5:start+5});
  }
  return 'streamController.enqueue(' + JSON.stringify(JSON.stringify(values)) + ')';
}
test('codes preserve publications, drop expired and replace previous source snapshot', async () => {
  const manual = {id:'manual',type:'news',published:'2026-01-01T00:00:00Z'};
  const feed = {version:1,items:[manual,{...manual,id:'nightlight-old'}]};
  const result = await importCodes(feed,{fetcher:async()=>({ok:true,text:async()=>page()}),now:new Date('2026-11-29T12:00:00Z')});
  assert.deepEqual(result.items[0],manual);
  assert.equal(result.items.length,2);
  assert.equal(result.items[1].codes.length,11);
  assert.ok(!result.items[1].codes.includes('CODE0'));
  assert.equal(feed.items[1].id,'nightlight-old');
});
test('changed page and network failures do not produce an empty valid snapshot', async () => {
  assert.throws(()=>parseCodes('<html>Unavailable</html>'));
  await assert.rejects(importCodes({version:1,items:[]},{fetcher:async()=>({ok:false,status:503})}));
});
