# Mac 文档处理 Worker

这个 Worker 把本机工具目录中的 WASI Preview 1 命令提供给指定的 Relay Agent。每个工具接收 UTF-8 标准输入和参数，输出一个文件。设备主动连接 Relay，WSS 通知它有新任务，任务输入、控制检查和文件回执经各自鉴权的 HTTPS 接口传输。运行时为独立的 Wasmtime CLI，模块使用标准输入输出，工作目录、网络、主机环境变量和账号凭据均不传入模块。

## 配置

1. 在 Relay 的「设备」页创建一台设备，选择可使用它的 Agent，保存首次显示的设备令牌。
2. 从 [Wasmtime 官方发行页](https://github.com/bytecodealliance/wasmtime/releases) 安装适合本机的 Wasmtime；此版本已用 51.0.0 验证。
3. 在本机选择用户专用的配置目录，创建配置文件并将权限设为 `0600`。以下路径替换为本机的绝对路径。

```json
{
  "origin": "https://relay.example.com",
  "token": "替换为设备令牌",
  "wasmtime": "/absolute/path/to/wasmtime",
  "tools_dir": "/absolute/path/to/tools"
}
```

`tools_dir` 中的每个 `<id>.wasm` 文件须为导出 `_start` 的核心模块。ID 使用小写字母开头，后接小写字母、数字、点、连字符或下划线，最长 64 字符。可选的同名 JSON 只定义说明和返回文件格式；以下是 `diagram.json` 的示例。

```json
{
  "description": "将标准输入中的文本图形绘制成 SVG，可传 --help 查看用法。",
  "filename": "diagram.svg",
  "mime_type": "image/svg+xml"
}
```

默认文件类型是 `text/plain`，文件名是 `<id>.txt`。还支持 SVG、PNG、PDF、CSV、JSON 和二进制结果。复制工具前可先写临时文件，写完后重命名为 `.wasm`。下一次轮询会发现新增工具；移除模块后，下一次轮询会更新目录。工具不需要部署到服务器。

## 启动

从本仓库运行以下命令；`check` 检查配置并显示发现的工具，`run` 在前台运行。

```sh
node worker/worker.mjs check "/absolute/path/to/config.json"
node worker/worker.mjs run "/absolute/path/to/config.json"
```

如需在 Mac 用户登录后启动，结束前台 Worker 并运行：

```sh
worker/install-macos.sh "/absolute/path/to/config.json"
```

安装器将 Worker 程序复制到 `~/Library/Application Support/Relay Document Worker/app/`，通过 LaunchAgent 引用配置文件。设备授权失效时服务会停止；轮询遇到网络故障时按退避策略重连。登录服务标签为 `com.qiuqionglin.relay-document-worker`，错误日志为该目录的 `worker.log`。可在网页撤销设备权限。

## 执行与验证

WSS 连接正常时，新提交的任务会立即唤醒设备，设备每 15 秒刷新工具清单。长连接临时中断时，设备转为每 3 秒 HTTPS 轮询，同时退避重连。每次最多登记 32 个工具。每个任务最多 16 个参数，每项不超过 256 字节；输入上限 32 KiB，结果上限 1 MiB。`--help` 和 `-h` 独立使用时返回纯文本。每次执行限制为 64 MiB guest 线性内存、2 亿燃料指令预算及 15 秒进程墙钟。Wasmtime 指令参数固定在模块路径之前，调用方提供的参数传给 guest。[Wasmtime 参数语义](https://docs.wasmtime.dev/cli-options.html#run)

结果在配置目录的私有发件箱中暂存，服务器确认后移除。网络故障后重发已有文件及其摘要；设备凭据与 Relay 站点各有独立的发件箱。此版本用于无外部副作用的文档处理，Mac 休眠、应用退出和临时网络中断可在设备页查看在线状态变化。

## 设备通道与取消

生产环境将 `/ws/v1/worker` 反向代理到同一个 Relay 实例。Nginx 的该路由应配置 `proxy_http_version 1.1`、`proxy_set_header Upgrade $http_upgrade`、`proxy_set_header Connection "upgrade"`，以及大于 45 秒的读超时。设备握手后在第一条 WSS 消息提交凭据，每 15 秒发送心跳。新连接替代同设备的旧连接，撤销绑定将关闭当前连接。旧版 Worker 可以继续使用原有的 HTTPS 路由。

对协商支持取消的任务，执行端在隔离子进程运行期间定期检查该任务的取消状态，收到请求后停止子进程，等待退出再提交回执。设备断线期间可能暂时无法收到取消请求；查看任务事件可确认实际状态。

执行独立回归检查：

```sh
node worker/worker-check.mjs "/absolute/path/to/wasmtime"
node scripts/worker-channel-check.mjs "/absolute/path/to/wasmtime"
```

测试启动本机回环 HTTP 服务和实际 Wasmtime，验证文件权限、WASI 参数、环境与文件隔离、结果哈希、503 恢复以及不重复执行的结果重投递。

## 跨设备收件箱

只用来收件的设备可配置 `origin`、`token` 两项。Worker 通过 `device_tools` 发布 `transfer_supported` 状态；把 `wasmtime` 与 `tools_dir` 成对配置可同时提供 WASI 文档工具。

使用 `transfer({source_task_id,target:{device_id},idempotency_key})` 将已成功任务的原件送到同一 Agent 绑定的另一台设备。每份文件最大 1 MiB，可交付 PDF、图片、二进制等已支持的产物。通过 `observe({task_id})` 查看收件回执、SHA-256 与相对收件路径。所有者在目标设备运行 `node worker/worker.mjs check "/绝对路径/config.json"` 即可查看本机收件箱的绝对位置。

文件落在与配置相邻的 `inbox-<绑定标识>/<任务 ID>/<文件名>`，权限为 0600。Worker 校验文件、原子发布文件与待确认回执，重连后补传回执。已派发的传输须核对收件状态，回执超时显示 `unconfirmed`；排队中的传输可取消。收件箱最多存放 128 份交付，文件保留到用户自行整理，服务器的临时结果按 24 小时保留。

## 本机软件与 MCP 服务发现

在本机 Worker 配置中添加 `"share_inventory": true`，重启 Worker 后，在网站的「资源」页面按设备查看。Mac 会读取标准应用目录中的应用显示名称，以及 Codex 配置中显式声明的 MCP 服务名称。应用目录和配置约每分钟刷新。绑定到这台设备的 Agent 可用 `discover({unified:true,resource_types:["Application","Service"]})` 查看同一份目录。

资源的 `operations` 字段列出可用操作。只有 `load` 的条目可查看名称和来源；已登记并可运行的工具还列出 `invoke` 或 `execute`。将本机开关设为 `false` 并重启后，下一次成功心跳会清除服务端保存的软件和服务名称。

## macOS 属性列表转换

在设备配置加入 `"native_plist": true` 后，Worker 会在有系统 `/usr/bin/plutil` 的 Mac 上发布 `macos:plutil`。这个工具将标准输入中的 JSON 对象或数组转换成 `document.plist`。

通过 `execute` 指定 `action.type` 为 `native.plist`、`action.id` 为 `macos:plutil`。可传空参数数组生成 XML，或传 `["binary1"]` 生成二进制。用 `observe` 读取任务状态，使用 `transfer` 将产物发送至另一台已绑定的设备。

本机回归检查为 `node scripts/native-plist-check.mjs`。它启动一个临时 Relay 和两个独立设备身份，检查 Mac 生成的两种属性列表，以及目标设备收件箱中的二进制内容。

## 把本机 stdio MCP 接入 Relay

在设备上的 Worker 配置文件（0600）中添加 `mcp_queries`。每项绑定一个本机已安装并由设备所有者核实的只读工具。例如，下面的配置把某个已安装服务的 `status` 工具作为 `mcp:app-status` 提供给绑定的 Agent。请替换程序路径、启动参数与工具名称。

```json
{
  "mcp_queries": [{
    "id": "app-status",
    "description": "查询本机应用的连接状态",
    "command": "/absolute/path/to/installed-mcp-server",
    "args": ["--stdio"],
    "tool": "status"
  }]
}
```

有账号等固定参数时可在该项中增加 `"tool_args": {"account": "本机选择的账号"}`。重启 Worker 后，通过 `discover({unified:true,resource_types:["Service"]})` 查找服务。调用 `execute({target:{device_id},action:{type:"mcp.query",id:"mcp:app-status"},idempotency_key:"status-001"})` 会返回可通过 `observe` 跟踪的任务 ID。

每次执行前，Worker 握手并读取上游工具声明，要求 `readOnlyHint:true`，再检查本机固定参数满足工具的必填项和类型。服务端目录只保存设备公布的标识、说明和来源。成功结果以最大 64 KiB 的纯文本文件交付。每次调用最长 20 秒，可通过 `interrupt` 中断。
