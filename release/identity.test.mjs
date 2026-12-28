import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyIdentity} from './identity.mjs';

const cert = '5a5e99f2f6b7c2d273f2507cea33380ef41675f8ff45a9cc135afb27757ffd0d';
const report = `Verified using v2 scheme (APK Signature Scheme v2): true
Verified using v3 scheme (APK Signature Scheme v3): true
Signer #1 certificate SHA-256 digest: ${cert}`;
const pkg = "package: name='com.kimi.tft' versionCode='63' versionName='2.0.0'";
test('正式证书、双签和新版本均正确', () => assert.equal(verifyIdentity(report, pkg).certificateSha256, cert));
for (const [name, signature, info] of [
  ['异签',report.replace(cert,'0'.repeat(64)),pkg],
  ['额外签名人',report+`\nSigner #2 certificate SHA-256 digest: ${cert}`,pkg],
  ['缺少 v2',report.replace('true','false'),pkg],
  ['缺少 v3',report.replace('v3 scheme','v1 scheme'),pkg],
  ['调试包',report,pkg+'\napplication-debuggable'],
  ['旧版本码',report,pkg.replace('63','60')],
  ['测试包名',report,pkg.replace('kimi.tft','kimi.tft.test')],
  ['预发布版本',report,pkg.replace('2.0.0','2.0.0-rc')]
]) test(`拒绝${name}`,()=>assert.throws(()=>verifyIdentity(signature,info)));
