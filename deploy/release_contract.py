import argparse
import hashlib
import io
import json
import os
import re
import tempfile
import zipfile
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
from urllib.parse import quote


def read_version(root: Path) -> str:
    web_package = json.loads((root / "silicon-hegemony-WebGL/package.json").read_text(encoding="utf-8"))
    version = web_package["version"]
    validate_business_version(version)
    for name in ("silicon-hegemony-core", "silicon-hegemony-WebGL", "silicon-hegemony"):
        package = json.loads((root / name / "package.json").read_text(encoding="utf-8"))
        lock = json.loads((root / name / "package-lock.json").read_text(encoding="utf-8"))
        versions = [package["version"], lock["version"], lock["packages"][""]["version"]]
        core_link = lock["packages"].get("../silicon-hegemony-core")
        if core_link:
            versions.append(core_link["version"])
        if any(item != version for item in versions):
            raise ValueError(f"{name} and its lockfile must use release {version}: {versions}")
    return version


WEB_PREFIX = "/silicon-hegemony/"
CHUNK_PREFIX = "_next/static/chunks/"
ROOT_GENERATED = frozenset({"version.json", "release-manifest.json"})
SCHEMA_VERSION = 1


def validate_business_version(version: str) -> None:
    # Android versionCode uses three decimal positions for both minor and patch.
    if not isinstance(version, str) or not re.fullmatch(r"[1-9][0-9]*\.(?:0|[1-9][0-9]{0,2})\.(?:0|[1-9][0-9]{0,2})", version):
        raise ValueError(f"Expected a canonical x.y.z release version, with y and z in 0..999, got {version!r}")


def validate_image_tag(tag: str) -> None:
    if not isinstance(tag, str) or not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}", tag):
        raise ValueError(f"Invalid image tag: {tag!r}")


def _canonical_json(value) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("ascii")


def _sha256_json(value):
    return hashlib.sha256(_canonical_json(value)).hexdigest()


def _digest_file(path: Path) -> dict:
    digest = hashlib.sha256()
    total = 0
    with path.open("rb") as file:
        before = os.fstat(file.fileno())
        while block := file.read(1024 * 1024):
            total += len(block)
            digest.update(block)
        after = os.fstat(file.fileno())
    if total != before.st_size or before.st_size != after.st_size or before.st_mtime_ns != after.st_mtime_ns:
        raise ValueError(f"Artifact changed while hashing: {path}")
    return {"bytes": total, "sha256": digest.hexdigest()}


def _web_path(path: str) -> str:
    if not isinstance(path, str):
        raise ValueError("Expected an export-relative file path")
    pure = PurePosixPath(path)
    if (pure.is_absolute() or path in ("", ".") or pure.as_posix() != path
            or any(word in (".", "..") for word in pure.parts)
            or any(ord(char) < 32 or char in chr(92) + '%?#:' for char in path)):
        raise ValueError(f"Invalid export-relative file path: {path!r}")
    return path


class _BootstrapParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.scripts = []
        self.preloads = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "script":
            path = attrs.get("src")
        elif tag == "link" and (attrs.get("rel") == "modulepreload"
                                or (attrs.get("rel") == "preload" and attrs.get("as") == "script")):
            path = attrs.get("href")
        else:
            return
        if path and path.startswith(WEB_PREFIX):
            path = _web_path(path.removeprefix(WEB_PREFIX))
            if tag == "script":
                self.scripts.append(path)
            else:
                self.preloads.append(path)


def _web_files(web: Path) -> dict:
    web = web.resolve(strict=True)
    if not web.is_dir():
        raise ValueError("The Web export must be a directory")
    files = {}
    portable_names = set()
    def fail(error):
        raise error

    for folder, dirs, names in os.walk(web, followlinks=False, onerror=fail):
        for directory in dirs:
            path = Path(folder, directory)
            if path.is_symlink() or path.resolve() != path:
                raise ValueError(f"Symlink or junction in Web export: {path}")
        for name in names:
            file = Path(folder, name)
            path = _web_path(file.relative_to(web).as_posix())
            if file.is_symlink() or file.resolve() != file or not file.is_file():
                raise ValueError(f"Non-regular file in Web export: {path}")
            if path.casefold() in portable_names:
                raise ValueError(f"Case-colliding Web export file: {path}")
            portable_names.add(path.casefold())
            if path not in ROOT_GENERATED:
                files[path] = {"path": path, **_digest_file(file)}
    return files


