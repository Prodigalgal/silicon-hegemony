# 离线制品追溯与业务版本闸

这是本机制品验收，默认不部署、不联网，不会从线上注册历史版本。版本必须为标准 x.y.z（x≥1，y/z 在 0–999）。使用真实候选的已观察 Worker 脚本路径，不能随意指定一个普通 chunk 替代这条证据。当前脚本校验该路径是独立于 HTML 引导的实际 JS 文件，无法单靠静态哈希证明浏览器真的启动它，仍需浏览器测试证据。

## 准备和校验

1. 生成真实 Web 静态导出和 JAR。保留独立可信的本地版本台账（建议通过目录权限限制谁能写、备份且不要放进 Web 目录），历史版本的台账缺失需人工从可信已发布制品补齐，不能从待校验制品反向补历史。
2. 用下面的离线命令生成候选记录。替换路径、业务版本、标签和 Worker chunk；多个 Worker 可重复提供 `--worker`。manifest 建议放在导出目录之外。示例版本仅为演示，不是发布指令。

```powershell
python deploy/release_contract.py manifest --web .local/web --jar .local/backend.jar --version 4.2.7 --image-tag 20400102-030405-4.2.7-rc.1 --worker _next/static/chunks/123.actual-worker.js --manifest .local/4.2.7-candidate.json
python deploy/release_contract.py verify --web .local/web --jar .local/backend.jar --version 4.2.7 --image-tag 20400102-030405-4.2.7-rc.1 --manifest .local/4.2.7-candidate.json --registry .local/trusted-release-ledger
```

3. 首次确认是**未使用的新业务版本、未绑定的新标签**且已通过离线/浏览器验收后，由授权维护者在同一命令上加 `--register`，明确登记；普通 verify 不创建台账。台账使用同目录硬链接原子发布记录，不覆盖既存内容；配置目录须在支持硬链接的文件系统上。相同字节及角色配置可以明确登记另一个候选标签；同一业务版本的内容变化或标签改绑直接拒绝。不要借新镜像标签、重建或重写 manifest 绕过版本递增。

记录包含精确 `index.html`、HTML 引导、指定 Worker chunk、全部 Web 导出文件及后端 JAR 的字节数/SHA-256，绑定业务版本和镜像标签；枚举顺序与文件系统时间戳不影响记录。`version.json` 与 Web 根的 `release-manifest.json` 是生成元数据，排除自引用。已有 Web 版本章必须匹配候选版本、标签和 app SHA-256；未盖章的静态原始导出仍可验收。公网探针另外核对真实响应。台账不是远程镜像或设备签名，不能证明真实镜像 ID、远程部署、数据库迁移、APK 或候选说明已验收。记录文件本身需要独立保全；检测依赖相同且可信的台账，删除台账会丢失历史约束。

已有公开验收脚本的三参数接口不变；将来经过发布授权后，可选再传 `--manifest <可信文件>` 检查线上入口字节、引导和指定 Worker 的真实响应哈希。远端没有暴露 JAR，本地 JAR digest 不被此公网探针当作后端字节的公网证明。旧发布流程未接入时仍须把本节离线 verify 作为入口前置步骤；它不会调用任何发布操作。
