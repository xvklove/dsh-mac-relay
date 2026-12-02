# DSH Mac Relay

适用目标：Intel 黑苹果，使用 Node 运行 DeepSeek Harness Web。dsh 精确锁定 **@deepseek-ai/dsh@0.2.2-rc.5**，不是 `RC5` 或 `rc5`。默认模型 `gpt-6.1-sol`，本地 `http://127.0.0.1:18791/v1`，上游 `https://api.xingchiapi.com/v1/responses`，User-Agent `Minis/1.0`。

本包是独立的 Node 标准库实现。当前工作区未取得原 ApelinRelay 源码，因此按指定协议重实现，没有宣称逐行移植或与其所有私有行为一致。

## 首次使用

1. 将整个文件夹解压到 Mac 的可写目录。需要 Node **≥24.9.0** 和相配套 npm。优先复用现有 dsh 所用的 Node；脚本检查 PATH、/usr/local/bin、常见 nvm/Volta/fnm 路径。也可以在终端运行 `DSH_NODE=/你的/node/路径 bash 启动.command`；npm 非标准位置可设置 `DSH_NPM` 为其绝对路径。
2. 双击 `测试.command` 执行离线协议自检，不需要 API Key。
3. 双击 `启动.command`，输入你自己的上游 API Key。输入不回显，每次启动输入，不写入文件。也可在已安全设置 `RELAY_API_KEY` 的终端运行 `bash 启动.command`，不要把真实密钥写入可分享脚本或 shell 历史。
4. 首次启动通过 npm 将精确 dsh 版本安装到本包 `.runtime/dsh`，失败就停止，绝不回退 latest。安装期间关闭请用当前终端 Ctrl+C；此阶段尚无停止服务。
5. dsh 按官方入口启动 Web，默认打开 `http://127.0.0.1:3080`。在模型选择器选择 **apelin-relay → gpt-6.1-sol**；首次选择会成为新会话默认值。模型默认值通过官方 UI 保存，不编造默认模型配置键。
6. 双击 `停止.command` 或在启动终端按 Ctrl+C。停止入口使用本包运行令牌，只请求停止本实例，不根据端口或陈旧 PID 强杀进程。保持启动窗口打开；关闭窗口可能导致终端发送挂断信号。

若 Finder 提示无执行权限，在终端切换至解压文件夹执行 `chmod +x *.command`。若 macOS 拦截下载脚本，通过 Finder 右键打开并阅读系统提示；本包不修改 Gatekeeper、EFI、SIP 或系统设置。

启动前确保 18791、3080 没被其他服务占用。异常断电留下 `.runtime/service.json` 时，先确认旧服务已退出，再删除这一运行记录并重试；不会自动根据旧记录杀进程。

## dsh 配置依据

npm 元数据确认该版本存在、Node engines 为 `>=24.9.0`，bin 为 `lib/bin.js`。包内同版本 `docs/user/guide/providers.zh.md` 明确提供以下字段；CLI `src/args.ts` 明确提供 `web --patch <path>`。启动器动态生成以下 overlay，并传入 `--patch`：

```yaml
- id: llm-pi-ai
  config:
    providers:
      apelin-relay:
        apiKeyEnv: DSH_RELAY_TOKEN
        api: openai-completions
        baseURL: http://127.0.0.1:18791/v1
        models:
          - id: gpt-6.1-sol
            input: [text]
```

DSH_HOME 使用本包 `.runtime/home`，与已有 dsh 配置隔离。`DSH_RELAY_TOKEN` 是每次启动随机生成的本地凭据，不是上游 Key。它仅向 dsh 子进程提供，运行记录权限 0600、目录 0700。上游 Key 从启动器环境取出后立即删除，不传给 npm/dsh，也不写进 overlay。relay 不记录请求内容、密钥或原始上游错误；上游 HTTP 状态会保留为安全错误码。dsh 自身可能保存会话、日志和工作内容；分享时只分享原始脚本包，不分享 `.runtime`。

该 overlay 覆盖 llm-pi-ai 的 providers 配置，因此使用独立 DSH_HOME，不应直接合并进个人已有配置。当前模型仅声明文本输入，未虚构远端的上下文容量、图片或推理能力。服务支持消息中的图片映射，但只有确认上游模型具备能力后才应修改 dsh input 声明。

