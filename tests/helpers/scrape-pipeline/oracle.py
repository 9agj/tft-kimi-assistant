"""Independent stdlib oracle; imports no product JavaScript or product helpers."""
import sys
import json
import hashlib
import pathlib
import zipfile
import zlib
import struct
import re


def digest(data):
    return hashlib.sha256(data).hexdigest()


def emit(data):
    print(json.dumps(data, ensure_ascii=False, indent=2))


def seed(root):
    old = root / 'data' / 'snapshots' / '00000000-old'
    (old / 'api').mkdir(parents=True)
    docs = {
        'api/comps.json': {'success': True, 'data': [{'compId': 'known-old-sentinel', 'origin': 'task20 seed only'}]},
        'api/meta.json': {'marker': 'known old snapshot; preserve exact bytes on mandatory failure'},
    }
    files = []
    for name, doc in docs.items():
        b = (json.dumps(doc, ensure_ascii=False, indent=2) + '\n').encode()
        (old / name).write_bytes(b)
        files.append({'path': name, 'size': len(b), 'sha256': digest(b)})
    with zipfile.ZipFile(old / 'data.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
        for name in docs:
            archive.writestr(name, (old / name).read_bytes())
    bundle = (old / 'data.zip').read_bytes()
    manifest = {'version': '00000000-old', 'fixture': 'explicit prior snapshot sentinel', 'files': files,
                'bundle': {'path': 'snapshots/00000000-old/data.zip', 'size': len(bundle), 'sha256': digest(bundle)}}
    (old / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    return {'seed': str(old), 'files': files, 'bundle': manifest['bundle']}


def coverage(rows):
    # Independently iterate the decoded published content, not product coverage flags other than positioningComplete.
    answer = dict(positioningComplete=0, items=0, transition=0, variants=0)
    contributors = {key: [] for key in answer}
    for comp_id, row in rows.items():
        populated_item = isinstance(row.get('item'), list) and len(row['item']) > 0
        populated_build = False
        for build in row.get('builds') or []:
            for name in build.get('buildName') or []:
                if isinstance(name, str) and name.strip():
                    populated_build = True
        checks = {
            'positioningComplete': bool(row.get('positioningComplete')),
            'items': populated_item or populated_build,
            'transition': any(isinstance(x, list) and len(x) > 0 for x in (row.get('early_options') or {}).values()),
            'variants': any(isinstance(x, list) and len(x) > 0 for x in (row.get('options') or {}).values()),
        }
        for key, yes in checks.items():
            if yes:
                answer[key] += 1
                contributors[key].append(comp_id)
    return answer, contributors


def expected_unit_items():
    # The synthetic Meta facts are explicit: Ahri HandOfJustice count21 > InfinityEdge max14;
    # Akali InfinityEdge count5. OPGG editorial/stat builds are deliberately excluded.
    a, b = 'DA_19_Ahri', 'DA_AkaliKDA19'
    first, second = 'DA_HandOfJustice', 'DA_InfinityEdge'
    return {'tft_set': 'TFTSet19', 'queue_id': 'ranked',
            'units': {a: {'unit': a, 'items': [{'itemName': first}, {'itemName': second}], 'source': 'S19 comp_details'},
                      b: {'unit': b, 'items': [{'itemName': second}], 'source': 'S19 comp_details'}},
            'itemNames': {first: {'itemName': first, 'units': [{'unit': a}]},
                          second: {'itemName': second, 'units': [{'unit': a}, {'unit': b}]}},
            'provenance': 'S19 comp_details itemNames; recommendation ordering, not independent match statistics'}


def assert_png(b):
    assert len(b) > 100 and b[:8] == bytes.fromhex('89504e470d0a1a0a')
    offset, kinds, payload = 8, [], b''
    while offset < len(b):
        length = struct.unpack('>I', b[offset:offset+4])[0]
        kind = b[offset+4:offset+8]
        data = b[offset+8:offset+8+length]
        crc = struct.unpack('>I', b[offset+8+length:offset+12+length])[0]
        assert zlib.crc32(kind + data) & 0xffffffff == crc
        if kind == b'IHDR':
            assert struct.unpack('>II', data[:8]) == (8, 8)
        if kind == b'IDAT':
            payload += data
        kinds.append(kind.decode())
        offset += length + 12
    assert kinds == ['IHDR', 'IDAT', 'IEND'] and len(zlib.decompress(payload)) == 8 * 33
    return {'bytes': len(b), 'sha256': digest(b), 'chunks': kinds, 'decodedBytes': 8 * 33}


def verify(root):
    scenario = json.loads((root / 'http-routes.json').read_text())['scenario']
    snapshot = (root / 'data/current').resolve(strict=True)
    assert snapshot.is_relative_to(root)
    manifest = json.loads((snapshot / 'manifest.json').read_text())
    rows = manifest['files']
    names = [row['path'] for row in rows]
    assert len(names) == len(set(names))
    disk_names = sorted(str(p.relative_to(snapshot)) for p in (snapshot / 'api').rglob('*') if p.is_file())
    assert sorted(names) == disk_names
    bundle_path = root / 'data' / manifest['bundle']['path']
    assert bundle_path.resolve() == snapshot / 'data.zip'
    bundle = bundle_path.read_bytes()
    assert len(bundle) == manifest['bundle']['size'] and digest(bundle) == manifest['bundle']['sha256']
    checked = []
    with zipfile.ZipFile(bundle_path) as archive:
        members = archive.infolist()
        assert len({entry.filename for entry in members}) == len(members)
        assert sorted(entry.filename for entry in members if not entry.is_dir()) == sorted(names)
        assert archive.testzip() is None
        expected = {row['path']: row for row in rows}
        for entry in members:
            b = archive.read(entry)
            assert len(b) == entry.file_size and zlib.crc32(b) & 0xffffffff == entry.CRC
            result = {'path': entry.filename, 'directory': entry.is_dir(), 'size': len(b),
                      'crc32': f'{entry.CRC:08x}', 'sha256': digest(b)}
            if not entry.is_dir():
                disk = (snapshot / entry.filename).read_bytes()
                row = expected[entry.filename]
                assert b == disk and len(b) == row['size'] and digest(b) == row['sha256']
                result['manifestAndDiskEqual'] = True
            checked.append(result)
    def doc(name):
        return json.loads((snapshot / 'api' / name).read_text())
    core = ['seasons', 'lookups', 'comps', 'units', 'items', 'augments', 'augmentRanking', 'unitItems']
    for name in core:
        assert doc(name + '.json')['success'] is True
    comps = doc('comps.json')['data']
    details = {c['compId']: doc('comps/' + c['compId'] + '.json')['data'] for c in comps}
    meta_ids = [f'comp_19_20261204_{i}_ranked' for i in range(101, 106)]
    meta = [c for c in comps if c['compId'] in meta_ids]
    assert len(meta) == 5 and len(details) == len(comps) and len(comps) == (7 if scenario == 'A' else 5)
    assert manifest['counts']['comps'] == len(comps) and manifest['counts']['details'] == len(details)
    assert len(rows) == 10 + len(comps) and 'api/datatft.json' not in names
    assert not (root / 'data/datatft').exists()
    assert all(c.get('source') != 'datatft' for c in comps)
    for comp in meta:
        i = comp['id'] - 101
        places = [10+i, 8, 7, 6, 5, 4, 3, 2]
        total = sum(places)
        assert comp['clusterId'] == 20261204
        assert comp['units'] == ['DA_19_Ahri', 'DA_AkaliKDA19']
        assert comp['count'] == total
        assert comp['avg'] == sum(n * (p+1) for p, n in enumerate(places)) / total
        assert comp['pickRate'] == total / 1000 * 100
        assert comp['updatedAt'] == '2026-12-04T17:20:00.000Z'
        assert 'source' not in comp and 'sources' not in comp
    meta_coverage, _ = coverage({k: details[k] for k in meta_ids})
    assert meta_coverage == {'positioningComplete': 3, 'items': 4, 'transition': 3, 'variants': 2}
    actual_coverage, contributors = coverage(details)
    assert manifest['detailCoverage'] == actual_coverage
    unit_items = doc('unitItems.json')['data']
    assert unit_items == expected_unit_items()
    lk = doc('lookups.json')['data']
    counts = manifest['counts']
    assert counts['units'] == sum(bool(u.get('shopUnit')) for u in lk['units'])
    assert counts['unitRecords'] == len(lk['units'])
    for k in ['items', 'traits', 'augments']:
        assert counts[k] == len(lk[k])
    assert counts['unitStats'] == counts['itemStats'] == 1
    assert doc('augmentRanking.json')['data']['ratedIds'] == 1
    assert doc('augmentRanking.json')['data']['isCurrentSet'] is True
    cached = []
    for cat, key in [('champions', 'units'), ('items', 'items'), ('traits', 'traits'), ('augments', 'augments')]:
        for row in lk[key]:
            canonical = row['apiName'].lower()
            name = canonical
            if not re.fullmatch(r'[a-z0-9_-]+', canonical) and cat != 'champions':
                name = re.sub(r'\.(?:tex|png).*$', '', str(row.get('icon') or '').split('/')[-1], flags=re.I).lower()
            if not re.fullmatch(r'[a-z0-9_-]+', name):
                assert 'localIcon' not in row
                continue
            expected_url = f"/cdn/file/metatft/{cat}/{name}.png"
            assert row['localIcon'] == expected_url
            cached.append(root / 'android/assets' / expected_url.lstrip('/'))
    sample = assert_png(cached[0].read_bytes())
    assert all(p.is_file() and digest(p.read_bytes()) == sample['sha256'] for p in cached)
    opgg = doc('opgg.json')['data']
    provenance = manifest['sourceProvenance']['opgg']
    assert provenance == doc('meta.json')['sourceProvenance']['opgg']
    assert provenance['counts'] == opgg['counts'] and provenance['fetchedAt'] == opgg['fetchedAt']
    assert opgg['requests']['failures'] == (0 if scenario == 'A' else 2)
    assert opgg['requests']['count'] == (4 if scenario == 'A' else 2)
    for kind in ['recommended', 'stats']:
        source = opgg['sources'][kind]
        for key in ['status', 'accepted', 'excluded', 'endpoint', 'sourceUpdatedAt', 'detailCoverage']:
            assert source[key] == provenance['sources'][kind][key]
        if 'sourceMeta' in source:
            assert source['sourceMeta'] == provenance['sources'][kind]['sourceMeta']
        if scenario == 'A':
            assert source['status'] in ['ok', 'partial'] and source['accepted'] == 1
            assert source['errors'] == []
        else:
            assert source['status'] == 'unavailable' and source['accepted'] == 0
            assert source['excluded'] is None and source['sourceUpdatedAt'] is None
            assert len(source['errors']) == 1 and 'HTTP 503' in source['errors'][0]['error']
    if scenario == 'A':
        assert opgg['counts']['recommended'] == opgg['counts']['stats'] == 1
        assert opgg['counts']['comps'] == opgg['counts']['details'] == 2
        extra = [c for c in comps if c['compId'] not in meta_ids]
        assert {c['sourceKind'] for c in extra} == {'recommended', 'stats'}
        assert all(c['source'] == 'opgg' and c['sources'] == ['opgg'] for c in extra)
        assert next(c for c in extra if c['sourceKind'] == 'recommended')['statsAvailable'] is False
        assert next(c for c in extra if c['sourceKind'] == 'stats')['statsAvailable'] is True
        assert opgg['sources']['stats']['detailCoverage']['full'] == 1
    else:
        assert all(opgg['counts'][k] == 0 for k in ['comps', 'details', 'recommended', 'stats'])
        assert len(comps) == len(meta)
    return {'scenario': scenario, 'snapshot': str(snapshot), 'counts': counts, 'coreDocuments': core,
            'fileCount': len(names), 'zipMemberCount': len(checked), 'members': checked, 'bundle': manifest['bundle'],
            'detailCoverage': actual_coverage, 'coverageContributors': contributors, 'metaCoverage': meta_coverage,
            'unitItemsIndependentExpectedEqual': True, 'unitItemsSha256': digest((snapshot / 'api/unitItems.json').read_bytes()),
            'png': {**sample, 'cachedRecords': len(cached)}, 'opggCounts': opgg['counts'], 'opggSources': opgg['sources'],
            'sourceProvenanceEqual': True, 'datatft': 'absent: original optional branch', 'passed': True}


if __name__ == '__main__':
    mode, location = sys.argv[1:3]
    root = pathlib.Path(location).resolve(strict=True)
    assert str(root).startswith('/tmp/tft-kimi-task20-') and '.git' not in root.parts
    emit(seed(root) if mode == 'seed' else verify(root))
