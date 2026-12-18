"""Inspect local candidate bytes against a retained, single-Worker civic soak run.

Read-only; use independently retained inputs, not reconstructed historical data:
  --manifest: expected release_contract manifest; --image-tag is also supplied
  independently. The source package locks, Web export and JAR are rechecked.
  --run: raw playwright-multi-ai-civic-soak.mjs multi-ai-evidence.json
  --summary: analyze-civic-p0-p1.mjs comparison rows. A row's sha256 hashes
  the RAW REPORT (not a chunk). Exactly one row must bind these report bytes.
  --fingerprint: build-worker-fingerprint.json (build, worker basename, bytes,
  sha256). This is the build-side Worker digest, not a runtime response digest.

Success means the observed URL and the retained Worker fingerprint match a
verified local candidate. These older browser reports do not bind the whole
export, JAR or even response body bytes at run time. A reused Worker in another
build cannot attest the rest of the build. This tool neither registers nor
authorizes a release and does not contact any endpoint. Multiple distinct
observed Workers require per-Worker evidence; this version rejects them.
"""

import argparse
import hashlib
import json
import math
import sys
import zipfile
from pathlib import Path

if __name__ == "__main__":
    # Invoking the offline probe must not create __pycache__ beside repository code.
    sys.dont_write_bytecode = True

from release_contract import WEB_PREFIX, read_version, verify_release_manifest


def _unique_fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate JSON field: {key}")
        result[key] = value
    return result


def _decode(raw):
    return json.loads(raw.decode("utf-8-sig"), object_pairs_hook=_unique_fields)


def _json(path):
    return _decode(path.read_bytes())


def _observed_run(path):
    raw = path.read_bytes()
    report = _decode(raw)
    if not isinstance(report, dict):
        raise ValueError("Expected a raw civic soak report")
    duration = report.get("finished")
    if (not isinstance(duration, dict)
            or type(duration.get("steps")) is not int or duration["steps"] <= 0
            or type(duration.get("deltaMs")) not in (int, float) or duration["deltaMs"] <= 0
            or (type(duration["deltaMs"]) is float and not math.isfinite(duration["deltaMs"]))):
        raise ValueError("Expected a completed run with actual simulation steps")
    meta, clock = report.get("meta"), report.get("lastClock")
    if (not isinstance(clock, dict) or clock.get("source") != "worker"
            or not isinstance(meta, dict) or not isinstance(meta.get("seed"), str) or not meta["seed"]):
        raise ValueError("Expected an identified run with a final authoritative Worker clock")
    workers = report.get("workers")
    if (not isinstance(workers, list) or not workers
            or not all(isinstance(item, str) for item in workers) or len(set(workers)) != 1):
        raise ValueError("Expected one distinct Worker URL from observed browser Worker events")
    return hashlib.sha256(raw).hexdigest(), workers[0], meta["seed"], duration


def inspect_candidate(root, web, jar, manifest_path, image_tag, run_path, summary_path, fingerprint_path):
    """Never dereference a URL, build label or path obtained from evidence."""
    run_sha, observed, seed, duration = _observed_run(run_path)
    rows = _json(summary_path)
    if not isinstance(rows, list):
        raise ValueError("Expected comparison rows from analyze-civic-p0-p1")
    matches = [r for r in rows if isinstance(r, dict) and r.get("sha256") == run_sha]
    if (len(matches) != 1 or matches[0].get("worker") != observed
            or matches[0].get("seed") != seed or matches[0].get("duration") != duration):
        raise ValueError("No unique comparison row binds this exact observed run and Worker")

    expected = _json(manifest_path)
    expected_web = expected.get("web") if isinstance(expected, dict) else None
    declared = expected_web.get("workerChunks") if isinstance(expected_web, dict) else None
    if not isinstance(declared, list) or not declared or not all(
            isinstance(c, dict) and isinstance(c.get("path"), str) for c in declared):
        raise ValueError("Expected an independently retained manifest with explicit Worker paths")
    actual = verify_release_manifest(web, jar, expected, version=read_version(root), tag=image_tag)
    assets = actual["web"]
    matched = [chunk for chunk in assets["workerChunks"] if WEB_PREFIX + chunk["path"] == observed]
    if len(matched) != 1:
        raise ValueError("The actually observed URL is not a declared Worker of this candidate")
    worker = matched[0]
    # Historical fingerprints retain a basename only. Do not guess between
    # identically named files in different chunk directories.
    basename = worker["path"].rsplit("/", 1)[-1]
    if sum(asset["path"].rsplit("/", 1)[-1].casefold() == basename.casefold()
           for asset in assets["files"]) != 1:
        raise ValueError("Worker fingerprint basename is ambiguous in this export")

    fp = _json(fingerprint_path)
    if (not isinstance(fp, dict) or not isinstance(fp.get("build"), str) or not fp["build"].strip()
            or fp.get("worker") != basename or type(fp.get("bytes")) is not int
            or fp["bytes"] != worker["bytes"] or fp.get("sha256") != worker["sha256"]):
        raise ValueError("Retained build fingerprint differs from the observed Worker asset")
    return {
        "version": actual["version"], "imageTag": actual["imageTag"],
        "artifactSha256": actual["artifactSha256"], "runReportSha256": run_sha,
        "worker": worker, "wholeRunArtifactIdentity": "not-attested",
        "scope": "observed-worker-path-and-local-artifact-fingerprint",
        "releaseApproved": False,
    }


class _StdoutParser(argparse.ArgumentParser):
    def error(self, message):
        print(json.dumps({"error": message, "releaseApproved": False}))
        self.exit(2)


def main():
    parser = _StdoutParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    for flag in ("root", "web", "jar", "manifest", "run", "summary", "fingerprint"):
        parser.add_argument("--" + flag, type=Path, required=True)
    parser.add_argument("--image-tag", required=True)
    args = parser.parse_args()
    try:
        result = inspect_candidate(args.root, args.web, args.jar, args.manifest, args.image_tag,
                                   args.run, args.summary, args.fingerprint)
    except (OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile) as error:
        print(json.dumps({"error": str(error), "releaseApproved": False}))
        return 1
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())