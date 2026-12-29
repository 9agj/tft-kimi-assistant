import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, mkdirSync, rmSync, cpSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {compare} from './compare.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
test('三份独立副本须与构建记录逐项一致', t => {
  const dir = mkdtempSync(join(tmpdir(),'kimi-check-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const [aws,local,remote] = ['aws','local','remote'].map(n=>join(dir,n));
  mkdirSync(aws);
  const name='tft-kimi-assistant-v2.0.0.apk', body='isolated', commit='a'.repeat(40);
  const record={commit,sha256:hash(body),evidenceSha256:hash('private'),manifestSha256:hash('manifest')};
  const meta=JSON.stringify({commit,artifact:{name,bytes:body.length,sha256:record.sha256},data:{manifestSha256:record.manifestSha256,evidenceSha256:record.evidenceSha256}});
  const sums=`${hash(body)}  ${name}\n${hash(meta)}  artifact-manifest.json\n`;
  writeFileSync(join(aws,name),body);
  writeFileSync(join(aws,'artifact-manifest.json'),meta);
  writeFileSync(join(aws,'SHA256SUMS'),sums);
  for(const dest of [local,remote]) cpSync(aws,dest,{recursive:true});
  assert.equal(compare(record,aws,local,remote).apk,record.sha256);
  assert.throws(()=>compare(record,aws,local,local));
  assert.throws(()=>compare({...record,commit:'b'.repeat(40)},aws,local,remote));
  assert.throws(()=>compare({...record,sha256:hash('other')},aws,local,remote));
  for(const [file,value] of [[name,body],['artifact-manifest.json',meta],['SHA256SUMS',sums]]) {
    writeFileSync(join(remote,file),value+'x');
    assert.throws(()=>compare(record,aws,local,remote));
    writeFileSync(join(remote,file),value);
  }
});
