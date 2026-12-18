import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from release_contract import (build_release_manifest, guard_release_identity, verify_artifacts,
                              verify_release_manifest, write_web_metadata)

VERSION = "4.2.7"
TAG = "20400102-030405-4.2.7-rc.1"
CHUNKS = "_next/static/chunks/"
APP = CHUNKS + "pages/_app-test.js"
BOOT = CHUNKS + "pages/index-start.js"
CHUNK = CHUNKS + "ordinary-dynamic.js"
WORKER = CHUNKS + "real-worker-entry.js"
PUBLIC = "/silicon-hegemony/"


class OfflineReleaseContractTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.web = self.root / "web"
        self.jar = self.root / "backend.jar"
        self.ledger = self.root / "ledger"
        self.assemble()

    def put(self, rel, value):
        path = self.web / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(value.encode() if isinstance(value, str) else value)

    def assemble(self, version=VERSION, jar_payload=b"jar content"):
        self.put("index.html", f'<meta name="silicon-hegemony-version" content="{version}">'
                 f'<link rel="preload" as="script" href="{PUBLIC}{BOOT}">'
                 f'<script src="{PUBLIC}{APP}" defer></script>')
        for name in (APP, BOOT, CHUNK, WORKER):
            self.put(name, "bundle " + name)
        self.put("assets/decorative.json", '{"shape":"civic"}')
        with zipfile.ZipFile(self.jar, "w") as archive:
            archive.writestr(zipfile.ZipInfo("META-INF/build-info.properties"), f"build.version={version}\n")
            archive.writestr(zipfile.ZipInfo("BOOT-INF/classes/game.txt"), jar_payload)

    def manifest(self, version=VERSION, tag=TAG, workers=(WORKER,)):
        return build_release_manifest(self.web, self.jar, version, tag, workers)

    def verify(self, expected, version=VERSION, tag=TAG):
        return verify_release_manifest(self.web, self.jar, expected, version=version, tag=tag)

    def test_deterministic_export_and_legacy_metadata(self):
        first = self.manifest()
        self.assertEqual(first, self.manifest(workers=(PUBLIC + WORKER, WORKER)))
        self.assertEqual(first["web"]["appBundle"]["path"], APP)
        self.assertEqual([x["path"] for x in first["web"]["bootstrap"]], [APP, BOOT])
        self.assertEqual(first["web"]["workerChunks"][0]["path"], WORKER)
        self.assertTrue(any(x["path"] == CHUNK for x in first["web"]["files"]))
        self.assertEqual(verify_artifacts(self.web, self.jar, VERSION), APP)
        write_web_metadata(self.web, VERSION, TAG, APP)
        self.put("release-manifest.json", '{"ignored":"self-reference"}')
        self.assertEqual(self.verify(first), first)
        public = json.loads((self.web / "version.json").read_bytes())
        self.assertEqual(public["appSha256"], first["web"]["appBundle"]["sha256"])

    def test_already_written_web_stamp_must_match_expected_tag_and_hash(self):
        first = self.manifest()
        self.verify(first)  # Raw exports have no stamp.
        write_web_metadata(self.web, VERSION, "wrong-tag", APP)
        with self.assertRaisesRegex(ValueError, "release stamp"):
            self.verify(first)
        write_web_metadata(self.web, VERSION, TAG, APP)
        metadata = json.loads((self.web / "version.json").read_text(encoding="utf-8"))
        metadata["appSha256"] = "0" * 64
        self.put("version.json", json.dumps(metadata))
        with self.assertRaisesRegex(ValueError, "release stamp"):
            self.verify(first)

    def test_tampered_index_with_same_business_version_is_rejected(self):
        first = self.manifest()
        content = (self.web / "index.html").read_text()
        self.put("index.html", content + "<!-- altered -->")
        with self.assertRaisesRegex(ValueError, "artifact bytes"):
            self.verify(first)

    def test_tampered_dynamic_chunk_and_assets_are_rejected(self):
        for name in (CHUNK, "assets/decorative.json", WORKER):
            with self.subTest(name=name):
                first = self.manifest()
                data = (self.web / name).read_bytes()
                self.put(name, data + b"changed")
                with self.assertRaisesRegex(ValueError, "artifact bytes"):
                    self.verify(first)
                self.put(name, data)

    def test_tampered_jar_with_same_embedded_version_is_rejected(self):
        manifest = self.manifest()
        self.assemble(jar_payload=b"different JAR bytes")
        with self.assertRaisesRegex(ValueError, "artifact bytes"):
            self.verify(manifest)
        self.assemble(version="4.2.8")
        original_html = (self.web / "index.html").read_text().replace("4.2.8", VERSION)
        self.put("index.html", original_html)
        with self.assertRaisesRegex(ValueError, "build version"):
            self.verify(manifest)

    def test_missing_worker_bootstrap_and_web_file(self):
        first = self.manifest()
        for name in (WORKER, BOOT, APP, "assets/decorative.json"):
            with self.subTest(name=name):
                saved = (self.web / name).read_bytes()
                (self.web / name).unlink()
                with self.assertRaises(ValueError):
                    self.verify(first)
                self.put(name, saved)
        with self.assertRaisesRegex(ValueError, "At least one"):
            self.manifest(workers=())
        with self.assertRaisesRegex(ValueError, "distinct JavaScript"):
            self.manifest(workers=(APP,))

    def test_bad_worker_paths_are_rejected(self):
        for name in ("../out.js", "_next/static/chunks/../out.js", "//example.invalid/file.js",
                     "_next/static/chunks/gate.js?fake", "_next/static/chunks/aliased%20name.js"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.manifest(workers=(name,))

    def test_manifest_fields_and_expected_identity_are_required(self):
        first = self.manifest()
        with self.assertRaisesRegex(ValueError, "image tag"):
            self.verify(first, tag="different-tag")
        incomplete = json.loads(json.dumps(first))
        del incomplete["web"]["workerChunks"]
        with self.assertRaisesRegex(ValueError, "explicit Worker"):
            self.verify(incomplete)
        incomplete = json.loads(json.dumps(first))
        del incomplete["backend"]["jar"]
        with self.assertRaisesRegex(ValueError, "fields changed"):
            self.verify(incomplete)

    def test_unregistered_default_is_read_only_and_fails_closed(self):
        first = self.verify(self.manifest())
        with self.assertRaisesRegex(ValueError, "No trusted local registration"):
            guard_release_identity(self.ledger, first)
        self.assertFalse(self.ledger.exists())

    def test_same_version_changed_bytes_rejected_even_with_new_tag(self):
        first = self.verify(self.manifest())
        guard_release_identity(self.ledger, first, register=True)
        guard_release_identity(self.ledger, first)
        guard_release_identity(self.ledger, first, register=True)
        alternate = "20400102-030405-4.2.7-prod"
        self.put(CHUNK,b"changed")
        changed = self.verify(self.manifest(tag=alternate), tag=alternate)
        with self.assertRaisesRegex(ValueError, "business version.*different"):
            guard_release_identity(self.ledger, changed, register=True)
        self.assertFalse((self.ledger / "image-tags" / f"{alternate}.json").exists())

    def test_identical_artifacts_allow_explicit_enrollment_for_another_tag(self):
        one = self.verify(self.manifest())
        guard_release_identity(self.ledger, one, register=True)
        tag = "20400102-030405-4.2.7-prod"
        two = self.verify(self.manifest(tag=tag), tag=tag)
        self.assertEqual(one["artifactSha256"], two["artifactSha256"])
        with self.assertRaisesRegex(ValueError, "image tag"):
            guard_release_identity(self.ledger, two)
        guard_release_identity(self.ledger, two, register=True)
        guard_release_identity(self.ledger, two)

    def test_image_tag_cannot_bind_a_different_business_version(self):
        one = self.verify(self.manifest())
        guard_release_identity(self.ledger, one, register=True)
        self.assemble(version="4.2.8")
        two = self.verify(self.manifest(version="4.2.8"), version="4.2.8")
        with self.assertRaisesRegex(ValueError, "image tag"):
            guard_release_identity(self.ledger, two, register=True)
        self.assertFalse((self.ledger / "versions/4.2.8.json").exists())

    def test_two_simultaneous_candidates_cannot_both_take_one_version(self):
        first = self.verify(self.manifest())
        self.put(CHUNK, "different candidate")
        new_tag = "20400102-040505-4.2.7-rc.2"
        second = self.verify(self.manifest(tag=new_tag), tag=new_tag)

        def register(candidate):
            try:
                guard_release_identity(self.ledger, candidate, register=True)
            except ValueError:
                return None
            return candidate

        with ThreadPoolExecutor(max_workers=2) as pool:
            winners = [candidate for candidate in pool.map(register, (first, second)) if candidate]
        self.assertEqual(len(winners), 1)
        guard_release_identity(self.ledger, winners[0])

    def test_offline_cli_collect_enroll_verify_and_reject(self):
        manifest = self.root / "candidate.json"
        base = [sys.executable, "-B", str(Path(__file__).with_name("release_contract.py"))]
        inputs = ["--web", str(self.web), "--jar", str(self.jar), "--manifest", str(manifest),
                  "--version", VERSION, "--image-tag", TAG]
        def run(command, *rest):
            return subprocess.run(base + [command] + inputs + list(rest), capture_output=True, text=True, check=False)

        self.assertEqual(run("manifest", "--worker", WORKER).returncode, 0)
        self.assertEqual(run("verify", "--registry", str(self.ledger)).returncode, 1)
        self.assertEqual(run("verify", "--registry", str(self.ledger), "--register").returncode, 0)
        self.assertEqual(run("verify", "--registry", str(self.ledger)).returncode, 0)
        self.put(WORKER, "different worker")
        self.assertEqual(run("verify", "--registry", str(self.ledger)).returncode, 1)
        self.assertEqual(run("manifest", "--worker", WORKER).returncode, 1)


if __name__ == "__main__":
    unittest.main()
