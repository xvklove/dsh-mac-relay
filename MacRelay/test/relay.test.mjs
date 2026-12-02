import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createRelay, toResponses, toChat, sseEvents } from '../relay.mjs';
const key = 'TEST_UPSTREAM_SECRET', token = 'TEST_LOCAL_SECRET';
const message = { messages: [{ role: 'user', content: 'hello' }] };
const result = { id: 'resp_test', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '你好' }] }], usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 } };
const event = value => `data: ${JSON.stringify(value)}\r\n\r\n`;
async function listen(server) { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return `http://127.0.0.1:${server.address().port}`; }
async function close(server) { server.abortAll?.(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
async function fixture(t, handler, options = {}) {
  const upstream = http.createServer(handler); const base = await listen(upstream);
  const relay = createRelay({ key, token, upstream: `${base}/v1/responses`, ...options }); const local = await listen(relay);
  t.after(async () => { await close(relay); await close(upstream); });
  const post = (body = message, extra = {}) => fetch(`${local}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body), ...extra });
  return { post, local, relay };
}
async function body(req) { const chunks = []; for await (const c of req) chunks.push(c); return JSON.parse(Buffer.concat(chunks)); }

test('messages, tools, images, options and tool results map to Responses', () => {
  const p = toResponses({ messages: [{ role: 'system', content: 'system' }, { role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'image_url', image_url: { url: 'https://example.test/a.png' } }] }, { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"x":1}' } }] }, { role: 'tool', tool_call_id: 'call_1', content: 'found' }], tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }], tool_choice: { type: 'function', function: { name: 'lookup' } }, max_completion_tokens: 200, reasoning_effort: 'high' });
  assert.equal(p.model, 'gpt-6.1-sol'); assert.equal(p.store, false);
  assert.equal(p.input[1].content[1].type, 'input_image');
  assert.deepEqual(p.input[3], { type: 'function_call_output', call_id: 'call_1', output: 'found' });
  assert.equal(p.tools[0].name, 'lookup'); assert.equal(p.tool_choice.name, 'lookup'); assert.equal(p.max_output_tokens, 200); assert.equal(p.reasoning.effort, 'high');
  assert.throws(() => toResponses({ ...message, logprobs: true }), /unsupported_parameter/);
});
test('nonstream HTTP uses upstream URL, auth, UA and safe response', async t => {
  const { post } = await fixture(t, async (req, res) => {
    assert.equal(req.url, '/v1/responses'); assert.equal(req.headers.authorization, `Bearer ${key}`); assert.equal(req.headers['user-agent'], 'Minis/1.0');
    const p = await body(req); assert.equal(p.input[0].content[0].text, 'hello');
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(result));
  });
  const response = await post(); assert.equal(response.status, 200);
  const data = await response.json(); assert.equal(data.choices[0].message.content, '你好'); assert.equal(data.usage.total_tokens, 3);
});
test('nonstream tool calls, refusal and incomplete status', () => {
  const data = toChat({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [{ type: 'function_call', call_id: 'call_1', name: 'f', arguments: '{}' }, { type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }, 'm');
  assert.equal(data.choices[0].finish_reason, 'length'); assert.equal(data.choices[0].message.tool_calls[0].id, 'call_1'); assert.equal(data.choices[0].message.refusal, 'no');
});
test('SSE handles one-byte UTF-8 chunks, CRLF and multiline data', async () => {
  const input = Buffer.from('data: {"type":"x",\r\ndata: "text":"你好"}\r\n\r\n');
  async function* bytes() { for (const byte of input) yield Uint8Array.of(byte); }
  const out = []; for await (const e of sseEvents(bytes())) out.push(e);
  assert.deepEqual(out, [{ type: 'x', text: '你好' }]);
});
test('real SSE text, multiple tools, argument deltas, finish, usage, DONE', async t => {
  const { post } = await fixture(t, async (req, res) => {
    await body(req); res.setHeader('Content-Type', 'text/event-stream');
    const events = [
      { type: 'response.output_text.delta', delta: '你好' },
      { type: 'response.output_item.added', output_index: 2, item: { type: 'function_call', call_id: 'c1', name: 'one', arguments: '' } },
      { type: 'response.output_item.added', output_index: 4, item: { type: 'function_call', call_id: 'c2', name: 'two', arguments: '' } },
      { type: 'response.function_call_arguments.delta', output_index: 2, delta: '{"x":' },
      { type: 'response.function_call_arguments.delta', output_index: 4, delta: '{}' },
      { type: 'response.function_call_arguments.delta', output_index: 2, delta: '1}' },
      { type: 'response.function_call_arguments.done', output_index: 2, arguments: '{"x":1}' },
      { type: 'response.completed', response: { status: 'completed', usage: result.usage } }
    ];
    for (const e of events) res.write(event(e)); res.end();
  });
  const response = await post({ ...message, stream: true, stream_options: { include_usage: true } });
  assert.match(response.headers.get('content-type'), /event-stream/);
  const text = await response.text(); assert.match(text, /data: \[DONE\]/);
  const chunks = text.split('\n\n').filter(x => x.startsWith('data: {')).map(x => JSON.parse(x.slice(6)));
  assert.equal(chunks[0].choices[0].delta.role, 'assistant');
  assert.equal(chunks[1].choices[0].delta.content, '你好');
  assert.equal(chunks.at(-2).choices[0].finish_reason, 'tool_calls'); assert.equal(chunks.at(-1).usage.total_tokens, 3);
  const args = chunks.flatMap(c => c.choices[0]?.delta.tool_calls || []).filter(c => c.index === 0).map(c => c.function.arguments).join('');
  assert.equal(args, '{"x":1}');
});
test('stream delivers before upstream completes', async t => {
  let release; const gate = new Promise(r => { release = r; }); t.after(() => release());
  const { post } = await fixture(t, async (_req, res) => {
    res.setHeader('Content-Type', 'text/event-stream'); res.write(event({ type: 'response.output_text.delta', delta: 'first' }));
    await gate; res.end(event({ type: 'response.completed', response: { status: 'completed' } }));
  });
  const response = await post({ ...message, stream: true }, { signal: AbortSignal.timeout(2000) });
  const reader = response.body.getReader(); let text = '';
  while (!text.includes('first')) text += new TextDecoder().decode((await reader.read()).value);
  assert.ok(!text.includes('[DONE]')); release(); while (!(await reader.read()).done) {}
});
test('HTTP errors preserve status but redact upstream secrets', async t => {
  const { post } = await fixture(t, (_req, res) => { res.writeHead(401); res.end(`bad ${key}`); });
  const response = await post(); assert.equal(response.status, 401); const text = await response.text(); assert.ok(!text.includes(key)); assert.match(text, /upstream_http_401/);
});
test('truncated/failed stream returns error without successful DONE', async t => {
  const { post } = await fixture(t, (_req, res) => { res.setHeader('Content-Type', 'text/event-stream'); res.end(event({ type: 'response.output_text.delta', delta: 'partial' })); });
  const text = await (await post({ ...message, stream: true })).text(); assert.match(text, /upstream_stream_truncated/); assert.ok(!text.includes('[DONE]'));
});
test('authentication, origin, JSON, body limit and models', async t => {
  const { post, local } = await fixture(t, (_req, res) => res.end(JSON.stringify(result)), { maxBody: 128 });
  assert.equal((await post(message, { headers: { 'Content-Type': 'application/json' } })).status, 401);
  assert.equal((await post(message, { headers: { Origin: 'https://example.test' } })).status, 403);
  assert.equal((await post({ messages: [{ role: 'user', content: 'x'.repeat(200) }] })).status, 413);
  assert.equal((await post(message, { body: '{bad' })).status, 400);
  const models = await fetch(`${local}/v1/models`, { headers: { Authorization: `Bearer ${token}` } }); assert.equal((await models.json()).data[0].id, 'gpt-6.1-sol');
});
test('overall timeout aborts upstream and returns 504', async t => {
  const { post } = await fixture(t, () => {}, { timeoutMs: 100 });
  const response = await post(); assert.equal(response.status, 504); assert.match(await response.text(), /upstream_timeout/);
});
test('concurrency bound rejects excess requests', async t => {
  let entered; const pending = new Promise(r => { entered = r; });
  const { post } = await fixture(t, () => entered(), { concurrency: 1, timeoutMs: 300 });
  const first = post(); await pending; assert.equal((await post()).status, 429); await first;
});
test('client cancellation closes upstream streaming connection', async t => {
  let disconnected; const closed = new Promise(r => { disconnected = r; });
  const { post } = await fixture(t, (_req, res) => { res.setHeader('Content-Type', 'text/event-stream'); res.write(event({ type: 'response.output_text.delta', delta: 'x' })); res.on('close', disconnected); });
  const controller = new AbortController(); const response = await post({ ...message, stream: true }, { signal: controller.signal });
  await response.body.getReader().read(); controller.abort();
  let timer;
  await Promise.race([closed, new Promise((_r, reject) => { timer = setTimeout(() => reject(new Error('upstream not cancelled')), 2000); })]).finally(() => clearTimeout(timer));
});
