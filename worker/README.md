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
