import {execFileSync} from 'node:child_process';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

// 由 v1.7.0 正式包的 apksigner 输出核定，不接受构建参数覆盖。
const certificateSha256 = '5a5e99f2f6b7c2d273f2507cea33380ef41675f8ff45a9cc135afb27757ffd0d';
export function verifyIdentity(report, badging) {
  const signers = report.split(/\r?\n/).filter(line => /^Signer #\d+ certificate SHA-256 digest:/.test(line));
  if (signers.length !== 1 || signers[0] !== `Signer #1 certificate SHA-256 digest: ${certificateSha256}`) {
    throw new Error('签名人与历史正式版不一致');
  }
  for (const version of [2,3]) {
    if (!report.split(/\r?\n/).includes(`Verified using v${version} scheme (APK Signature Scheme v${version}): true`)) {
      throw new Error(`APK v${version} 验签未通过`);
    }
  }
  if (!/^package: name='com\.kimi\.tft' versionCode='63' versionName='2\.0\.0'(?: |$)/m.test(badging) || /^application-debuggable/m.test(badging)) {
    throw new Error('正式包身份或版本错误');
  }
  return {packageName:'com.kimi.tft', versionCode:63, versionName:'2.0.0', certificateSha256};
}

export function inspectApk(path) {
  const apk = resolve(path);
  const sdk = process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME;
  if (!sdk) throw new Error('未指定 Android SDK');
  const run = (tool, ...args) => execFileSync(join(sdk,'build-tools','35.0.0',tool), [...args,apk], {encoding:'utf8'});
  return verifyIdentity(run('apksigner','verify','--verbose','--print-certs'), run('aapt','dump','badging'));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(inspectApk(process.argv[2])));
}
