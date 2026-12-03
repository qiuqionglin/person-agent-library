# person agent library · 个人 Agent 能力库

把你日常积累的**方法、提示词、工具和流程**整理成自己的一个能力库，
Claude Code、Codex、Cursor 这些助手通过一个地址就能用上；你在网页里登录过的网站，助手也能以你的身份去读。

工具会实际发送请求，流程会按步骤运行。网站的发布、提交和删除按账号授权执行，可以选择逐次确认或完全访问。

你可以把它理解成「给 AI 助手用的个人工具箱」：整理一次，以后每个助手都能用；换助手不用重新教一遍。

## 讲解视频

这段 2 分 44 秒的演示从上传一份项目交接清单开始，依次展示文档预览、助手授权、数据存放位置和部署步骤。视频带中文字幕，点播放器的音量图标可开启中文旁白。

https://github.com/user-attachments/assets/65d27713-cf4a-40f5-bc13-f3fe526960ca

[下载视频（MP4）](docs/media/person-agent-library-guide-zh-CN.mp4?raw=true) · [下载中文字幕（SRT）](docs/media/person-agent-library-guide-zh-CN.srt?raw=true)

---

## 统一资源目录与任务委派（2.2.0-alpha.2）

打开「统一资源」按类型、名称或状态查找资源。设备、Agent、应用、服务、项目、Skill、知识、Prompt 和 Workflow 各有稳定的资源 ID。调用者只看到自己有权发现的资源。原接口继续返回已有的数据结构；MCP 客户端显式传入 `discover({unified:true, query:"..."})` 可获取统一目录，也可按 `resource_types` 过滤。返回条目的 `operations` 表明可执行的动作。`load` 可读取资源说明，`invoke` 沿用授权工具及绑定的上游 MCP。仅被设备发现的软件会标为「已发现」。

| 接口 | 行为 |
| --- | --- |
| `execute` / `observe` / `interrupt` | 对已有设备任务使用统一名称。原 `device_*` 与 `relay_*` 工具继续支持。记录页可查设备、事件和产物 |
| `delegate` | 在本机已启用 Codex 的设备上执行 `summary` 或 `action_items`。参数为 `{target:{device_id},task,text,idempotency_key}`。最多 8 KiB 的原文交给该设备配置的模型提供方，返回可查询、可取消的任务 ID |
| `transfer` | `{source_task_id,target:{device_id},idempotency_key}` 把成功任务的文件实际送入另一台已授权设备的收件箱。目的端验字节数和 SHA-256，原子保存到专用目录后再发回执；可用 `observe` 核对结果 |

**本机配置。** 在设备私有配置中，可用 `share_inventory: true` 发布本机可发现的应用和 Codex MCP 服务名称。只上传名称和类型。需要 Codex 文本委派时，设置 `codex` 为已登录 Codex 的绝对可执行路径。Worker 为每项委派创建独立线程，固定初始化完成后，再用 app-server 的 `thread/sample` 处理提交的文本。工具调用样本会结束任务，原文不会作为可执行的 Codex turn 重试。需要支持该协议的本机 Codex 版本。

设备已配置的 stdio MCP 可以通过公共 Relay 调用。在 Mac 的私有 Worker 配置中，用 `mcp_queries` 绑定一个只读工具和固定参数。客户端在「统一资源 → 服务」找到它后，用 `invoke` 和资源 ID 发起查询，再用 `observe` 取得结果。设备端会重新检查 MCP 工具的只读声明并在本机调用。后续增加同类服务只需修改设备配置。配置和示例见 [Worker 使用说明](worker/README.md)。

macOS 可另外开启 `native_plist: true` 使用系统自带的 `plutil` 处理 JSON。它只接收内联数据，输出 XML 或二进制 plist。通过设备发现结果查看可调用的资源 ID。网页与桌面工具的实际调用权由各自绑定的能力决定。

