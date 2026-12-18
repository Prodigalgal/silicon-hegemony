#!/usr/bin/env python3
"""
Reproducible ARM64 build + containerd import + K8S deploy script for office-cmcc-debian (100.64.0.5).
Architecture:
- Backend: Pure JDK 25 + Spring Boot 4.2 + Virtual Threads incremental delta relay (ZERO AI keys on server)
- Frontend: Pure static HTML/JS/CSS built locally via STATIC_EXPORT=1 and served by nginx:1.25-alpine
- Uses locally cached ARM64 base images (--pull=false):
  eclipse-temurin:25-jre-alpine, nginx:1.25-alpine
- Supports automatic verified delta upload against the previous release on office-cmcc-debian
  (skips re-uploading unchanged 40 MiB GeoJSON and 35 MiB Spring Boot BOOT-INF/lib jars,
    verifying file SHA-256s and JAR entry CRC32/compress_type on the remote host).
- Archives source/delta tarball, image tars, rendered manifest and before/after deployment snapshots under
  /opt/deploy/silicon-hegemony-releases/<TAG>/
"""
import argparse
import hashlib
import io
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import zipfile
from contextlib import ExitStack, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

import paramiko

from office_rollout import REPO, deploy_images, smoke_images
from release_contract import build_sbom, read_version, verify_artifacts, write_web_metadata

REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = REPO_ROOT / "siliconhegemony-backend"
VERSION = read_version(REPO_ROOT)
BACKEND_JAR_PATH = BACKEND_DIR / "build" / "libs" / f"siliconhegemony-{VERSION}.jar"
BACKEND_JAR_REL = BACKEND_JAR_PATH.relative_to(REPO_ROOT).as_posix()
WEBGL_DIR = REPO_ROOT / "silicon-hegemony-WebGL"
WEBGL_OUT_DIR = WEBGL_DIR / "out"
LOCAL_CREDS_FILE = Path(r"D:\WorkSpace\Project\服务器管理\private\local-credentials.env")
K8S_MANIFEST_PATH = REPO_ROOT / "deploy" / "k8s" / "silicon-hegemony.yaml"

REMOTE_HOST = "100.64.0.5"
REMOTE_USER = "root"
REMOTE_RELEASE_ROOT = "/opt/deploy/silicon-hegemony-releases"
REMOTE_DATA_DIR = "/opt/deploy/silicon-hegemony-data"

def parse_env_file(path: Path) -> dict[str, str]:
    result: dict[str, str] = {}
    if not path.exists():
        return result
    for line in path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        result[k.strip()] = v.strip().strip('"').strip("'")
    return result


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(262144), b""):
            h.update(chunk)
    return h.hexdigest()


def build_local_backend_jar() -> None:
    print("[deploy] Building pure JDK 25 Spring Boot bootJar locally...", flush=True)
    gradlew = str(BACKEND_DIR / ("gradlew.bat" if os.name == "nt" else "gradlew"))
    proc = subprocess.run(
        [gradlew, "bootJar", "--no-daemon"],
        cwd=str(BACKEND_DIR),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if proc.returncode != 0 or not BACKEND_JAR_PATH.exists():
        raise RuntimeError(f"Backend bootJar build failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}")
    print(f"[deploy] Backend bootJar built successfully -> {BACKEND_JAR_PATH}", flush=True)


@contextmanager
def build_local_static_frontend():
    print("[deploy] Building pure static frontend locally (STATIC_EXPORT=1)...", flush=True)
    env = os.environ.copy()
    env["STATIC_EXPORT"] = "1"
    env.pop("NEXT_DIST_DIR", None)
    env["NEXT_TELEMETRY_DISABLED"] = "1"
    env["NEXT_PUBLIC_SILICON_HEGEMONY_AI_BASE_URL"] = ""
    env["NEXT_PUBLIC_SILICON_HEGEMONY_AI_MODEL"] = ""
    npm_exe = "npm.cmd" if os.name == "nt" else "npm"
    with tempfile.TemporaryDirectory(prefix="silicon-hegemony-release-") as directory:
        work = Path(directory)
        for name in ("src", "pages", "public", "styles"):
            shutil.copytree(WEBGL_DIR / name, work / name)
        for name in ("next.config.mjs", "package.json", "package-lock.json"):
            shutil.copy2(WEBGL_DIR / name, work / name)
        node_modules = work / "node_modules"
        if os.name == "nt":
            link_env = {**env, "SH_RELEASE_NODE_MODULES": str(node_modules), "SH_SOURCE_NODE_MODULES": str(WEBGL_DIR / "node_modules")}
            subprocess.run(
                ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                 "$ErrorActionPreference='Stop'; New-Item -ItemType Junction -Path $env:SH_RELEASE_NODE_MODULES "
                 "-Target $env:SH_SOURCE_NODE_MODULES | Out-Null"],
                env=link_env, check=True,
            )
        else:
            node_modules.symlink_to(WEBGL_DIR / "node_modules", target_is_directory=True)
        try:
            subprocess.run([npm_exe, "run", "build"], cwd=work, env=env, check=True)
            yield work / "out"
        finally:
            if os.name == "nt":
                node_modules.rmdir()
            else:
                node_modules.unlink()