def build_release_manifest(web: Path, jar: Path, version: str, tag: str, worker_chunks) -> dict:
    """Describe an exact local release. Worker paths must be observed or supplied by build evidence."""
    validate_business_version(version)
    validate_image_tag(tag)
    app = verify_artifacts(web, jar, version)
    index = (web / "index.html").read_text(encoding="utf-8")
    parser = _BootstrapParser()
    parser.feed(index)
    parser.close()
    if app not in parser.scripts:
        raise ValueError("The required app bundle is not an index script")
    if isinstance(worker_chunks, str):
        raise ValueError("Worker chunks must be a sequence of export-relative paths")
    workers = sorted({_web_path(path.removeprefix(WEB_PREFIX)) for path in worker_chunks or ()})
    if not workers:
        raise ValueError("At least one actual Worker chunk must be specified")
    if any(not path.startswith(CHUNK_PREFIX) or not path.endswith(".js") or path in parser.scripts
           for path in workers):
        raise ValueError("Worker chunks must be distinct JavaScript chunks, not index bootstrap scripts")
    files = _web_files(web)
    bootstrap = sorted(set(parser.scripts + parser.preloads))
    for path in bootstrap + workers:
        if path not in files or not files[path]["bytes"]:
            raise ValueError(f"Missing or empty Web manifest asset: {path}")
    record = {
        "schemaVersion": SCHEMA_VERSION,
        "version": version,
        "imageTag": tag,
        "web": {
            "index": files["index.html"],
            "appBundle": files[app],
            "bootstrap": [files[path] for path in bootstrap],
            "workerChunks": [files[path] for path in workers],
            "files": [files[path] for path in sorted(files)],
        },
        "backend": {"jar": _digest_file(jar)},
    }
    record["artifactSha256"] = _sha256_json({key: record[key] for key in ("schemaVersion", "version", "web", "backend")})
    return record


def verify_release_manifest(web: Path, jar: Path, expected: dict, *, version: str, tag: str) -> dict:
    """Compare against independent expected version, tag and manifest; never repair the inputs."""
    if not isinstance(expected, dict) or expected.get("schemaVersion") != SCHEMA_VERSION:
        raise ValueError("Expected a supported release manifest")
    if expected.get("version") != version or expected.get("imageTag") != tag:
        raise ValueError("Release version or image tag does not match the expected candidate")
    try:
        workers = [chunk["path"] for chunk in expected["web"]["workerChunks"]]
    except (KeyError, TypeError) as error:
        raise ValueError("Release manifest has no explicit Worker assets") from error
    actual = build_release_manifest(web, jar, version, tag, workers)
    if _canonical_json(actual) != _canonical_json(expected):
        raise ValueError("Release artifact bytes or required manifest fields changed")
    # Before staging, a raw Next export can legitimately have no stamp.
    # Once written, the stamp must match the candidate, even though it is not
    # part of the version identity (the same bytes can be promoted to a tag).
    stamp = web / "version.json"
    if stamp.exists():
        metadata = json.loads(stamp.read_text(encoding="utf-8"))
        app = actual["web"]["appBundle"]
        if not isinstance(metadata, dict) or any(metadata.get(key) != value for key, value in {
            "version": version, "imageTag": tag, "appBundle": app["path"], "appSha256": app["sha256"],
        }.items()):
            raise ValueError("Web version.json does not match the expected release stamp")
    return actual


def _ledger_identity(manifest: dict):
    matches = {"version": manifest["version"], "artifactSha256": manifest["artifactSha256"]}
    return matches, {**matches, "imageTag": manifest["imageTag"]}


def _read_exclusive(path: Path, data: bytes, label: str, *, required: bool):
    try:
        actual = path.read_bytes()
    except FileNotFoundError:
        if required:
            raise ValueError(f"No trusted local registration for {label}") from None
        return False
    if actual != data:
        raise ValueError(f"{label} is already bound to different release content")
    return True