Linux 接收设备只需 Node.js、Relay 地址和设备令牌。示例 [relay-receiver.service](deploy/relay-receiver.service) 使用 `/var/lib/relay-receiver/config.json`，配置文件应由服务用户持有且权限为 0600。「记录」页将任务、设备、事件、产物下载和已有使用记录放在一起。设备上的收件文件独立于服务器 24 小时的任务结果保留期。

## 跨设备任务与产物（2.1.0-alpha.1）

在网页的「设备与工具」中，所有者可以把一台安装了 Worker 的 Mac 绑定给指定 Agent。该 Agent 在任意电脑通过同一个 `/mcp` 查询设备、提交转换任务、取回文件。设备上线后会自动发现工具目录中新增的 WASI Preview 1 命令模块。软件包无需专用 Relay 插件或重新部署服务器。

**服务端**使用 Node.js 24，设备任务写入数据目录下独立的 `worker-jobs.sqlite`。Mac 主动连接 `/ws/v1/worker` 接收任务和取消通知，请求内容及文件通过已认证的 HTTPS 领取与交付。WSS 中断时自动回到 HTTPS 轮询，恢复后重新连接。反向代理配置见 [deploy/nginx.conf](deploy/nginx.conf)。一次输入最多 32 KiB UTF-8 文本，输出最多 1 MiB。任务结果保留 24 小时，可在设备页面下载，或用 MCP 资源 API 读取。文档工作进程不继承宿主环境变量，也不挂载家目录或第三方账号凭据。

