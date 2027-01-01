"""Linux schema-5 publisher. Run as tft-kimi. Never write into the v3 tree."""
from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone

PROJECT = Path(__file__).resolve().parents[1]
STATE = Path('/var/lib/kimi-v4')
MIB = 1024 * 1024
SHA = re.compile('[0-9a-f]{64}')
MANIFEST = 'manifest.json'
PROOF = 'evidence.json'
DATA = 'snapshot.json'


def require(ok: object, reason: str) -> None:
    if not ok:
        raise ValueError(reason)


def read(path: Path, limit: int) -> bytes:
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= limit, 'invalid file or size')
    return path.read_bytes()


def header(manifest: dict) -> tuple:
    require(type(manifest['schema']) is int and manifest['schema'] == 5, 'schema')
    season = manifest['set']
    require(type(season) is int and season > 0, 'set')
    match = re.fullmatch(rf'{season}\.([1-9][0-9]*)([a-z]?)', manifest['patch'])
    if not match:
        raise ValueError('patch')
    stamp = datetime.strptime(manifest['generatedAt'], '%Y-%m-%dT%H:%M:%S.%fZ')
    return (season, int(match[1]), match[2]), stamp.replace(tzinfo=timezone.utc).timestamp()


def identity(manifest: dict) -> str:
    entry, = [row for row in manifest['files'] if row['path'] == DATA]
    require(SHA.fullmatch(entry['sha256']), 'snapshot digest')
    return entry['sha256']


def check(output: Path) -> dict:
    """Enforce native download budgets before invoking the shared semantic/image gate."""
    bundle = output / 'bundle'
    for directory in (output, bundle, bundle / 'icons'):
        require(stat.S_ISDIR(directory.lstat().st_mode), 'invalid directory')
    require({p.name for p in bundle.iterdir()} == {MANIFEST, DATA, 'icons'}, 'bundle extras')
    manifest = json.loads(read(bundle / MANIFEST, 2*MIB))
    header(manifest)
    proof = json.loads(read(output / PROOF, 64*MIB))
    require(identity(manifest) == proof['digest'], 'evidence mismatch')
    require(1 < len(manifest['files']) <= 5000, 'file count')
    total = 0
    seen = set()
    for row in manifest['files']:
        name, digest = row['path'], row['sha256']
        require(SHA.fullmatch(digest) and name not in seen, 'duplicate or digest')
        seen.add(name)
        require(name in (DATA, f'icons/{digest}.png'), 'invalid path')
        data = read(bundle / name, (24 if name == DATA else 2)*MIB)
        total += len(data)
        require(total <= 256*MIB and row['size'] == len(data), 'size budget')
        require(hashlib.sha256(data).hexdigest() == digest, 'digest mismatch')
        if name != DATA:
            require(data.startswith(b'\x89PNG\r\n\x1a\n') and len(data) >= 33, 'png')
            require(all(2 <= n <= 4096 for n in struct.unpack('>II', data[16:24])), 'dimensions')
    require(seen == {DATA} | {'icons/'+p.name for p in (bundle/'icons').iterdir()}, 'extra icons')
    subprocess.run(['node', 'qa/check.mjs', bundle, output / PROOF], cwd=PROJECT,
                   check=True, timeout=120, stdout=subprocess.DEVNULL)
    return manifest


def sync(path: Path) -> None:
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def recover(state: Path, output: Path, digest: str) -> dict:
    require(SHA.fullmatch(digest), 'invalid archive id')
    archive = state / 'private' / digest
    version = state / 'public' / digest
    require(stat.S_ISDIR(version.lstat().st_mode), 'invalid archive directory')
    bundle = output / 'bundle'
    shutil.copytree(version, bundle, symlinks=True)
    require(not os.path.lexists(bundle / MANIFEST), 'unexpected manifest')
    (bundle / MANIFEST).write_bytes(read(archive / MANIFEST, 2*MIB))
    (output / PROOF).write_bytes(read(archive / PROOF, 64*MIB))
    result = check(output)
    require(identity(result) == digest, 'archive mismatch')
    return result


