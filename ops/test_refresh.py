"""Offline publisher drill. No production paths, network, or real image assets.
Run python3 -B ops/test_refresh.py -v. The semantic gate is a test double here;
use python3 -B ops/refresh.py check OUTPUT for actual QA on real collected data.
"""
import fcntl
import hashlib
import json
from pathlib import Path
import struct
import subprocess
import tempfile
import time
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

import refresh as r


def encode(value):
    return json.dumps(value, separators=(',', ':')).encode()


class Drill(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.state = self.root / 'kimi-v4'
        self.state.mkdir()
        self.pointer = self.state / 'public' / r.MANIFEST
        self.legacy = self.root / 'chinese'
        self.legacy.mkdir()
        (self.legacy / r.MANIFEST).write_bytes(b'{"schema":4}')
        self.project = self.root / 'project'
        (self.project / 'qa').mkdir(parents=True)
        (self.project / 'qa/check.mjs').write_text('if(process.env.DRILL_FAIL)process.exit(2)')
        (self.project / 'snapshot.mjs').write_text('''
import {cpSync,existsSync} from 'node:fs'
cpSync('fixture',process.argv[2],{recursive:true})
if(existsSync('interrupted')) process.exit(7)
''')
        p = patch.object(r, 'PROJECT', self.project)
        p.start()
        self.addCleanup(p.stop)
        self.bundle = self.project / 'fixture/bundle'
        (self.bundle / 'icons').mkdir(parents=True)
        self.fixture(1)
        self.first = r.run(self.state, 'refresh')
        self.original = self.pointer.read_bytes()
        self.fixture(2)

    def fixture(self, number, version='19.2b'):
        now = datetime.fromtimestamp(time.time()-60+number, timezone.utc)
        head = dict(schema=5, set=19, patch=version, generatedAt=now.isoformat(timespec='milliseconds').replace('+00:00','Z'))
        data = encode(dict(head, drill=number))
        # Header sentinel, deliberately not an image; shared QA is stubbed only in this temp project.
        marker = b'\x89PNG\r\n\x1a\n' + bytes(8) + struct.pack('>II',16,16) + bytes(9)
        name = 'icons/'+hashlib.sha256(marker).hexdigest()+'.png'
        files = []
        for path, raw in ((r.DATA, data), (name, marker)):
            (self.bundle / path).write_bytes(raw)
            files.append(dict(path=path, size=len(raw), sha256=hashlib.sha256(raw).hexdigest()))
        (self.bundle / r.MANIFEST).write_bytes(encode(dict(head,files=files)))
        (self.bundle.parent / r.PROOF).write_bytes(encode(dict(head,digest=files[0]['sha256'])))

    def tearDown(self):
        self.assertEqual((self.legacy / r.MANIFEST).read_bytes(), b'{"schema":4}')
        self.assertFalse(list((self.state / 'public').rglob(r.PROOF)))
        self.assertEqual((self.state / 'private').stat().st_mode & 0o777, 0o700)
        self.assertEqual(r.run(self.state, 'verify'), r.identity(json.loads(self.pointer.read_bytes())))

    def retained(self, exc):
        with self.assertRaises(exc):
            r.run(self.state, 'refresh')
        self.assertEqual(self.pointer.read_bytes(), self.original)

    def test_bad_size_hash_and_extra(self):
        file = self.bundle / r.DATA
        file.write_bytes(file.read_bytes()[:-1])
        self.retained(ValueError)
        file.write_bytes(file.read_bytes()+b'!')
        self.retained(ValueError)
        self.fixture(2)
        (self.bundle / r.PROOF).touch()
        self.retained(ValueError)

    def test_source_disconnect_and_qa_failure(self):
        interrupt = self.project / 'interrupted'
        interrupt.touch()
        self.retained(subprocess.CalledProcessError)
        interrupt.unlink()
        with patch.dict('os.environ', DRILL_FAIL='1'):
            self.retained(subprocess.CalledProcessError)

    def test_mutex(self):
        with (self.state / 'private/lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.retained(BlockingIOError)
            with self.assertRaises(BlockingIOError):
                r.run(self.state, 'rollback', self.first, self.first)

    def test_abort_at_pointer_swap(self):
        with patch.object(Path, 'replace', side_effect=OSError('interrupted')):
            self.retained(OSError)

    def test_replay_and_downgrade(self):
        self.fixture(0)
        self.retained(ValueError)
        self.fixture(2, '19.2a')
        self.retained(ValueError)

    def test_reissue_and_old_download(self):
        second = r.run(self.state, 'refresh')
        with self.assertRaises(ValueError):
            r.run(self.state, 'rollback', self.first, self.first)
        restored = r.run(self.state, 'rollback', self.first, second)
        self.assertNotIn(restored, [self.first,second])
        for digest, number in ((self.first,1),(second,2),(restored,1)):
            raw = (self.pointer.parent / digest / r.DATA).read_bytes()
            self.assertEqual(hashlib.sha256(raw).hexdigest(),digest)
            self.assertEqual(json.loads(raw)['drill'],number)
        proof = json.loads((self.state / 'private' / restored / r.PROOF).read_bytes())
        self.assertEqual(proof['rollback']['target'], self.first)
        self.assertEqual(proof['rollback']['replaced'], second)

    def test_reject_corrupt_archive(self):
        second = r.run(self.state, 'refresh')
        (self.pointer.parent / self.first / r.DATA).write_bytes(b'truncated')
        with self.assertRaises(ValueError):
            r.run(self.state, 'rollback', self.first, second)
        self.assertEqual(r.identity(json.loads(self.pointer.read_bytes())),second)

    def test_cross_patch_refused(self):
        self.fixture(2, '19.10')
        second = r.run(self.state, 'refresh')
        with self.assertRaises(ValueError):
            r.run(self.state, 'rollback', self.first, second)


if __name__ == '__main__':
    unittest.main()