def collect_local_files(web_output: Path) -> dict[str, Path]:
    files: dict[str, Path] = {}
    for single in ("siliconhegemony-backend/Dockerfile", "silicon-hegemony-WebGL/Dockerfile", "silicon-hegemony-WebGL/nginx.conf"):
        fpath = REPO_ROOT / single
        if not fpath.exists():
            raise FileNotFoundError(f"Missing required path: {fpath}")
        files[single] = fpath

    for root, dirs, fnames in os.walk(web_output):
        dirs.sort()
        for fname in sorted(fnames):
            fpath = Path(root) / fname
            files[f"silicon-hegemony-WebGL/out/{fpath.relative_to(web_output).as_posix()}"] = fpath

    return files


def build_full_source_tarball(local_files: dict[str, Path]) -> tuple[bytes, str]:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz", compresslevel=1) as tar:
        for rel in sorted(local_files):
            tar.add(local_files[rel], arcname=rel)
        tar.add(BACKEND_JAR_PATH, arcname=BACKEND_JAR_REL)
    data = buf.getvalue()
    return data, hashlib.sha256(data).hexdigest()


def build_delta_tarball(
    local_files: dict[str, Path],
    base_jar_rel: str,
    remote_file_hashes: dict[str, str],
    remote_jar_entries: dict[str, list[int]],
) -> tuple[bytes, str, dict]:
    expected_files: dict[str, str] = {}
    changed_files: list[str] = []
    for rel, fpath in sorted(local_files.items()):
        digest = sha256_file(fpath)
        expected_files[rel] = digest
        if remote_file_hashes.get(rel) != digest:
            changed_files.append(rel)

    jar_plan: list[dict] = []
    changed_jar_entries: list[str] = []
    with zipfile.ZipFile(BACKEND_JAR_PATH, "r") as zf:
        for info in zf.infolist():
            name = info.filename
            rec = {
                "name": name,
                "crc": info.CRC,
                "size": info.file_size,
                "compress_type": info.compress_type,
                "date_time": list(info.date_time),
                "external_attr": info.external_attr,
            }
            jar_plan.append(rec)
            prev = remote_jar_entries.get(name)
            if info.is_dir():
                continue
            if prev is None or prev[0] != info.CRC or prev[1] != info.file_size:
                changed_jar_entries.append(name)

    manifest = {
        "expected_files": expected_files,
        "changed_files": changed_files,
        "jar_rel": BACKEND_JAR_REL,
        "base_jar_rel": base_jar_rel,
        "jar_plan": jar_plan,
        "changed_jar_entries": changed_jar_entries,
    }

    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz", compresslevel=6) as tar:
        meta_bytes = json.dumps(manifest, separators=(",", ":")).encode("utf-8")
        ti = tarfile.TarInfo("delta-manifest.json")
        ti.size = len(meta_bytes)
        tar.addfile(ti, io.BytesIO(meta_bytes))

        for rel in changed_files:
            tar.add(local_files[rel], arcname=f"files/{rel}")

        with zipfile.ZipFile(BACKEND_JAR_PATH, "r") as zf:
            for entry_name in changed_jar_entries:
                raw = zf.read(entry_name)
                ji = tarfile.TarInfo(f"jar_entries/{entry_name}")
                ji.size = len(raw)
                tar.addfile(ji, io.BytesIO(raw))

    data = buf.getvalue()
    return data, hashlib.sha256(data).hexdigest(), manifest


