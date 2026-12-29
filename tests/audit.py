"""Read-only release checks. Findings are review candidates, never print matched values."""
import argparse
import gzip
import hashlib
import io
import json
import re
import stat
import struct
import subprocess
import zipfile
import zlib
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LIMIT = 64 << 20
PRIVATE = re.compile(r'(?i)(?:\.jks|\.keystore|\.pfx|\.p12|\.key|\.pem|^id_rsa|^id_ed25519)$')
RULES = {
    'legacy': rb'datatft|tftplus|tactics\.tools|lolchess|communitydragon|ddragon|op\.?gg|tftactics|tft\.tools|tft\.gg',
    'proxy': rb'KIMI_(?:PROXYPOOL|DATATFT_PROX)[a-z0-9_]*|(?:HTTP|HTTPS|ALL|NO)_PROXY|(?:LOCAL_)?PROXY_(?:URL|ENABLED|CONTROLLER|ROTATE_GROUP)',
    'pbe': rb'pbe',
    'secret': rb'-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:AKIA|ASIA)[A-Z0-9]{16}|gh[pousr]_[a-z0-9]{30,}|github_pat_[a-z0-9_]{30,}|Bearer [a-z0-9_.-]{18,}|(?:password|api[_-]?key|access[_-]?token|secret)["\x27 ]*[:=]\s*["\x27]?[a-z0-9_+/.-]{8,}|https?://[^/\s:]+:[^/\s@]+@',
}
PATTERNS = {k: re.compile(v, re.I) for k, v in RULES.items()}


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class Audit:
    def __init__(self, reviewed_dex_sha256: str | None = None) -> None:
        self.reviewed_dex_sha256 = reviewed_dex_sha256
        self.compressed_literals: list[str] = []
        self.errors: list[str] = []
        self.test_literals: list[str] = []
        self.guard_literals: list[str] = []
        self.counts: Counter[str] = Counter()
        self.remaining = 1024 << 20
        self.apk_files: dict[str, str] = {}

    def inspect(self, label: str, data: bytes, *, compressed: bool = False) -> None:
        schema = label == 'www:schema.js' or re.fullmatch(r'apk!\d+:assets/www/schema\.js', label)
        canonical = ROOT / 'server/schema.mjs'
        same_schema = schema and not canonical.is_symlink() and canonical.is_file() and data == canonical.read_bytes()
        reviewed = (self.reviewed_dex_sha256 and re.fullmatch(r'apk!\d+:classes\.dex', label)
                    and data.startswith(b'dex\n') and data.count(b'\x03pbe\0') == 1
                    and digest(data) == self.reviewed_dex_sha256)
        # DEX/ELF ASCII and Android resources' UTF-16 strings, including odd offsets.
        for encoding, raw in [('bytes', data), ('nul-stripped', data.replace(b'\0', b''))]:
            if encoding != 'bytes' and raw == data:
                continue
            for name, pattern in PATTERNS.items():
                for i, hit in enumerate(pattern.finditer(raw)):
                    if i == 100:
                        self.errors.append(f'excess-matches:{name}:{label}:{encoding}')
                        break
                    note = f'review:{name}:{label}:{encoding}:{hit.start()}'
                    if compressed and name == 'pbe':
                        self.compressed_literals.append(note)
                    elif reviewed and name == 'pbe' and raw[hit.start()-1:hit.end()] == b'\x03pbe':
                        self.guard_literals.append(note + ':' + str(self.reviewed_dex_sha256))
                    elif same_schema and name == 'pbe' and raw[hit.start()-2:hit.end()+1] == b'!/pbe|':
                        self.guard_literals.append(note + ':' + digest(data))
                    elif label.startswith('source:') and (label.endswith(('.test.sh', '.test.mjs', '.test.ts')) or label == 'source:tests/NativeChecks.java') and name != 'secret':
                        self.test_literals.append(note)
                    elif label.startswith('source:') and name == 'pbe' and (
                        raw[max(0, hit.start()-2):hit.end()+1] == b'!/pbe/'
                        or raw[max(0, hit.start()-2):hit.end()+1] == b'!/pbe|'
                        or raw[max(0, hit.start()-30):hit.end()+2].endswith(b'require(!value.contains("pbe")')
                        or raw[max(0, hit.start()-55):hit.end()+2].endswith(b'!id.toLowerCase(Locale.ROOT).contains("pbe")')
                        or raw[max(0, hit.start()-56):hit.end()+7].endswith(b"check(!/pbe/i.test(JSON.stringify(meta)), 'PBE_LOOKUP")
                    ):
                        self.guard_literals.append(note)
                    else:
                        self.errors.append(note)

    def archive(self, label: str, data: bytes, depth: int = 0) -> None:
        if depth > 6:
            self.errors.append('depth:' + label)
            return
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                seen = set()
                cursor = 0
                for index, entry in enumerate(sorted(z.infolist(), key=lambda e: e.header_offset)):
                    name = entry.orig_filename
                    at = f'{label}!{index}:{name}'
                    self.counts['entries'] += 1
                    # Scan headers, gaps, signing block and directory separately from payloads.
                    n, extra = struct.unpack_from('<HH', data, entry.header_offset + 26)
                    start = entry.header_offset + 30 + n + extra
                    end = start + entry.compress_size
                    if entry.header_offset < cursor or end > len(data):
                        self.errors.append('overlap-or-truncation:' + at)
                    self.inspect(f'{label}:metadata@{cursor}', data[cursor:start])
                    cursor = end
                    if entry.compress_type != zipfile.ZIP_STORED:
                        self.inspect(f'{at}:compressed@{start}', data[start:end], compressed=True)
                    if name in seen or name != entry.filename or '\\' in name or name.startswith('/') or '..' in name.split('/') or stat.S_ISLNK(entry.external_attr >> 16):
                        self.errors.append('unsafe-or-duplicate:' + at)
                    seen.add(name)
                    if entry.file_size > min(self.remaining, LIMIT) or PRIVATE.search(name.split('/')[-1]):
                        self.errors.append('unchecked:' + at)
                        continue
                    try:
                        blob = z.read(entry)
                    except (zipfile.BadZipFile, RuntimeError, EOFError, OSError, ValueError, zlib.error):
                        self.errors.append('unreadable:' + at)
                        continue
                    self.remaining -= len(blob)
                    self.counts['read'] += 1
                    if not depth and not entry.is_dir():
                        self.apk_files[name] = digest(blob)
                    self.member(at, blob, depth + 1)
                self.inspect(f'{label}:directory@{cursor}', data[cursor:])
        except (zipfile.BadZipFile, ValueError, EOFError, OSError, struct.error):
            self.errors.append('bad-zip:' + label)

    def member(self, label: str, blob: bytes, depth: int) -> None:
        ext = Path(label).suffix.lower()
        if ext in ('.zip', '.apk', '.jar', '.aar') or blob.startswith(b'PK\x03\x04') or zipfile.is_zipfile(io.BytesIO(blob)):
            self.archive(label, blob, depth)
            return
        self.inspect(label, blob)
        if ext in ('.dex', '.so') or blob.startswith((b'dex\n', b'\x7fELF')):
            self.counts['dex' if blob.startswith(b'dex\n') else 'native'] += 1
            if ext == '.dex' and not blob.startswith(b'dex\n') or ext == '.so' and not blob.startswith(b'\x7fELF'):
                self.errors.append('bad-magic:' + label)
        if blob.startswith(b'\x1f\x8b') or ext in ('.gz', '.tgz'):
            if depth > 6:
                self.errors.append('depth:' + label)
                return
            try:
                with gzip.GzipFile(fileobj=io.BytesIO(blob)) as stream:
                    raw = stream.read(min(LIMIT, self.remaining) + 1)
            except (OSError, EOFError, zlib.error):
                self.errors.append('bad-gzip:' + label)
                return
            if len(raw) > min(LIMIT, self.remaining):
                self.errors.append('unchecked:' + label)
                return
            self.remaining -= len(raw)
            self.counts['gzip'] += 1
            self.member(label + '!gzip', raw, depth + 1)
        elif ext in ('.xz', '.zst', '.7z', '.bz2', '.br', '.rar', '.tar') or blob[257:262] == b'ustar' or blob.startswith((b'\xfd7zXZ', b'7z\xbc\xaf', b'BZh', b'\x28\xb5\x2f\xfd', b'Rar!')):
            self.errors.append('unsupported:' + label)

    def tree(self, root: Path, group: str) -> dict[str, str]:
        files = {}
        if root.is_symlink() or not root.is_dir():
            self.errors.append('missing-or-link:' + group)
            return files
        for folder, dirs, names in root.walk(on_error=lambda _: self.errors.append('walk:' + group)):
            if group == 'source' and 'node_modules' in dirs:
                dirs.remove('node_modules')
            for name in names:
                path = folder / name
                rel = path.relative_to(root).as_posix()
                if PRIVATE.search(name) or path.is_symlink() or not path.is_file() or path.stat().st_size > LIMIT:
                    self.errors.append(f'unchecked:{group}:{rel}')
                    continue
                data = path.read_bytes()
                self.counts[group] += 1
                files[rel] = digest(data)
                self.inspect(group + ':' + rel, rel.encode())
                self.member(group + ':' + rel, data, 1)
        if not files:
            self.errors.append('empty:' + group)
        return files

    def bundle(self, root: Path, files: dict[str, str]) -> None:
        if not {'manifest.json', 'snapshot.json'} <= files.keys():
            self.errors.append('incomplete-bundle')
            return
        try:
            manifest = json.loads((root / 'manifest.json').read_bytes())
            snapshot = json.loads((root / 'snapshot.json').read_bytes())
            season = manifest['set']
            fields = ('schema', 'source', 'channel', 'set', 'patch', 'generatedAt')
            if (type(season) is not int or season < 1 or not re.fullmatch(rf'{season}\.[1-9][0-9]*[a-z]?', manifest['patch'])
                    or [manifest[k] for k in fields[:3]] != [2, 'MetaTFT', 'live']
                    or any(manifest[k] != snapshot[k] for k in fields)):
                self.errors.append('bundle-identity')
            seen = {'manifest.json'}
            for entry in manifest['files']:
                path = entry['path']
                if (path in seen or path not in files or files[path] != entry['sha256']
                        or (root / path).stat().st_size != entry['bytes']
                        or path not in ('snapshot.json', 'icons/' + files[path] + '.png')):
                    self.errors.append('bundle-member')
                seen.add(path)
            if seen != files.keys():
                self.errors.append('bundle-file-set')
            for key in ('comps', 'champions', 'traits', 'items', 'augments'):
                rows = snapshot[key]
                if not isinstance(rows, list) or not rows or any(row['icon'] not in files for row in rows):
                    self.errors.append('bundle-table:' + key)
        except (KeyError, TypeError, ValueError, OSError):
            self.errors.append('invalid-bundle')

    def check(self, args: argparse.Namespace) -> None:
        for folder in ('server', 'frontend', 'android', 'release'):
            self.tree(ROOT / folder, 'source')
        self.tree(args.runtime, 'runtime')
        bundle = self.tree(args.data, 'data')
        self.bundle(args.data, bundle)
        if args.apk.is_symlink() or not args.apk.is_file() or args.apk.suffix != '.apk' or args.apk.stat().st_size > 512 << 20:
            self.errors.append('missing-or-invalid-apk')
            return
        data = args.apk.read_bytes()
        print('APK SHA256', digest(data))
        if digest(data) != args.sha256:
            self.errors.append('apk-hash')
        self.archive('apk', data)
        print('classes.dex SHA256', self.apk_files.get('classes.dex'))
        if self.reviewed_dex_sha256 and self.apk_files.get('classes.dex') != self.reviewed_dex_sha256:
            self.errors.append('reviewed-dex-mismatch')
        if not {'classes.dex', 'AndroidManifest.xml', 'resources.arsc', 'assets/www/index.html', 'assets/www/overlay.html', 'assets/data/manifest.json', 'assets/data/snapshot.json'} <= self.apk_files.keys():
            self.errors.append('missing-required-entries')
        if not re.fullmatch(r'https://[A-Za-z0-9.-]+(?::[0-9]+)?/(?:[A-Za-z0-9_-]+/)*', args.endpoint):
            self.errors.append('invalid-endpoint')
        expected = {'assets/endpoint.txt': digest(args.endpoint.encode())}
        for group, files in [('www', self.tree(ROOT / 'frontend/dist', 'www')), ('data', bundle)]:
            expected.update({'assets/' + group + '/' + key: value for key, value in files.items()})
        packaged = {key: value for key, value in self.apk_files.items() if key.startswith('assets/')}
        for name in expected.keys() | packaged.keys():
            if expected.get(name) != packaged.get(name):
                self.errors.append('asset-mismatch:' + name)
        for script, path in [('server/verify.mjs', args.data), ('release/identity.mjs', args.apk)]:
            try:
                result = subprocess.run(['node', ROOT / script, path.resolve()], capture_output=True, timeout=90, check=True)
                print(script, 'OK')
                if script.startswith('release/'):
                    print(result.stdout.decode().strip())
            except (OSError, subprocess.SubprocessError):
                self.errors.append('failed-or-unavailable:' + script)


def main() -> int:
    parser = argparse.ArgumentParser(description='Python 3.12+, Node, ANDROID_SDK_ROOT. Use isolated immutable copies; no private files.')
    for name in ('apk', 'data', 'runtime'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--sha256', required=True, help='Independent expected APK digest')
    parser.add_argument('--endpoint', required=True)
    parser.add_argument('--reviewed-dex-sha256', help='Only after independent rebuild and review of all pbe uses in dexdump -d')
    args = parser.parse_args()
    audit = Audit(args.reviewed_dex_sha256)
    audit.check(args)
    print(json.dumps({'counts': audit.counts, 'test_literals': audit.test_literals,
                      'guard_literals': audit.guard_literals, 'compressed_literals': audit.compressed_literals,
                      'blockers': audit.errors}, ensure_ascii=False))
    return int(bool(audit.errors))


if __name__ == '__main__':
    raise SystemExit(main())
