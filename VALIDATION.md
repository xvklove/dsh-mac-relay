# 制作侧验证记录

- 当前执行设备无 `node`、`nodejs`、Python 或 JavaScriptCore 可执行文件，因此 `node --test MacRelay/test/relay.test.mjs` **未运行**。
- 运行 `bash -n` 检查 `build-share.sh`、common.sh 和三个 `.command`：通过。
- `build-share.sh` 设置可执行权限、生成 `dist/DSH-Mac-Relay-rc.5.zip` 并调用 `unzip -t`：通过；ZIP 含 relay、launcher、通用脚本、三入口、中文 README 和测试，未包含 `.runtime`。
- npm 官方 registry 元数据验证 `@deepseek-ai/dsh@0.2.2-rc.5` 存在，engines `node >=24.9.0`，bin `lib/bin.js`，并有完整 tarball integrity。
- 固定版本包中的官方中文 Providers 指南支持 `llm-pi-ai.providers`、`apiKeyEnv`、`api: openai-completions`、`baseURL`、`models`；同版本 CLI 源码支持 `web --patch`。
- 官方 Node `v24.11.1` SHASUMS 文件列有 `node-v24.11.1-darwin-x64.tar.gz`。
- 未运行 macOS 26.7.2、未安装 dsh、未访问真实上游 API；Relay SSE 结构与 API Key 是否被指定服务接受，需在 Mac 的离线测试及后续真实验收验证。