def run_ssh(client: paramiko.SSHClient, cmd: str, check: bool = True) -> str:
    _, stdout, _ = client.exec_command(cmd, timeout=30)
    channel = stdout.channel
    out = bytearray()
    err = bytearray()
    deadline = time.monotonic() + 600
    while True:
        while channel.recv_ready():
            out.extend(channel.recv(65536))
        while channel.recv_stderr_ready():
            err.extend(channel.recv_stderr(65536))
        if channel.exit_status_ready():
            break
        if time.monotonic() >= deadline:
            channel.close()
            raise RuntimeError(f"Remote command timed out: {cmd}")
        time.sleep(0.05)
    out_text = out.decode("utf-8", errors="replace")
    err_text = err.decode("utf-8", errors="replace")
    exit_code = channel.recv_exit_status()
    if check and exit_code != 0:
        raise RuntimeError(f"Remote command failed (exit={exit_code}): {cmd}\nSTDOUT:\n{out_text}\nSTDERR:\n{err_text}")
    return out_text


def upload_bytes_over_ssh(
    client: paramiko.SSHClient,
    password: str,
    remote_path: str,
    payload: bytes,
) -> None:
    last_err: Exception | None = None
    for attempt in range(1, 4):
        try:
            chan = client.get_transport().open_session()
            chan.exec_command(f"cat > '{remote_path}'")
            mv = memoryview(payload)
            chunk = 32768
            sent = 0
            next_log = 2 * 1024 * 1024
            for offset in range(0, len(mv), chunk):
                chan.sendall(mv[offset:offset + chunk])
                sent += min(chunk, len(mv) - offset)
                if len(mv) > 1024 * 1024 and sent >= next_log:
                    print(f"[deploy] Uploaded {sent / (1024 * 1024):.2f}/{len(mv) / (1024 * 1024):.2f} MiB...", flush=True)
                    next_log += 2 * 1024 * 1024
            chan.shutdown_write()
            exit_code = chan.recv_exit_status()
            chan.close()
            if exit_code != 0:
                raise RuntimeError(f"Remote cat exited {exit_code} for {remote_path}")
            return
        except Exception as exc:
            last_err = exc
            print(f"[deploy] Upload attempt {attempt}/3 failed for {remote_path}: {exc}", flush=True)
            if attempt < 3:
                try:
                    client.close()
                except Exception:
                    pass
                client.connect(REMOTE_HOST, username=REMOTE_USER, password=password, timeout=30)
                if client.get_transport() is not None:
                    client.get_transport().set_keepalive(15)
    raise RuntimeError(f"Upload failed after 3 attempts: {last_err}")


