# DSH Mac Relay workspace

This workspace delivers Mac scripts, not an iOS deb. Source is in MacRelay/. Do not add a deb build description. The service uses only Node standard libraries; target Node >=24.9.0 and exact dsh 0.2.2-rc.5. Official fixed-version provider docs confirm llm-pi-ai.providers, apiKeyEnv, api: openai-completions, baseURL and models. CLI supports web --patch. Keep separate DSH_HOME and never embed upstream secrets.

Run tests on a host with Node: `node --test MacRelay/test/relay.test.mjs`. On this iOS authoring environment Node is absent; do not claim tests passed without running them. Shell checks: `bash -n` on each .command and common.sh. Package with `zip` from the project root using an explicit list of source files, excluding MacRelay/.runtime. Store shareable archive in dist/ and use file_show to deliver. This is a script archive, never a hand-built deb.

Mac launch: double-click 启动.command, enter API key, select apelin-relay / gpt-6.1-sol in dsh. Stop via 停止.command or Ctrl+C. Local listener 127.0.0.1:18791; upstream Responses endpoint and UA are in relay.mjs. No EFI/SIP modifications. Do not modify another project's ApelinRelay sources.
