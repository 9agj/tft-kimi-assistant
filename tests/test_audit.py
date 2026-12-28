import gzip
import io
import json
from pathlib import Path
from unittest.mock import patch
import unittest
import zipfile

from audit import Audit, ROOT, digest


def pack(entries: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as archive:
        for path, data in entries.items():
            archive.writestr(path, data)
    return buf.getvalue()


class ArchiveChecks(unittest.TestCase):
    def test_nested_and_binary(self) -> None:
        audit = Audit()
        audit.archive('apk', pack({
            'classes.dex': b'dex\n035\0datatft',
            'classes2.dex': b'dex\n035\0MetaTFT',
            'lib/x86/liba.so': b'\x7fELF' + 'PBE'.encode('utf-16-le'),
            'assets/opaque': pack({'payload': gzip.compress(b'password=synthetic_sample')}),
        }))
        self.assertEqual(audit.counts, {'entries': 5, 'read': 5, 'dex': 2, 'native': 1, 'gzip': 1})
        self.assertEqual({e.split(':')[1] for e in audit.errors}, {'legacy', 'pbe', 'secret'})
        self.assertNotIn('synthetic_sample', str(audit.errors))

    def test_clean_and_corrupt(self) -> None:
        audit = Audit()
        audit.archive('apk', pack({'assets/file': b'MetaTFT'}))
        self.assertEqual(audit.apk_files, {'assets/file': digest(b'MetaTFT')})
        self.assertFalse(audit.errors)
        audit.archive('apk', pack({'broken.zip': b'abc', 'broken.gz': b'abc', 'compressed.br': b'abc', '../x': b'abc'}))
        self.assertEqual({e.split(':')[0] for e in audit.errors}, {'bad-zip', 'bad-gzip', 'unsupported', 'unsafe-or-duplicate'})

    def test_mixed_season_and_hash(self) -> None:
        audit = Audit()
        common = dict(schema=2, source='MetaTFT', channel='live', set=23, patch='23.11c', generatedAt='2026-12-01T00:00:00Z')
        manifest = dict(common, files=[dict(path='snapshot.json', bytes=1, sha256='wrong')])
        snapshot = dict(common, patch='22.2b', comps=[], champions=[], traits=[], items=[], augments=[])
        with patch.object(Path, 'read_bytes', side_effect=[json.dumps(manifest), json.dumps(snapshot)]):
            audit.bundle(Path('.'), {'manifest.json': 'x', 'snapshot.json': 'y'})
        self.assertIn('bundle-identity', audit.errors)
        self.assertIn('bundle-member', audit.errors)
        self.assertIn('bundle-table:traits', audit.errors)

    def test_policy_separation(self) -> None:
        audit = Audit()
        audit.inspect('source:snapshot.test.mjs', b'patch=pbe')
        audit.inspect('source:schema.mjs', b'!/pbe/i.test(id)')
        self.assertEqual(len(audit.test_literals), 1)
        self.assertEqual(len(audit.guard_literals), 1)
        self.assertFalse(audit.errors)
        audit.inspect('runtime:settings', b'KIMI_PROXYPOOL_TOKEN HTTPS_PROXY KIMI_DATATFT_PROXY_URL')
        audit.inspect('data:snapshot.test.mjs', b'!/pbe/i.test(id) tft-api.op.gg OPGG')
        self.assertEqual({e.split(':')[1] for e in audit.errors}, {'legacy', 'proxy', 'pbe'})

    def test_container_noise_does_not_hide_real_data(self) -> None:
        audit = Audit()
        audit.inspect('apk!0:payload:compressed@30', b'\xffPbE\x80', compressed=True)
        self.assertTrue(audit.compressed_literals)
        self.assertFalse(audit.errors)
        audit.archive('apk', pack({'assets/data/snapshot.json': b'{"channel":"pbe"}'}))
        self.assertTrue(any('snapshot.json:bytes:' in e for e in audit.errors))

    def test_schema_guard_requires_exact_copy(self) -> None:
        schema = (ROOT / 'server/schema.mjs').read_bytes()
        audit = Audit()
        audit.archive('apk', pack({'assets/www/schema.js': schema}))
        self.assertTrue(audit.guard_literals)
        self.assertFalse(audit.errors)
        audit.archive('apk', pack({'assets/www/schema.js': schema + b'const live="pbe"'}))
        self.assertTrue(audit.errors)

    def test_reviewed_dex_is_bound_to_bytes_and_location(self) -> None:
        dex = b'dex\n035\0\x03pbe\0'
        unreviewed = Audit()
        unreviewed.archive('apk', pack({'classes.dex': dex}))
        self.assertTrue(unreviewed.errors)
        audit = Audit(digest(dex))
        audit.archive('apk', pack({'classes.dex': dex}))
        self.assertTrue(audit.guard_literals)
        self.assertFalse(audit.errors)
        audit.archive('apk', pack({'classes.dex': dex + b'new', 'classes2.dex': dex}))
        self.assertTrue(any(':classes.dex:' in e for e in audit.errors))
        self.assertTrue(any(':classes2.dex:' in e for e in audit.errors))

    def test_duplicate_and_limit(self) -> None:
        audit = Audit()
        audit.remaining = 2
        audit.archive('apk', pack({'foo': b'aa', 'bar': b'bbb'}).replace(b'bar', b'foo'))
        self.assertEqual(audit.counts['read'], 1)
        self.assertEqual({e.split(':')[0] for e in audit.errors}, {'unsafe-or-duplicate', 'unchecked'})