def probe_remote_base_release(client: paramiko.SSHClient, requested_base: str):
    if requested_base == "none":
        return None, None, {}, {}
    probe_py = r"""
import hashlib, json, os, sys, zipfile
from pathlib import Path

root = Path(sys.argv[1])
requested = sys.argv[2]
def packaged_jar(rel_dir: Path):
    src = rel_dir / "src"
    jars = sorted((src / "siliconhegemony-backend/build/libs").glob("siliconhegemony-*.jar"))
    if len(jars) == 1 and (src / "silicon-hegemony-WebGL/out/index.html").is_file():
        return jars[0].relative_to(src).as_posix()
    return None

base_dir = None
jar_rel = None
if requested and requested != "auto":
    cand = root / requested
    jar_rel = packaged_jar(cand)
    if jar_rel:
        base_dir = cand
else:
    if root.is_dir():
        for cand in sorted(root.iterdir(), key=lambda p: p.name, reverse=True):
            jar_rel = packaged_jar(cand)
            if jar_rel:
                base_dir = cand
                break

if base_dir is None:
    print(json.dumps({"base": None}))
    sys.exit(0)

src_root = base_dir / "src"
file_hashes = {}
for r, ds, fs in os.walk(src_root):
    ds.sort()
    for fn in sorted(fs):
        p = Path(r) / fn
        rel = p.relative_to(src_root).as_posix()
        if rel == jar_rel:
            continue
        h = hashlib.sha256()
        with p.open("rb") as f:
            for chunk in iter(lambda: f.read(262144), b""):
                h.update(chunk)
        file_hashes[rel] = h.hexdigest()

jar_entries = {}
with zipfile.ZipFile(src_root / jar_rel, "r") as zf:
    for info in zf.infolist():
        if not info.is_dir():
            jar_entries[info.filename] = [info.CRC, info.file_size]

print(json.dumps({"base": base_dir.name, "jar_rel": jar_rel, "files": file_hashes, "jar_entries": jar_entries}, separators=(",", ":")))
"""
    cmd = f"python3 - {shlex.quote(REMOTE_RELEASE_ROOT)} {shlex.quote(requested_base)} <<'PYEOF'\n{probe_py}\nPYEOF"
    out = run_ssh(client, cmd)
    parsed = json.loads(out.strip())
    if not parsed.get("base"):
        return None, None, {}, {}
    return parsed["base"], parsed["jar_rel"], parsed["files"], parsed["jar_entries"]


REMOTE_APPLY_DELTA_PY = r"""
import hashlib, json, os, shutil, sys, tarfile, zipfile
from pathlib import Path

base_src = Path(sys.argv[1])
delta_tar = Path(sys.argv[2])
target_src = Path(sys.argv[3])

target_src.mkdir()

tmp_extract = target_src.parent / "_delta_extract"
tmp_extract.mkdir()

with tarfile.open(delta_tar, "r:gz") as tf:
    tf.extractall(tmp_extract)

manifest = json.loads((tmp_extract / "delta-manifest.json").read_text(encoding="utf-8"))
expected_files = manifest["expected_files"]
changed_set = set(manifest["changed_files"])

for rel, expected_sha in expected_files.items():
    dst = target_src / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    if rel in changed_set:
        shutil.copy2(tmp_extract / "files" / rel, dst)
    else:
        shutil.copy2(base_src / rel, dst)
    h = hashlib.sha256()
    with dst.open("rb") as f:
        for chunk in iter(lambda: f.read(262144), b""):
            h.update(chunk)
    actual_sha = h.hexdigest()
    if actual_sha != expected_sha:
        raise RuntimeError(f"SHA256 mismatch on {rel}: expected={expected_sha} actual={actual_sha}")

jar_rel = manifest["jar_rel"]
base_jar = base_src / manifest["base_jar_rel"]
target_jar = target_src / jar_rel
target_jar.parent.mkdir(parents=True, exist_ok=True)
changed_jar = set(manifest["changed_jar_entries"])

with zipfile.ZipFile(base_jar, "r") as zin, zipfile.ZipFile(target_jar, "w") as zout:
    for rec in manifest["jar_plan"]:
        name = rec["name"]
        zi = zipfile.ZipInfo(name, tuple(rec["date_time"]))
        zi.compress_type = rec["compress_type"]
        zi.external_attr = rec["external_attr"]
        if name.endswith("/"):
            zout.writestr(zi, b"", compress_type=zipfile.ZIP_STORED)
            continue
        if name in changed_jar:
            raw = (tmp_extract / "jar_entries" / name).read_bytes()
        else:
            raw = zin.read(name)
        zout.writestr(zi, raw, compress_type=rec["compress_type"])

# Verify every single entry in reconstructed bootJar matches local CRC32, size and compress_type
with zipfile.ZipFile(target_jar, "r") as zcheck:
    infos = {i.filename: i for i in zcheck.infolist()}
    for rec in manifest["jar_plan"]:
        name = rec["name"]
        info = infos.get(name)
        if info is None:
            raise RuntimeError(f"Missing JAR entry: {name}")
        if not name.endswith("/"):
            if info.CRC != rec["crc"] or info.file_size != rec["size"] or info.compress_type != rec["compress_type"]:
                raise RuntimeError(f"JAR entry mismatch on {name}: got={(info.CRC, info.file_size, info.compress_type)} expected={(rec['crc'], rec['size'], rec['compress_type'])}")

shutil.rmtree(tmp_extract)
print(f"Verified {len(expected_files)} files + {len(manifest['jar_plan'])} JAR entries successfully.")
"""


