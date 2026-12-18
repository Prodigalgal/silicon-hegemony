import copy
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

from release_contract import build_release_manifest, verify_release_manifest
from inspect_local_candidate import inspect_candidate

VERSION = "4.2.7"
TAG = "candidate-test"
PREFIX = "/silicon-hegemony/"
CHUNKS = "_next/static/chunks/"
APP = CHUNKS + "pages/_app-test.js"
WORKER = CHUNKS + "665.real.js"
OTHER = CHUNKS + "659.other.js"


class LocalCandidateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.web = self.root / "out"
        self.jar = self.root / "app.jar"
        for name in ("silicon-hegemony-core", "silicon-hegemony-WebGL", "silicon-hegemony"):
            base = self.root / name
            base.mkdir()
            self.put(base / "package.json", {"version": VERSION})
            self.put(base / "package-lock.json", {"version": VERSION, "packages": {"": {"version": VERSION}}})
        (self.web / APP).parent.mkdir(parents=True)
        (self.web / "index.html").write_text(
            f'<meta name="silicon-hegemony-version" content="{VERSION}">'
            f'<script src="{PREFIX}{APP}"></script>', encoding="utf-8")
        for path in (APP, WORKER, OTHER):
            (self.web / path).write_bytes(path.encode("ascii"))
        with zipfile.ZipFile(self.jar, "w") as z:
            z.writestr("META-INF/build-info.properties", f"build.version={VERSION}\n")
        self.expected = build_release_manifest(self.web, self.jar, VERSION, TAG, [WORKER])
        self.report = {"meta": {"seed": "audit"}, "workers": [PREFIX + WORKER],
                       "started": {"steps": 0, "ms": 0},
                       "finished": {"deltaMs": 3000, "wallMs": 1010, "steps": 50},
                       "lastClock": {"steps": 50, "source": "worker"}, "workerErrors": [], "appErrors": []}
        self.manifest = self.root / "candidate.json"
        self.raw = self.root / "multi-ai-evidence.json"
        self.summary = self.root / "comparison.json"
        self.fingerprint = self.root / "build-worker-fingerprint.json"
        self.put(self.manifest, self.expected)
        self.write_evidence()
        entry = self.expected["web"]["workerChunks"][0]
        self.fp = {"build": ".next-audit-build", "worker": Path(WORKER).name,
                   "bytes": entry["bytes"], "sha256": entry["sha256"]}
        self.put(self.fingerprint, self.fp)

    @staticmethod
    def put(path, data):
        path.write_text(json.dumps(data) + "\n", encoding="utf-8")

    def write_evidence(self):
        self.put(self.raw, self.report)
        self.row = {"file": "audit/multi-ai-evidence.json", "seed": self.report["meta"]["seed"],
                    "sha256": hashlib.sha256(self.raw.read_bytes()).hexdigest(), "worker": PREFIX + WORKER,
                    "duration": self.report["finished"]}
        self.put(self.summary, [self.row])

    def inspect(self):
        return inspect_candidate(self.root, self.web, self.jar, self.manifest, TAG,
                                 self.raw, self.summary, self.fingerprint)

    def run_cli(self):
        command = [sys.executable, "-B", str(Path(__file__).with_name("inspect_local_candidate.py")),
                   "--root", str(self.root), "--web", str(self.web), "--jar", str(self.jar),
                   "--manifest", str(self.manifest), "--image-tag", TAG, "--run", str(self.raw),
                   "--summary", str(self.summary), "--fingerprint", str(self.fingerprint)]
        return subprocess.run(command, capture_output=True, text=True, check=False)

    def test_existing_raw_summary_fingerprint_and_release_contract_join(self):
        old = copy.deepcopy(self.row)
        old.update(sha256="9" * 64, worker=PREFIX + OTHER)
        self.put(self.summary, [old, self.row])
        before = {x.relative_to(self.root): x.read_bytes() for x in self.root.rglob("*") if x.is_file()}
        result = self.inspect()
        self.assertEqual(result["worker"], self.expected["web"]["workerChunks"][0])
        self.assertEqual(result["artifactSha256"], self.expected["artifactSha256"])
        self.assertEqual(result["wholeRunArtifactIdentity"], "not-attested")
        self.assertFalse(result["releaseApproved"])
        proc = self.run_cli()
        self.assertEqual((proc.returncode, proc.stderr), (0, ""))
        self.assertEqual(json.loads(proc.stdout), result)
        self.assertEqual(before, {x.relative_to(self.root): x.read_bytes() for x in self.root.rglob("*") if x.is_file()})

    def test_window_from_another_run_or_same_name_different_report_fails(self):
        for replacement in ([], [{**self.row, "sha256": "0" * 64}],
                            [self.row, self.row], [{**self.row, "worker": PREFIX + OTHER}],
                            [{**self.row, "seed": "other"}], [{**self.row, "duration": {"steps": 1}}]):
            with self.subTest(replacement=replacement):
                self.put(self.summary, replacement)
                with self.assertRaises(ValueError):
                    self.inspect()

    def test_non_worker_different_path_or_unobserved_selection(self):
        self.expected = build_release_manifest(self.web, self.jar, VERSION, TAG, [OTHER])
        # Existing static guard accepts this non-bootstrap chunk if declared a Worker.
        self.assertEqual(verify_release_manifest(self.web, self.jar, self.expected, version=VERSION, tag=TAG),
                         self.expected)
        self.put(self.manifest, self.expected)
        with self.assertRaises(ValueError):
            self.inspect()
        self.put(self.manifest, build_release_manifest(self.web, self.jar, VERSION, TAG, [WORKER]))
        for observed in ([], [PREFIX + APP], [PREFIX + OTHER], [PREFIX + WORKER, PREFIX + OTHER],
                         [PREFIX + CHUNKS + "../other.js"], ["https://outside.invalid/work.js"]):
            self.report["workers"] = observed
            self.write_evidence()
            with self.subTest(observed=observed), self.assertRaises(ValueError):
                self.inspect()

    def test_wrong_fingerprint_file_alias_size_or_digest(self):
        actual = self.fp
        for changed in ({"worker": "659.other.js"}, {"worker": "../665.real.js"},
                        {"bytes": 0}, {"bytes": True}, {"sha256": "3" * 64}):
            self.put(self.fingerprint, {**actual, **changed})
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                self.inspect()
        self.put(self.fingerprint, actual)
        duplicate = self.web / (CHUNKS + "other/" + actual["worker"])
        duplicate.parent.mkdir()
        duplicate.write_bytes((self.web / WORKER).read_bytes())
        self.put(self.manifest, build_release_manifest(self.web, self.jar, VERSION, TAG, [WORKER]))
        with self.assertRaises(ValueError):
            self.inspect()

    def test_relabelled_worker_same_name_or_stale_html_jar_source_mismatch(self):
        (self.web / WORKER).write_bytes(b"new worker retaining name")
        with self.assertRaises(ValueError):
            self.inspect()
        # A recomputed manifest alone cannot bless an older independently retained fingerprint.
        self.put(self.manifest, build_release_manifest(self.web, self.jar, VERSION, TAG, [WORKER]))
        with self.assertRaises(ValueError):
            self.inspect()
        (self.web / WORKER).write_bytes(WORKER.encode("ascii"))
        self.put(self.manifest, self.expected)
        index = self.web / "index.html"
        text = index.read_text(encoding="utf-8")
        index.write_text(text.replace(VERSION, "2.7.0"), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Exported HTML"):
            self.inspect()
        index.write_text(text, encoding="utf-8")
        with zipfile.ZipFile(self.jar, "w") as z:
            z.writestr("META-INF/build-info.properties", "build.version=2.7.0\n")
        with self.assertRaisesRegex(ValueError, "build version"):
            self.inspect()

    def test_manifest_version_and_source_locks_must_agree(self):
        self.put(self.root / "silicon-hegemony-core/package.json", {"version": "2.7.0"})
        with self.assertRaisesRegex(ValueError, "must use release"):
            self.inspect()

    def test_unfinished_run_missing_authority_and_cli_failure(self):
        self.report["lastClock"]["source"] = "main"
        self.write_evidence()
        self.assertNotEqual(self.run_cli().returncode, 0)
        self.report["lastClock"]["source"] = "worker"
        self.report["finished"]["steps"] = 0
        self.write_evidence()
        with self.assertRaises(ValueError):
            self.inspect()


if __name__ == "__main__":
    unittest.main()