## 转发范围

- 下游 `POST /v1/chat/completions` → 上游 Responses；支持非流式 JSON 和真实逐事件 SSE，支持 UTF-8/CRLF 分片、多个函数工具、参数增量、函数调用结果回传、usage、拒绝及 incomplete。
- 系统/developer/user/assistant 消息、文本、图片 URL、函数工具定义、tool_choice、temperature/top_p、token 上限、reasoning_effort、response_format 映射。未知参数返回 400；`n` 仅接受 1；不静默丢弃未知业务字段。`store` 强制为 false，不提供有状态 Responses 存储回放。
- `GET /v1/models` 返回配置的单个模型；它是本地配置目录，**不证明上游账户可用此模型**。`GET /health` 只报告本地服务身份，不测试真实模型。
- SSE 中途错误发送安全 error 事件并关闭，不发送成功 `[DONE]`；上游无终结事件即断开会报告 truncated。dsh 如何展示流中错误需要 Mac 实际检查。
- 断开客户端会中止 fetch；总超时 180 秒（含读请求体与整个输出）、并发 4、请求体 4 MiB、输出 32 MiB、单个 SSE 事件 1 MiB、连接上限 32。超时/错误不自动重试，避免重复执行工具或重复计费。真实模型若需更长时间可编辑 launcher 调用 createRelay 的 timeoutMs。
- 仅监听 IPv4 loopback；模型/停止接口需本地 Bearer token；拒绝带 Origin 的浏览器跨站访问，不开放 CORS，不实现任意 URL 转发。不会执行模型返回的工具；工具执行由 dsh 管理。

## Intel 支持与证据

已核实 Node 官方发布列表存在 `node-v24.11.1-darwin-x64.tar.gz`，满足 dsh 的 Node 版本要求。relay 本身无原生依赖，使用同一个 Node 可执行文件启动 dsh；dsh 及其依赖能否在该黑苹果环境正常运行仍需目标机器验证。没有在本设备运行 macOS 26.7.2，不将平台支持推断当作 Mac 实测。

核对来源（2026-12-02）：

- https://registry.npmjs.org/@deepseek-ai%2fdsh/0.2.2-rc.5
- https://unpkg.com/@deepseek-ai/dsh@0.2.2-rc.5/docs/user/guide/providers.zh.md
- https://unpkg.com/@deepseek-ai/dsh@0.2.2-rc.5/src/args.ts
- https://unpkg.com/@deepseek-ai/dsh@0.2.2-rc.5/README.md
- https://github.com/deepseek-ai/deepseek-harness （默认分支 master；官方 README 的 npm 启动命令为 npx @deepseek-ai/dsh web）
- https://nodejs.org/dist/v24.11.1/SHASUMS256.txt

npm tarball integrity：`sha512-cNbp12tLYLUTXaVli7zwwMjzmmEVCD1PRldg4oKtXM4+lFYckcaliMS2PU/FoThB4iAN/fKOSID0nrtRZU4Gjw==`。本包没有内附第三方 npm 包；安装时 npm 校验 registry integrity。锁定 dsh 版本及其精确版本 dsh 家族依赖；其其他依赖的 semver 范围仍由首次 npm 安装解析并写入本地 package-lock，并非预生成的完整离线依赖锁。

## 验证状态与验收

制作设备为 iOS，未发现 Node/Node.js 可执行文件，因此所附 Node 测试尚未执行，Mac 双击流程和真实上游认证也待目标机验证。制作侧检查了 bash 语法、执行权限和 ZIP 完整性，详见包外 VALIDATION.md。

Mac 上运行 `node --test test/relay.test.mjs`（或双击测试.command）：覆盖请求/响应映射、工具和结果、UTF-8 分片、真正提前输出的 SSE、错误脱敏、截断、认证、请求上限、超时、并发与客户端取消。测试全部使用 loopback 模拟上游，不访问计费模型。

实际验收：启动 → 选模型 → 发简短问题并观察逐步输出 → 触发一个需使用工具的任务并确认工具结果后继续 → 流输出期间取消 → 双击停止并确认网页后端与 18791 均退出。此流程涉及真实上游调用和 dsh 工具执行，请在你希望作为工作区的安全环境使用；启动器默认工作目录为本包文件夹。