def connect_ssh(client: paramiko.SSHClient, password: str) -> None:
    client.load_system_host_keys(str(Path.home() / ".ssh/known_hosts"))
    client.connect(
        REMOTE_HOST,
        username=REMOTE_USER,
        password=password,
        look_for_keys=False,
        allow_agent=False,
        timeout=15,
    )
    client.get_transport().set_keepalive(15)


def verify_public_release(origin: str, tag: str) -> dict:
    probe = Path(__file__).with_name("verify-public-release.mjs")
    result = subprocess.run(
        ["node", str(probe), origin, VERSION, tag], capture_output=True, text=True, timeout=70, check=False,
    )
    if result.returncode:
        raise RuntimeError(f"Public release verification failed at {origin}: {result.stderr.strip()}")
    return json.loads(result.stdout)


def publish_release(web_output: Path, tag: str, delta_from: str, password: str, public_origin: str) -> None:
    app = verify_artifacts(web_output, BACKEND_JAR_PATH, VERSION)
    write_web_metadata(web_output, VERSION, tag, app)
    components = build_sbom(REPO_ROOT, BACKEND_JAR_PATH, VERSION, tag)
    local_files = collect_local_files(web_output)
    manifest = K8S_MANIFEST_PATH.read_text(encoding="utf-8").replace("__IMAGE_TAG__", tag).encode("utf-8")
    print(f"[deploy] Release contract verified for {VERSION} (frontend, lockfiles, backend JAR and SBOM)", flush=True)

    with paramiko.SSHClient() as client:
        connect_ssh(client, password)
        def run(cmd, check=True):
            return run_ssh(client, cmd, check=check)
        rel_dir = f"{REMOTE_RELEASE_ROOT}/{tag}"
        run(f"umask 077; mkdir '{rel_dir}'")
        for role in ("backend", "web"):
            image = shlex.quote(f"{REPO}-{role}:{tag}")
            run(f"if docker image inspect {image} >/dev/null 2>&1 || ctr -n k8s.io images ls -q | grep -Fxq {image}; "
                "then echo 'The release image tag already exists' >&2; exit 1; fi")

        base, base_jar, remote_file_hashes, remote_jar_entries = probe_remote_base_release(client, delta_from)
        if base and base != tag:
            data, digest, meta = build_delta_tarball(local_files, base_jar, remote_file_hashes, remote_jar_entries)
            archive = f"{rel_dir}/delta.tar.gz"
            print(f"[deploy] Delta from {base}: {len(meta['changed_files'])} files, "
                  f"{len(meta['changed_jar_entries'])} JAR entries, {len(data) / (1024 * 1024):.2f} MiB", flush=True)
            upload_bytes_over_ssh(client, password, archive, data)
            if run(f"sha256sum '{archive}'").split()[0] != digest:
                raise RuntimeError("Delta archive SHA-256 does not match")
            result = run(f"python3 - '{REMOTE_RELEASE_ROOT}/{base}/src' '{archive}' '{rel_dir}/src' <<'PYEOF'\n"
                         f"{REMOTE_APPLY_DELTA_PY}\nPYEOF")
            print("[deploy]", result.strip(), flush=True)
        else:
            data, digest = build_full_source_tarball(local_files)
            archive = f"{rel_dir}/source.tar.gz"
            print(f"[deploy] Full artifact archive: {len(data) / (1024*1024):.2f} MiB", flush=True)
            upload_bytes_over_ssh(client, password, archive, data)
            if run(f"sha256sum '{archive}'").split()[0] != digest:
                raise RuntimeError("Artifact archive SHA-256 does not match")
            run(f"mkdir '{rel_dir}/src' && tar -xzf '{archive}' -C '{rel_dir}/src'")

        upload_bytes_over_ssh(client, password, f"{rel_dir}/manifest.yaml", manifest)
        upload_bytes_over_ssh(client, password, f"{rel_dir}/sbom.cdx.json", components)
        dockerfiles = {"backend": "siliconhegemony-backend/Dockerfile", "web": "silicon-hegemony-WebGL/Dockerfile"}
        builds = {}
        for role, dockerfile in dockerfiles.items():
            image = f"{REPO}-{role}:{tag}"
            tar_path = f"{rel_dir}/silicon-hegemony-{role}.tar"
            print(f"[deploy] Building and importing ARM64 {role} image", flush=True)
            run(f"docker build --pull=false --label org.opencontainers.image.version={VERSION} "
                f"-f '{rel_dir}/src/{dockerfile}' -t '{image}' '{rel_dir}/src'")
            state = json.loads(run(f"docker image inspect '{image}'"))[0]
            if state["Architecture"] != "arm64" or state["Config"]["Labels"]["org.opencontainers.image.version"] != VERSION:
                raise RuntimeError(f"The {role} image does not match ARM64 release {VERSION}")
            run(f"docker save -o '{tar_path}' '{image}' && ctr -n k8s.io images import '{tar_path}'")
            builds[role] = {"image": image, "id": state["Id"], "archiveSha256": run(f"sha256sum '{tar_path}'").split()[0]}

        print("[deploy] Checking the exact images with isolated backend storage", flush=True)
        smoke_images(run, tag, VERSION)
        print("[deploy] Candidate images pass ready, version, and bundle checks", flush=True)
        previous, web, public = deploy_images(
            run, tag, VERSION, rel_dir, lambda: verify_public_release(public_origin, tag),
        )
        record = {
            "version": VERSION,
            "tag": tag,
            "images": builds,
            "previousImages": previous,
            "sourceArchive": Path(archive).name,
            "sourceArchiveSha256": digest,
            "sbomSha256": hashlib.sha256(components).hexdigest(),
            "web": web,
            "public": public,
            "verifiedAt": datetime.now(timezone.utc).isoformat(),
        }
        receipt = (json.dumps(record, indent=2) + "\n").encode("utf-8")
        upload_bytes_over_ssh(client, password, f"{rel_dir}/release.json", receipt)
        print(f"[deploy] Released {VERSION} as {tag} in {rel_dir}", flush=True)