def reissue(output: Path, old: dict, current: dict) -> None:
    """Native rejects downgrades. Reissue identical content only on the same patch."""
    release, stamp = header(old)
    live, latest = header(current)
    require(release == live and stamp < latest, 'not an earlier same-patch version')
    now = datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    bundle = output / 'bundle'
    data = (bundle / DATA).read_bytes()
    token = b'"generatedAt":"' + old['generatedAt'].encode() + b'"'
    require(data.count(token) == 1, 'ambiguous timestamp')
    data = data.replace(token, b'"generatedAt":"' + now.encode() + b'"')
    (bundle / DATA).write_bytes(data)
    proof = json.loads((output / PROOF).read_bytes())
    proof['rollback'] = {'target': identity(old), 'replaced': identity(current),
                         'originalAt': proof.get('rollback', {}).get('originalAt', old['generatedAt'])}
    old['generatedAt'] = proof['generatedAt'] = now
    proof['digest'] = hashlib.sha256(data).hexdigest()
    for row in old['files']:
        if row['path'] == DATA:
            row.update(size=len(data), sha256=proof['digest'])
    (bundle / MANIFEST).write_text(json.dumps(old, separators=(',', ':')), encoding='utf8')
    (output / PROOF).write_text(json.dumps(proof, ensure_ascii=False), encoding='utf8')


def commit(state: Path, output: Path, digest: str) -> None:
    public, private = state / 'public', state / 'private'
    bundle = output / 'bundle'
    archive = output / 'archive'
    archive.mkdir(mode=0o700)
    (bundle / MANIFEST).rename(archive / MANIFEST)
    (output / PROOF).rename(archive / PROOF)
    pointer = output / 'next'
    shutil.copyfile(archive / MANIFEST, pointer)
    for file in (archive / MANIFEST, archive / PROOF, archive):
        sync(file)
    for path in [pointer, bundle / DATA, *(bundle / 'icons').iterdir(), bundle / 'icons', bundle]:
        path.chmod(0o755 if path.is_dir() else 0o644)
        sync(path)
    # Crash before the last rename leaves only unreferenced, complete content.
    archive.rename(private / digest)
    sync(private)
    bundle.rename(public / digest)
    sync(public)
    pointer.replace(public / MANIFEST)
    sync(public)


def run(state: Path, action: str, target: str = '', expected: str = '') -> str:
    public, private = state / 'public', state / 'private'
    for directory, mode in ((public, 0o755), (private, 0o700)):
        directory.mkdir(exist_ok=True)
        require(stat.S_ISDIR(directory.lstat().st_mode), 'invalid state')
        directory.chmod(mode)
    with (private / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        pointer = public / MANIFEST
        current = json.loads(read(pointer, 2*MIB)) if pointer.exists() else None
        with tempfile.TemporaryDirectory(dir=private, prefix='stage-') as work:
            output = Path(work) / 'output'
            if action == 'verify':
                require(current is not None, 'no current release')
                digest = identity(current)
                require(recover(state, output, digest) == current, 'live manifest mismatch')
                return digest
            require(shutil.disk_usage(state).free >= 512*MIB, 'insufficient free space')
            if action == 'rollback':
                require(current is not None and identity(current) == expected, 'live version changed')
                reissue(output, recover(state, output, target), current)
            else:
                require(action == 'refresh', 'unknown action')
                subprocess.run(['node', 'snapshot.mjs', output], cwd=PROJECT, check=True, timeout=1080)
            candidate = check(output)
            version, stamp = header(candidate)
            require(-60 <= time.time() - stamp <= 1800, 'clock or freshness')
            if current is not None:
                live, latest = header(current)
                require(version >= live and stamp > latest, 'downgrade or replay')
            digest = identity(candidate)
            commit(state, output, digest)
            return digest


if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='action', required=True)
    commands.add_parser('check').add_argument('output', type=Path)
    commands.add_parser('refresh')
    commands.add_parser('verify')
    rollback = commands.add_parser('rollback', help='reissue older same-patch data')
    rollback.add_argument('target')
    rollback.add_argument('expected')
    args = parser.parse_args()
    try:
        if args.action == 'check':
            result = identity(check(args.output.resolve()))
        else:
            result = run(STATE, **vars(args))
        print(f'{args.action} OK sha256={result}')
    except BlockingIOError:
        sys.exit(75)
