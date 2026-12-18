import json
import shlex
import time


KUBE = "KUBECONFIG=/etc/kubernetes/admin.conf kubectl -n silicon-hegemony"
SERVICES = {"backend": 8080, "web": 80}
REPO = "docker.io/library/silicon-hegemony"


def deployments(run):
    names = " ".join(f"silicon-hegemony-{role}" for role in SERVICES)
    deployments = json.loads(run(f"{KUBE} get deployment {names} -o json"))
    return {item["metadata"]["name"].removeprefix("silicon-hegemony-"): item for item in deployments["items"]}


def container_image(deployment, role):
    containers = deployment["spec"]["template"]["spec"]["containers"]
    index = next(i for i, container in enumerate(containers) if container["name"] == role)
    return index, containers[index]["image"]


def service_urls(run):
    urls = {}
    for role, port in SERVICES.items():
        addr = run(f"{KUBE} get service silicon-hegemony-{role} -o jsonpath='{{.spec.clusterIP}}'").strip()
        urls[role] = f"http://{addr}:{port}"
    return urls


def request(run, origin, path):
    return run(f"curl -fsS --max-time 6 {shlex.quote(origin + path)}")


def wait_ready(run, origin, path):
    for attempt in range(30):
        try:
            return request(run, origin, path)
        except RuntimeError:
            if attempt == 29:
                raise
            time.sleep(1)


def verify_pair(run, urls, version, tag):
    health = json.loads(wait_ready(run, urls["backend"], "/healthz"))
    ready = json.loads(request(run, urls["backend"], "/readyz"))
    status = json.loads(request(run, urls["backend"], "/silicon-hegemony/api/mp/status"))
    if not health.get("ok") or not ready.get("ready") or health.get("version") != version or status.get("version") != version:
        raise RuntimeError(f"Backend did not report ready at {version}: {health}, {ready}")
    web = json.loads(wait_ready(run, urls["web"], "/silicon-hegemony/version.json"))
    if web["version"] != version or web["imageTag"] != tag:
        raise RuntimeError(f"Web version metadata did not match {version} ({tag}): {web}")
    index = request(run, urls["web"], "/silicon-hegemony/")
    if f'name="silicon-hegemony-version" content="{version}"' not in index:
        raise RuntimeError(f"Web entry page did not report {version}")
    app_url = shlex.quote(urls["web"] + "/silicon-hegemony/" + web["appBundle"])
    actual_sha = run(f"set -o pipefail; curl -fsS --max-time 12 {app_url} | sha256sum").split()[0]
    if actual_sha != web["appSha256"]:
        raise RuntimeError("Served application bundle differs from release metadata")
    return web


def smoke_images(run, tag, version):
    names = {role: f"silicon-hegemony-release-{role}-{tag}" for role in SERVICES}
    started = []
    try:
        origins = {}
        for role, port in SERVICES.items():
            name = shlex.quote(names[role])
            image = shlex.quote(f"{REPO}-{role}:{tag}")
            run(f"docker run --rm --detach --name {name} --publish 127.0.0.1::{port} {image}")
            started.append(name)
            address = run(f"docker port {name} {port}/tcp").strip()
            origins[role] = f"http://{address}"
        verify_pair(run, origins, version, tag)
    finally:
        for name in reversed(started):
            run(f"docker stop --time 10 {name}", check=False)


def patch_image(run, role, index, old_image, new_image):
    path = f"/spec/template/spec/containers/{index}/image"
    patch = json.dumps([
        {"op": "test", "path": path, "value": old_image},
        {"op": "replace", "path": path, "value": new_image},
    ])
    run(f"{KUBE} patch deployment silicon-hegemony-{role} --type=json -p {shlex.quote(patch)}")


def rollout_status(run, role):
    run(f"{KUBE} rollout status deployment/silicon-hegemony-{role} --timeout=180s")


def deploy_images(run, tag, version, directory, verify_public):
    previous = deployments(run)
    urls = service_urls(run)
    src = json.loads(request(run, urls["backend"], "/healthz"))
    if src.get("runningRooms", 0) or src.get("connectedPlayers", 0):
        raise RuntimeError("Online players are present at cutover; prepared images have not been rolled out")

    path = shlex.quote(f"{directory}/deployments-before.yaml")
    names = " ".join(f"silicon-hegemony-{role}" for role in SERVICES)
    run(f"umask 077; {KUBE} get deployment {names} -o yaml > {path}")
    changed = []
    try:
        for role in SERVICES:
            index, old = container_image(previous[role], role)
            new = f"{REPO}-{role}:{tag}"
            print(f"[deploy] Rolling out {role} {tag}", flush=True)
            patch_image(run, role, index, old, new)
            changed.append((role, index, old, new))
            rollout_status(run, role)
        web = verify_pair(run, urls, version, tag)
        public = verify_public()
    except Exception as failure:
        rollback_errors = []
        for role, index, old, new in reversed(changed):
            try:
                patch_image(run, role, index, new, old)
                rollout_status(run, role)
            except Exception as rollback_failure:
                rollback_errors.append(f"{role}: {rollback_failure}")
        if rollback_errors:
            raise RuntimeError("Rollout failed and rollback needs attention: " + " | ".join(rollback_errors)) from failure
        if changed:
            raise RuntimeError("Rollout failed; previous images are ready again") from failure
        raise
    path = shlex.quote(f"{directory}/deployments-after.yaml")
    run(f"umask 077; {KUBE} get deployment {names} -o yaml > {path}")
    return {role: container_image(previous[role], role)[1] for role in SERVICES}, web, public