def main() -> int:
    parser = argparse.ArgumentParser()
    now = datetime.now(timezone(timedelta(hours=8)))
    parser.add_argument("--tag", default=f"{now:%Y%m%d-%H%M%S}-{VERSION}-prod")
    parser.add_argument("--skip-local-build", action="store_true")
    parser.add_argument("--web-output", type=Path, help="A prebuilt Next.js static export")
    parser.add_argument("--delta-from", default="auto", help="Previous release tag for delta upload, 'auto', or 'none'")
    parser.add_argument("--public-origin", default="https://silicon-hegemony.omnnu.xyz",
                        help="Public origin to verify from the deployment client")
    args = parser.parse_args()
    version_tag = re.escape(VERSION)
    if not re.fullmatch(rf"\d{{8}}-\d{{6}}-{version_tag}-(?:prod|test\.\d+|rc\.\d+)", args.tag):
        parser.error(f"Use YYYYMMDD-HHMMSS-{VERSION}-prod for the production image tag")
    if args.delta_from not in {"auto", "none"} and not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.-]*", args.delta_from):
        parser.error("Invalid base release tag")

    creds = parse_env_file(LOCAL_CREDS_FILE)
    password = creds.get("LOCAL_CMCC_DEBIAN_PASSWORD", "")
    if not password:
        raise RuntimeError(f"Missing LOCAL_CMCC_DEBIAN_PASSWORD in {LOCAL_CREDS_FILE}")

    with ExitStack() as stack:
        if not args.skip_local_build:
            build_local_backend_jar()
        if args.web_output:
            web_output = args.web_output.resolve()
        elif args.skip_local_build:
            web_output = WEBGL_OUT_DIR
        else:
            web_output = stack.enter_context(build_local_static_frontend())
        publish_release(web_output, args.tag, args.delta_from, password, args.public_origin)
    return 0


if __name__ == "__main__":
    sys.exit(main())
