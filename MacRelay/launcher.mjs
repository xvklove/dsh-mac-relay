import { createRelay } from './relay.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile, unlink, chmod, open } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const root = dirname(fileURLToPath(import.meta.url));
const runtime = join(root, '.runtime');
const statePath = join(runtime, 'service.json');
const version = '0.2.2-rc.5';
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 24 || (major === 24 && minor < 9)) { console.error('需要 Node ≥24.9.0；请指定 DSH_NODE 或在 PATH 中提供 dsh 使用的 Node。'); process.exit(1); }
const action = process.argv[2] || 'start';
if (action === 'stop') {
  try {
    const state = JSON.parse(await readFile(statePath, 'utf8'));
    if (state.version !== 1 || typeof state.token !== 'string') throw new Error();
    const response = await fetch('http://127.0.0.1:18791/_stop', { method: 'POST', headers: { Authorization: `Bearer ${state.token}` }, signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error();
    console.log('已请求停止本脚本启动的 relay 和 dsh。');
  } catch { console.error('未能停止：没有运行记录、服务已退出或认证不匹配。不会按端口/PID强杀其他进程。'); process.exitCode = 1; }
} else if (action === 'start') {
  await start();
} else { console.error('仅支持 start / stop'); process.exitCode = 1; }

async function start() {
  if (process.platform !== 'darwin') { console.error('启动入口用于 macOS；协议测试可在有 Node 的其他平台运行。'); process.exitCode = 1; return; }
  if (!process.env.RELAY_API_KEY) { console.error('缺少上游密钥。请运行启动.command 或设置 RELAY_API_KEY。'); process.exitCode = 1; return; }
  const key = process.env.RELAY_API_KEY;
  delete process.env.RELAY_API_KEY;
  await mkdir(runtime, { recursive: true, mode: 0o700 }); await chmod(runtime, 0o700);
  const token = randomBytes(32).toString('hex');
  let lock;
  try { lock = await open(statePath, 'wx', 0o600); }
  catch { console.error('已有启动记录。先双击停止.command；若先前异常断电，请确认服务已退出，再删除本包 .runtime/service.json 后重试。'); process.exitCode = 1; return; }
  await lock.writeFile(JSON.stringify({ version: 1, token })); await lock.close();
  let relay, child, cleanupPromise;
  function cleanup() {
    return cleanupPromise ??= (async () => {
      relay?.abortAll(); if (relay?.listening) relay.close(); relay?.closeAllConnections();
      if (child && child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
        let timer;
        const exited = new Promise(r => child.once('exit', r));
        child.kill('SIGTERM');
        await Promise.race([exited, new Promise(r => { timer = setTimeout(r, 5000); })]);
        clearTimeout(timer);
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
          await exited;
        }
      }
      await unlink(statePath).catch(() => {});
    })();
  }
  const stop = () => { void cleanup().then(() => process.exit()); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop); process.on('SIGHUP', stop);
  try {
    const installDir = join(runtime, 'dsh');
    const packageFile = join(installDir, 'node_modules/@deepseek-ai/dsh/package.json');
    let pkg;
    try { pkg = JSON.parse(await readFile(packageFile, 'utf8')); } catch {}
    if (pkg?.version !== version) {
      console.log(`首次安装精确版本 @deepseek-ai/dsh@${version}（不会回退 latest），请等待。`);
      await mkdir(installDir, { recursive: true });
      // npm and dsh never inherit the upstream credential.
      const npm = process.env.DSH_NPM || 'npm';
      const result = spawnSync(npm, ['install', '--prefix', installDir, '--save-exact', '--no-audit', '--no-fund', `@deepseek-ai/dsh@${version}`], { stdio: 'inherit', env: process.env });
      if (result.status !== 0 || result.error) throw new Error('npm_install_failed');
      pkg = JSON.parse(await readFile(packageFile, 'utf8'));
      if (pkg.version !== version) throw new Error('installed_version_mismatch');
    }
    const home = join(runtime, 'home'); await mkdir(home, { recursive: true, mode: 0o700 });
    const patch = join(runtime, 'relay.patch.yml');
    await writeFile(patch, `- id: llm-pi-ai\n  config:\n    providers:\n      apelin-relay:\n        apiKeyEnv: DSH_RELAY_TOKEN\n        api: openai-completions\n        baseURL: http://127.0.0.1:18791/v1\n        models:\n          - id: gpt-6.1-sol\n            input: [text]\n`, { mode: 0o600 });
    relay = createRelay({ key, token, onStop: stop });
    await new Promise((ok, no) => { relay.once('error', no); relay.listen(18791, '127.0.0.1', ok); });
    console.log('本地转发已监听 127.0.0.1:18791。dsh 页面打开后，选择 apelin-relay / gpt-6.1-sol。');
    console.log('首次选模会保存为新会话默认值。Ctrl+C 或双击停止.command 关闭。');
    const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.dsh;
    const binPath = resolve(dirname(packageFile), bin);
    child = spawn(process.execPath, [binPath, 'web', '--patch', patch], { cwd: root, env: { ...process.env, DSH_HOME: home, DSH_RELAY_TOKEN: token }, stdio: 'inherit' });
    const code = await new Promise((ok, no) => { child.once('error', no); child.once('exit', c => ok(c ?? 1)); });
    process.exitCode = code;
  } catch (e) {
    const known = ['npm_install_failed','installed_version_mismatch'];
    console.error(known.includes(e.message) ? e.message : '启动失败：检查 Node/npm、网络和端口 18791/3080。未输出原始异常以避免泄露凭据。');
    process.exitCode = 1;
  } finally { await cleanup(); }
}
