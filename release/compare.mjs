import assert from 'node:assert/strict';
import {readFileSync, lstatSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export function compare(record, ...dirs) {
  assert.equal(dirs.length,3);
  assert.match(record.commit,/^[a-f0-9]{40}$/);
  for (const field of ['sha256','manifestSha256','evidenceSha256']) assert.match(record[field],/^[a-f0-9]{64}$/);
  const files = new Set();
  const results = dirs.map(dir => {
    const name='tft-kimi-assistant-v2.0.0.apk';
    assert.deepEqual(readdirSync(dir).sort(),['SHA256SUMS','artifact-manifest.json',name]);
    function read(file) {
      const path=join(dir,file), info=lstatSync(path,{bigint:true});
      const id=`${info.dev}:${info.ino}`;
      assert.ok(info.isFile() && !files.has(id),'必须为独立文件，不能复用同一个副本');
      files.add(id);
      return readFileSync(path);
    }
    const apk=read(name), meta=read('artifact-manifest.json'), sums=read('SHA256SUMS');
    const doc=JSON.parse(meta);
    assert.equal(doc.commit,record.commit);
    assert.equal(doc.data.evidenceSha256,record.evidenceSha256);
    assert.equal(doc.data.manifestSha256,record.manifestSha256);
    assert.equal(hash(apk),record.sha256);
    assert.deepEqual(doc.artifact,{name,bytes:apk.length,sha256:record.sha256});
    assert.equal(sums.toString(),`${record.sha256}  ${name}\n${hash(meta)}  artifact-manifest.json\n`);
    return {apk:record.sha256,manifest:hash(meta),sums:hash(sums)};
  });
  for (const result of results.slice(1)) assert.deepEqual(result,results[0]);
  return results[0];
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (process.argv.length!==6) throw new Error('参数：AWS构建记录 AWS交付副本 本地交付目录 GitHub回读目录');
  console.log(JSON.stringify(compare(JSON.parse(readFileSync(process.argv[2])),...process.argv.slice(3))));
}