def _write_once(path: Path, data: bytes, label: str):
    if _read_exclusive(path, data, label, required=False):
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    # Same-directory hard-link publishes a fully written record atomically
    # without ever replacing a winner, including concurrent candidate guards.
    fd, temporary = tempfile.mkstemp(prefix=".release-record-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        try:
            os.link(temporary, path)
        except FileExistsError:
            _read_exclusive(path, data, label, required=True)
    finally:
        os.unlink(temporary)


def guard_release_identity(registry: Path, verified: dict, *, register: bool = False):
    """Use a separately retained trusted ledger. Only enroll recomputed, verified manifests."""
    version, tag = verified["version"], verified["imageTag"]
    validate_business_version(version)
    validate_image_tag(tag)
    fingerprint = _sha256_json({key: verified[key] for key in ("schemaVersion", "version", "web", "backend")})
    if verified.get("artifactSha256") != fingerprint or verified.get("schemaVersion") != SCHEMA_VERSION:
        raise ValueError("Attempted to bind an invalid release manifest")
    version_identity, tag_identity = _ledger_identity(verified)
    checks = (
        (registry / "versions" / f"{version}.json", _canonical_json(version_identity), f"business version {version}"),
        (registry / "image-tags" / f"{tag.casefold()}.json", _canonical_json(tag_identity), f"image tag {tag}"),
    )
    for path, data, label in checks:
        _read_exclusive(path, data, label, required=not register)
    if register:
        for path, data, label in checks:
            _write_once(path, data, label)


def verify_artifacts(web: Path, jar: Path, version: str) -> str:
    index = (web / "index.html").read_text(encoding="utf-8")
    if f'name="silicon-hegemony-version" content="{version}"' not in index:
        raise ValueError(f"Exported HTML does not identify itself as {version}")
    app = re.search(r'src="/silicon-hegemony/(_next/static/chunks/pages/_app-[^"]+\.js)"', index)
    if not app or not (web / app.group(1)).is_file():
        raise ValueError("The exported app bundle referenced by index.html is missing")
    with zipfile.ZipFile(jar) as archive:
        build_info = archive.read("META-INF/build-info.properties").decode("utf-8")
    if f"build.version={version}" not in build_info.splitlines():
        raise ValueError(f"{jar.name} does not contain build version {version}")
    return app.group(1)


def write_web_metadata(web: Path, version: str, tag: str, app: str) -> None:
    metadata = {
        "version": version,
        "imageTag": tag,
        "appBundle": app,
        "appSha256": hashlib.sha256((web / app).read_bytes()).hexdigest(),
    }
    (web / "version.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")


def build_sbom(root: Path, jar_path: Path, version: str, tag: str) -> bytes:
    components = {}
    lock = json.loads((root / "silicon-hegemony-WebGL/package-lock.json").read_text(encoding="utf-8"))
    for location, package in lock["packages"].items():
        if not location or package.get("dev") or not package.get("version"):
            continue
        name = package.get("name") or location.rsplit("node_modules/", 1)[-1]
        package_version = package["version"]
        purl = f"pkg:npm/{quote(name, safe='/')}@{package_version}"
        components[purl] = {"type": "library", "name": name, "version": package_version, "purl": purl}

    with zipfile.ZipFile(jar_path) as jar:
        for entry in jar.namelist():
            if not entry.startswith("BOOT-INF/lib/") or not entry.endswith(".jar"):
                continue
            raw = jar.read(entry)
            with zipfile.ZipFile(io.BytesIO(raw)) as library:
                poms = [path for path in library.namelist() if path.startswith("META-INF/maven/") and path.endswith("/pom.properties")]
                properties = {}
                if poms:
                    properties = dict(line.split("=", 1) for line in library.read(poms[0]).decode("latin-1").splitlines()
                                      if line and not line.startswith("#") and "=" in line)
            filename = Path(entry).stem
            match = re.match(r"(.+?)-([0-9].*)$", filename)
            name = properties.get("artifactId", match.group(1) if match else filename)
            lib_version = properties.get("version", match.group(2) if match else "unknown")
            key = filename
            component = {"type": "library", "name": name, "version": lib_version,
                         "hashes": [{"alg": "SHA-256", "content": hashlib.sha256(raw).hexdigest()}]}
            if properties.get("groupId"):
                component["group"] = properties["groupId"]
                component["purl"] = f"pkg:maven/{properties['groupId']}/{name}@{lib_version}"
                key = component["purl"]
            components[key] = component

    return (json.dumps({
        "bomFormat": "CycloneDX",
        "specVersion": "1.5",
        "version": 1,
        "metadata": {
            "component": {"type": "application", "name": "silicon-hegemony", "version": version},
            "properties": [{"name": "silicon-hegemony:image-tag", "value": tag}],
        },
        "components": [components[key] for key in sorted(components)],
    }, indent=2) + "\n").encode("utf-8")


def _main():
    parser = argparse.ArgumentParser(description="Offline release artifact and business version guard")
    actions = parser.add_subparsers(dest="command", required=True)
    for command in ("manifest", "verify"):
        action = actions.add_parser(command)
        action.add_argument("--web", required=True, type=Path)
        action.add_argument("--jar", required=True, type=Path)
        action.add_argument("--version", required=True)
        action.add_argument("--image-tag", required=True)
        action.add_argument("--manifest", required=True, type=Path)
        if command == "manifest":
            action.add_argument("--worker", required=True, action="append")
        else:
            action.add_argument("--registry", required=True, type=Path)
            action.add_argument("--register", action="store_true", help="Explicitly reserve a new local candidate identity")
    args = parser.parse_args()
    try:
        export = args.web.resolve()
        output = args.manifest.resolve()
        if output.is_relative_to(export) and output != export / "release-manifest.json":
            raise ValueError("Keep the manifest outside the Web export, or use its reserved root filename")
        if args.command == "manifest":
            manifest = build_release_manifest(args.web, args.jar, args.version, args.image_tag, args.worker)
            _write_once(args.manifest, _canonical_json(manifest) + bytes([10]), "candidate manifest")
        else:
            if args.registry.resolve().is_relative_to(export):
                raise ValueError("Keep the trusted release ledger outside the Web export")
            expected = json.loads(args.manifest.read_text(encoding="utf-8"))
            manifest = verify_release_manifest(args.web, args.jar, expected, version=args.version, tag=args.image_tag)
            guard_release_identity(args.registry, manifest, register=args.register)
    except (OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile) as error:
        parser.exit(1, f"Release contract rejected: {error}{chr(10)}")
    print(json.dumps({key: manifest[key] for key in ("version", "imageTag", "artifactSha256")}))


if __name__ == "__main__":
    _main()