**设备安装。** 在 Mac 安装 Node.js 和 [Wasmtime](https://github.com/bytecodealliance/wasmtime/releases)，建立当前用户专用的工具目录。网站创建绑定时仅显示一次设备令牌，填入本地权限为 `0600` 的 JSON 文件。`wasmtime` 和 `tools_dir` 要换成真实绝对路径。

```json
{
  "origin": "https://relay.example.org",
  "token": "<设备页生成的令牌>",
  "wasmtime": "/absolute/path/to/wasmtime",
  "tools_dir": "/absolute/path/to/my-wasi-tools"
}
```

将受信来源的命令模块放入 `tools_dir`，例如 `goat.wasm`。可放置同名的 `goat.json` 声明文件名、MIME 类型和说明；只有 WASI 命令文件也可被发现，默认结果类型为文本。通过下列命令检查配置并注册 Mac 登录自启。

```sh
node worker/worker.mjs check "/absolute/path/config.json"
worker/install-macos.sh "/absolute/path/config.json"
```

| MCP 工具 | 用法 |
| --- | --- |
| `device_tools` | 取得当前 Agent 可访问的设备、在线状态和工具清单 |
| `device_run` | 传入 `device_id`、`tool_id`、`args`、`input`、`request_id`。同一任务重试沿用原标识和参数，返回同一 `task_id` |
| `device_result` | 传入 `task_id` 查询状态。成功时获取文件引用及 SHA-256，`include_data: true` 可直接取回 Base64 字节 |

V2 客户端可用以下接口执行任务。旧的 `device_run` 和 `device_result` 继续可用。

| MCP 工具 | 输入与行为 |
| --- | --- |
| `relay_execute` | 传入 `target.device_id`、`action:{type:"wasi.run",id,args,input}` 和稳定的 `idempotency_key`。也可用 `action.input_task_id` 代替 `input`，直接引用同一 Agent 仍有权读取的任务产物（UTF-8 文本、CSV、JSON，最大 32 KiB） |
| `relay_observe` | 传入 `task_id` 和可选 `after` 游标。响应含按序事件、当前状态和 `next_cursor`。断线后携带上次游标继续读 |
| `relay_interrupt` | 传入 `task_id`。排队任务立刻取消；已领取的任务先进入 `cancelling`，收到设备结束回执后才显示 `cancelled`。超时未确认会显示 `expired` |

所有者可在「设备与工具 → 最近任务」查看事件、取消任务或把成功产物归档到资料库。重复归档同一任务只生成一份资料，默认不向 Agent 启用。启用托管 Git 资料仓的部署沿用原件同步流程；界面区分已同步和待同步。旧任务第一次打开时显示迁移快照，从本次更新起记录实际状态变化。

本次交付覆盖方案第 5、7、10、11、12、15 章中的设备任务闭环。通用 Session、具名本机账号适配器、更多原生 Runtime、大文件分块和候选 Skill 评测在后续阶段验收。本版的 WSS 用于唤醒，任务、回执和文件仍通过 HTTPS 交付。

发布验收可以在临时数据目录运行 `node scripts/worker-events-check.mjs`、`node scripts/worker-jobs-check.mjs`、`node scripts/worker-archive-check.mjs`。使用 `node scripts/worker-channel-check.mjs /绝对路径/wasmtime` 验证真实计算的中断、断线回退与重连。

可用 Go 的 `GOOS=wasip1 GOARCH=wasm` 从源码编译 `gofmt` 或 [GoAT](https://github.com/blampe/goat) 等支持标准输入/输出的工具。GoAT 将 ASCII 图形转为 SVG，元数据可使用 `{"description":"ASCII 图形转为 SVG","mime_type":"image/svg+xml","filename":"diagram.svg"}`。新模块放入目录后由下一次轮询登记。需要本机登录态的应用应通过单独授权的适配器接入；文档 Worker 处理无凭据的输入和输出。

## 三种用法

| 你想做什么 | 怎么做 |
| --- | --- |
| 在自己电脑上用 | 用 Docker 起一份（见下方），或者用 Node 直接运行 |
| 放到一台服务器上，自己随时访问 | 用下面的 Docker / systemd + Nginx 方案 |
| 让同事朋友也各用一份 | 把仓库分享出去（或做成镜像），每人各自部署、各自的账号和数据互不相干 |

> GitHub Pages 只能托管静态网页，Relay 需要一直运行的后端和数据库，所以不能放在 Pages 上。
> 仓库里带了 GitHub Actions：推送 tag 会自动打包 Docker 镜像发布到 `ghcr.io`，别人一条命令就能拉取部署。

## 用 Docker 部署（推荐）

```bash
git clone https://github.com/qiuqionglin/person-agent-library.git relay
cd relay
cp .env.example .env          # 改成你自己的配置
docker compose up -d
```

打开 `http://127.0.0.1:7077`，第一次会引导你设置账号。默认只监听本机，对外访问请按下面配置 HTTPS。

**维护者发布版本镜像后**，也可以从 GitHub Container Registry 启动服务。带文档预览的部署请使用上面的 Compose 配置。

```bash
docker run -d --name relay --restart unless-stopped \
  -p 127.0.0.1:7077:7077 \
  -v relay-data:/data \
  -e PUBLIC_URL=https://relay.example.com \
  -e APP_ORIGIN=https://relay.example.com \
  -e TRUST_PROXY=1 \
  ghcr.io/qiuqionglin/person-agent-library:latest
```

## 不用 Docker

```bash
git clone https://github.com/qiuqionglin/person-agent-library.git relay && cd relay
cp .env.example .env
npm ci --omit=dev
node server.mjs
```

服务器上长期运行用 `deploy/` 里的 systemd 服务；对外访问用 `deploy/nginx.conf`（已包含 HTTPS、MCP 长连接、远程浏览器长轮询的配置）。

在 Debian 或 Ubuntu 上使用 systemd 部署时，运行以下命令启用 PDF 和 Office 分页预览。服务假设项目位于 `/opt/relay`，主应用的组为 `relay`。Docker Compose 已配置相同的独立预览服务。

```bash
sudo apt-get install python3 poppler-utils libreoffice-writer libreoffice-calc libreoffice-impress fonts-noto-cjk fonts-liberation unzip
sudo install -d -m 0755 -o root -g root /var/lib/relay-preview-root
sudo install -m 0644 deploy/relay-preview.service /etc/systemd/system/relay-preview.service
sudo systemctl daemon-reload
sudo systemctl enable --now relay-preview
```

首次启动：

- 不设账号：打开网页完成首次设置（推荐）。
- 自动化部署：设置 `OWNER_EMAIL` + `OWNER_PASSWORD` 直接建号。
- 想先看看长什么样：`DEMO=1 npm run demo` 会带一套示例数据，登录后在「设置」里可以一键清空。

网站登录功能需要服务器上有 Chrome / Chromium：Docker 镜像已内置；本机部署会自动查找，也可以用 `CHROME_PATH` 指定。

## 框架与个人数据

本仓库以 MIT 许可证发布服务端、网页、文档预览服务、Mac 浏览器连接程序、部署脚本和内置示例。每个自建实例由部署者创建自己的账号并配置存储。

| 存放位置 | 内容 |
| --- | --- |
| 独立的私有 GitHub 资料仓库（可选） | Skill、Prompt、工具与工作流定义、资料正文、文档原件、收藏链接和集合。网站书签同步到 `sites.json`。 |
| 服务器的 `DATA_DIR` | `relay.db`、账号与 Agent 授权、服务器会话、文档缓存和实例密钥。Docker Compose 使用单独的 `relay-data` 卷。 |
| 用户的 Mac（本机浏览器模式） | 日常或专用 Chrome 的网站登录状态，以及本机 Relay 服务的账号绑定。 |

需要 GitHub 同步时，创建自己的私有资料仓库，并在 Relay 的 GitHub 设置里连接它。采用部署密钥的配置示例见 [deploy/relay.env.example](deploy/relay.env.example)。备份和部署凭证放在源码目录以外。

## GitHub Actions

`.github/workflows/test.yml` 在主分支推送和拉取请求时运行测试。维护者可以通过发布 `v*` 标签或手动运行 `publish.yml`，将 Docker 镜像推送到 `ghcr.io/<owner>/<repo>`。

## 备份与恢复

备份整个 `DATA_DIR`，其中包含数据库 `relay.db`、加密密钥 `secret.key` 和上传的文档原件 `documents/`。

```bash
# Docker 部署
docker run --rm -v relay-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/relay-backup.tgz -C /data .
# 恢复
docker run --rm -v relay-data:/data -v "$PWD":/backup alpine \
  sh -c "tar xzf /backup/relay-backup.tgz -C /data"
```

网页「设置与备份」可以导出完整备份，包含能力、集合和本机的文档原件。迁移到新机器后重新连接账号。

## 收藏文档和链接

在能力库点「存资料」上传文件或粘贴文档网址。可以填写标题、备注和集合。每个文件最多 20 MiB。启用 GitHub 资料仓库后，原件保存在仓库的 `documents/<SHA-256>/<原文件名>`，能力与资料详情按类型保存在各自的文件夹。Relay 在服务器的 `DATA_DIR/documents/` 缓存原件，在 `relay.db` 建立检索索引。缓存缺失时会从仓库恢复。

在「能力库 → 资料」打开条目，点「预览原件」。PDF（含扫描件）、DOCX、PPTX、XLSX 可逐页查看、跳页和缩放。PNG、JPEG、GIF、WebP 可直接看图。TXT、Markdown、CSV、TSV 可按原文阅读，长文本会分段。预览沿用网页的登录权限。分页渲染在服务器的独立进程中完成，读取当前原件，无需第三方在线文档服务。加密、损坏或暂不支持的文件可点「下载原件」。链接条目点「打开原文」前往来源网站。

PDF、DOCX、Markdown、TXT、CSV、TSV 还会尝试提取正文供检索。使用 Node 自行部署时，`pdftotext`（poppler-utils）和 `unzip` 分别用于提取 PDF 和 DOCX 正文。

勾选允许 Agent 读取后，有集合权限的 Agent 可以通过 `load` 读取链接、备注和提取的正文，并通过 MCP 资源读取原件。能力 ZIP 和完整 JSON 备份同样包含文档原件。

## 用 GitHub 当存储后端

自托管服务器可用专属私有数据仓库作为资料库。为该仓库配置可写 Deploy key，把私钥留在服务器并为 SSH 配置已验证的 GitHub 主机公钥。在 `deploy/relay.env.example` 的示例中填写 `RELAY_GIT_REPO`、`RELAY_GIT_BRANCH` 和 `RELAY_GIT_SSH_COMMAND` 并重启 Relay。服务器需安装 Git 与 OpenSSH 客户端。网页保存资料会等待 GitHub 确认提交，断网时先暂存并自动重试。仓库首页的 `资料目录.md` 列出内容与原件。新实例连接原仓库即可重建资料和预览缓存。登录密码、访问令牌、Cookie 和运行日志保留在服务器。

GitHub 不能运行 Relay 本身（MCP 端点、浏览器登录、定时任务都需要一个常驻进程），但可以把**数据**存进 GitHub 私有仓库，让 GitHub 当后端存储：

1. 准备一个**私有**仓库。可以新建，也可以用已有仓库的一个独立分支（例如代码仓库的 `relay-data` 分支，不影响代码）。
2. 生成细粒度访问令牌：只选这个仓库，权限给 **Contents: Read and write**，其它都不用勾。
3. 网页「设置 → GitHub 同步」填仓库（`用户名/仓库名`）、分支和令牌，点「连接并检查」，再点「立即同步」。
4. 换一台机器：装好 Relay，填同样的仓库、分支和令牌，「立即同步」即可恢复。

仓库里的内容就是「导出全部能力」的文件夹结构：`skills/<名称>/SKILL.md` 是标准 Skill 格式，`prompts/`、`tools/`、`workflows/`、`resources/` 各就各位，`sites.json` 是网站收藏，`manifest.json` 记录集合。可以直接在 GitHub 网页上看、改、diff；每次同步是一个提交，历史可回滚。

**双向同步**（按每个能力比较本机、仓库和上次同步时的状态）：

| 情况 | 结果 |
| --- | --- |
| 只有本机改了 | 推到仓库 |
| 只有仓库改了（比如在 GitHub 网页上编辑） | 拉到本机，本机旧内容进历史版本 |
| 两边都改了 | 以仓库为准；本机那份另存为「（本机冲突副本）」，两份都保留 |
| 一边删除、另一边没动 | 两边一起删（本机进回收站，仓库可在提交历史里找回） |
| 一边删除、另一边改过 | 保留改过的那份 |
| 在 GitHub 上新建普通 Skill 文件夹（只有 SKILL.md） | 导入本机，并补上 relay.json |

- **自动同步**：本机有改动约 30 秒内提交一次；没有改动时每 5 分钟取一次仓库里别处的改动。两边都没变不会产生提交，也不会下载文件。
- **改名不搬家**：同一个能力始终在原来的文件夹，改名只改 relay.json 里的名称。
- **不会上传**：密码、API Key、上游凭证、网站 Cookie 和登录状态，也不写时间戳和版本号（历史由 Git 提交记录承担）。网站只同步名称与地址，新机器上需要重新登录。
- 仓库里 Relay 不认识的文件（图片等二进制、超过 2 MiB 的文件、其它目录）原样保留，不会被同步删掉。
- 服务器直连 GitHub 超时时，设置 `HTTPS_PROXY`（或 `GITHUB_PROXY`），请求会走代理隧道。

## Agent 看到的工具

| 工具 | 作用 |
| --- | --- |
| `discover` | 按任务/关键词搜索被授权的能力 |
| `load` | 加载完整说明与**调用参数**（`invocation` 字段：上游工具与 schema / HTTP 参数 / Workflow 输入） |
| `read_resource` | 读取附属文件 |
| `invoke` | **真实执行**：MCP 转上游、HTTP 请求接口、Workflow 逐步运行、Prompt 填充变量 |
| `check_approval` | 查看「待确认」请求的状态与执行结果 |
| `run_status` | 查看某次 Workflow 每一步的输入 / 输出 / 错误 |
| `list_sites` | 列出授权给此 Agent 的网站账号与状态 |
| `site_read` | 用你的登录会话打开页面，返回正文与站内链接 |
| `site_fetch` | 以你的账号调用站内接口，遵循该账号的操作权限 |
| `list_collections` | 列出集合与可发现数量 |

同时暴露 MCP 的 `resources/*`（附属文件）与 `prompts/*`（Prompt 模板，自动识别 `{{变量}}`）。

## 能力怎么"真的能用"

在能力详情的「执行配置 / 执行步骤」里配置一种执行方式：

- **上游 MCP 服务**：Streamable HTTP、SSE，或本地命令（`npx …`，在服务器上运行）。支持请求头 / 环境变量（加密保存），可「测试连接」读取上游工具列表，也可只暴露其中一个工具。
- **HTTP 接口**：`GET/POST/…` + 地址模板（`{{参数}}`）+ 参数表 + 请求体模板 + 请求头（加密）。JSON 返回结构化数据，XML / HTML 返回正文。
- **Workflow**：按步骤调用能力、抓取网页、拼接文本；步骤间用 `{{inputs.x}}`、`{{steps.id.output}}` 引用；可设置定时（`30m`、`6h`、`1d`、`daily@09:00`、`weekly:mon@09:00`），每次运行可在「运行记录」里查看每一步。
- **每次调用需我确认**：勾选后，Agent 调用会生成审批请求，你批准后才真正执行。

示例数据里 arXiv 检索、GitHub 仓库检索（真实 API）、相关工作调研流程、每周论文追踪开箱可用。

## 网站与账号

在「网站与账号」选择网站和账号，点 **在本机 Chrome 打开官网**，在官网完成登录。绑定账号专用窗口后，按钮会打开该账号的专用 Chrome，Agent 使用同一份浏览器资料。使用日常 Chrome 的账号会在你平时的浏览器打开官网。也可以点击网站名称下方的网址。编辑网站时可以指定登录路径，例如 Codeforces 的 `/enter`。

账号下方单独显示 Agent 的浏览器连接状态。「待 Chrome 授权」表示日常 Chrome 需要你允许 Agent 连接。「Agent 已连上浏览器」表示本机工具已连接，账号是否登录可在官网查看。

关闭 Relay 网页后，公网服务和 Mac 的账号绑定继续有效。退出 Chrome 后，Mac 本机服务保持待命。下次使用已绑定账号时，它会重新打开对应的 Chrome 并按该账号的授权连接网站。Mac 睡眠或关机期间，公网能力库仍可访问；本机网站操作在 Mac 唤醒并登录后可继续。第三方网站决定自己登录会话的有效期。

网站账号支持四种 Agent 连接方式。

1. **服务器浏览器**。选择「连接服务器会话」会在服务器上启动 Chromium。完成登录后，可以将该网站的会话加密保存，给服务器上的 Agent 使用。
2. **API 凭证**：填写 API Key / Token（以请求头形式加密保存），Agent 通过 `site_fetch` 以该身份请求站内接口。
3. **公开访问**：无需登录，只读公开页面。
4. **本机浏览器**：登录、读取和页面操作均在 Mac 的 Chrome 中完成。日常 Chrome 可以沿用该浏览器已有的登录状态，账号专用窗口为每个账号单独保存会话。知晓地址与账号授权的 Relay 服务器负责首次配对，页面正文、输入内容和浏览器 Cookie 留在本机操作链路中。

在装有 Chrome、Node、npm 和 Codex 的 Mac 上，运行 `RELAY_DEVICE_ORIGIN=https://你的Relay地址 RELAY_DEVICE_AGENT=你的AgentID ./device/install-macos.sh`。安装程序保存该 Relay 的登录链接验证公钥，注册本机链接、登录时自动启动的服务和 `relay_local_browser` MCP。本机服务通过当前用户专用的 Unix 套接字调用浏览器。在网站账号下点「连接本机 Agent → 沿用日常 Chrome」可复用本机登录态。首次授权 Agent 控制日常 Chrome 时，需要在 Chrome 的 `chrome://inspect/#remote-debugging` 中启用并允许连接。同一处也可选择账号专用窗口。

Agent 可使用本机 MCP 的 `list_accounts`、`open_site`、`read_page`、`click` 和 `fill`。本机已经绑定的账号可以在 Relay 离线时继续使用上次同步的授权。Mac 重新连上 Relay 后会同步权限和撤销状态。「可提交」会在 Mac 上逐次确认页面操作，「完全访问」直接执行。登录密码和验证码由用户在浏览器中输入。

「可提交」需要逐次批准，在服务器模式下到「待确认」处理，在本机模式下由 Mac 弹窗确认。「完全访问」允许勾选的 Agent 在这个账号已有的站内权限内直接执行操作。新账号默认只读，公开访问方式只支持读取。浏览器会话保存在对应设备上，其有效期由目标网站决定。

## 数据与安全

- 密码用 scrypt 哈希；Cookie / 上游凭证 / API Key 用 AES-256-GCM 加密，主密钥在 `data/secret.key`（权限 600），也可用 `RELAY_SECRET_KEY`（64 位十六进制）指定。
- 出站请求统一经 `src/net.mjs`：默认**禁止访问内网与本机地址**（SSRF 防护），可设 `ALLOW_PRIVATE_NETWORK=1` 放开（自建内网服务时需要）；有超时、响应大小上限、重定向逐跳校验。
- 登录失败限速；修改密码会让其它设备下线；「设置」里能看到并退出登录设备。
- 删除的能力进回收站保留 30 天，可恢复或彻底删除。
- 备份导出全部能力 / 集合 / Agent 授权 / 网站配置，**不含**密码、令牌、Cookie 与上游凭证。

## 架构

```
public/            单页前端（原生 JS，无构建步骤）
src/
  config.mjs       配置
  server.mjs       HTTP 入口、静态资源、关闭清理
  db.mjs           JSON 文档存储
  store.mjs        数据表、种子数据、首次设置、旧数据迁移
  auth.mjs         登录会话、令牌、授权码、改密、登录设备
  secrets.mjs      凭证加密（AES-256-GCM）
  net.mjs          出站请求（SSRF 防护、超时、大小限制、HTML→正文）
  library.mjs      能力/集合/Agent/网站的领域逻辑与权限判定
  upstream.mjs     上游 MCP 连接池与 HTTP 工具调用
  workflow.mjs     Workflow 执行引擎与定时调度
  executor.mjs     统一执行入口（权限 → 审批 → 执行 → 记录）
  sites.mjs        网站读取、站内接口、网站操作审批、会话检查
  browser.mjs      Chromium/CDP：远程登录画面、页面读取、会话检测
  importer.mjs     导入解析（链接抓取 / Skill 文件夹 / MCP 配置）、导出、备份
  api.mjs          /api/* 接口
  mcp.mjs          /mcp MCP 服务端（Streamable HTTP）
  oauth.mjs        OAuth 授权服务器（DCR、PKCE、refresh）
scripts/
  selftest.mjs     54 项后端自检
  exec-check.mjs   27 项真实执行验证（SDK 客户端 → MCP → 上游 / HTTP / Workflow / 审批 / 网站）
  browser-check.mjs 13 项浏览器登录端到端（本地测试站）
  sdk-check.mjs    官方 MCP SDK 客户端联调
  ui-smoke.mjs     headless Chrome 走 32 步界面流程并截图
  boot-check.mjs   启动失败场景（白屏保护）
  fixtures/        测试用上游 MCP 服务
```

数据默认在 `data/`。上传的原件按内容摘要存放于 `documents/` 子目录，`DATA_DIR` 可改。

## 权限模型

1. **能力**：`enabled` 关闭后任何 Agent 都发现不了；删除进回收站。
2. **集合**：Agent 配置 `allRead` 或限定集合，决定能发现什么。
3. **调用**：只有 MCP / Workflow 能执行，且必须在该 Agent 的 `exec` 白名单、执行配置完整；否则 `invoke` 返回 `blocked`。
4. **审批**：能力可设「每次调用需确认」。网站账号可选择逐次确认或完全访问。
5. **网站**：账号的 `grants` 决定哪个 Agent 能用，`scope` 决定只读 / 可提交，`state`（未连接 / 已连接 / 过期 / 断开）决定能否使用。

判定集中在 `src/library.mjs`（`authorized` / `execAllowed` / `checkSiteOperation`）与 `src/executor.mjs`，网页试用与 MCP 端点共用同一套逻辑。

## 配置项

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` / `HOST` | `7077` / `0.0.0.0` | 监听地址 |
| `APP_ORIGIN` / `PUBLIC_URL` | `http://localhost:<PORT>` | 站点地址 / 写进安装命令的对外地址 |
| `DATA_DIR` | `./data` | 数据目录 |
| `DEMO` | `false` | 演示模式（示例数据 + 默认账号提醒修改） |
| `SEED` | `true` | 空库时写入示例数据 |
| `OWNER_EMAIL` / `OWNER_PASSWORD` / `OWNER_NAME` | — | 首次建号（不设则在网页完成首次设置） |
| `RELAY_SECRET_KEY` | 自动生成 | 凭证加密主密钥（64 位十六进制） |
| `ALLOW_PRIVATE_NETWORK` | `false` | 允许出站访问内网 / 本机地址 |
| `OUTBOUND_TIMEOUT_MS` / `OUTBOUND_MAX_BYTES` | `20000` / `2 MiB` | 出站请求限制 |
| `UPSTREAM_TIMEOUT_MS` / `ALLOW_STDIO_MCP` | `60000` / `true` | 上游 MCP 调用超时 / 是否允许本地命令 |
| `CHROME_PATH` / `BROWSER_PROXY` | 自动查找 / 环境代理 | 浏览器登录用 |
| `WORKFLOW_SCHEDULER` / `WORKFLOW_TICK_MS` | `true` / `30000` | 定时运行 |
| `APPROVAL_TTL_MS` | `24h` | 待确认请求有效期 |
| `MCP_HIDE_UNAUTHORIZED` | `true` | 无权能力返回"不存在" |
| `OAUTH_ISSUER` / `OAUTH_ALLOW_DCR` | — / `true` | OAuth 授权服务器 |
| `TRUST_PROXY` | `false` | 在 Nginx 等反向代理后面时设为 1，按 X-Forwarded-For 识别真实 IP |
| `ACCESS_LOG` | `true` | 访问日志（只记路径） |
| `GITHUB_API_BASE` | `https://api.github.com` | GitHub API 地址（GitHub Enterprise 可改） |
| `GITHUB_PROXY` | 环境 `HTTPS_PROXY` | 访问 GitHub 用的代理 |
| `GITHUB_SYNC_TICK_MS` | `30000` | 自动同步检查本机改动的间隔 |
| `GITHUB_SYNC_POLL_MS` | `300000` | 本机没改动时去仓库取别处改动的间隔 |

## 测试

```bash
npm run selftest                 # 后端自检（需服务在 7077）
node scripts/exec-check.mjs      # 真实执行全链路
node scripts/sdk-check.mjs       # 官方 MCP SDK 联调
node scripts/ui-smoke.mjs        # 界面冒烟 + 截图到 scripts/shots/
node scripts/boot-check.mjs      # 启动失败场景
node scripts/browser-check.mjs   # 浏览器登录（需 ALLOW_PRIVATE_NETWORK=1 的实例）
node scripts/migrate-check.mjs   # 导出/导入与 .claude 目录迁移（需 7098 / 7097 两个 DEMO 实例）
node scripts/github-check.mjs    # GitHub 双向同步（本机模拟 GitHub API，不需要外网）
```

## 边界说明

- 上游 MCP 的本地命令方式会在 Relay 所在服务器上执行命令，只应配置可信来源；不需要时设 `ALLOW_STDIO_MCP=0`。
- Workflow 的步骤是确定性执行（调用能力 / 抓取 / 拼接），不是让模型自由推理；需要模型判断的环节交给宿主 Agent，把结果用 `load` 交给它。
- 单实例：JSON 存储 + 进程内会话与浏览器，适合个人使用；多用户 / 多实例需要换数据库与共享存储。
- 网站读取受目标站点的反爬策略影响；遇到验证码请在登录窗口里手动完成。
