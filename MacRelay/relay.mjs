import http from 'node:http';
import { once } from 'node:events';
import { randomUUID, timingSafeEqual } from 'node:crypto';

export const DEFAULT_MODEL = 'gpt-6.1-sol';
const fail = (status, code) => Object.assign(new Error(code), { status, code });
const object = v => v && typeof v === 'object' && !Array.isArray(v);
function authorize(value, token) {
  const a = Buffer.from(value || ''), b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && timingSafeEqual(a, b);
}
function content(value, assistant) {
  if (typeof value === 'string') return [{ type: assistant ? 'output_text' : 'input_text', text: value }];
  if (!Array.isArray(value)) throw fail(400, 'invalid_message_content');
  return value.map(p => {
    if (p.type === 'text' && typeof p.text === 'string') return { type: assistant ? 'output_text' : 'input_text', text: p.text };
    if (!assistant && p.type === 'image_url' && typeof p.image_url?.url === 'string') return { type: 'input_image', image_url: p.image_url.url, ...(p.image_url.detail ? { detail: p.image_url.detail } : {}) };
    throw fail(400, 'unsupported_content_part');
  });
}
export function toResponses(body) {
  if (!object(body) || !Array.isArray(body.messages) || !body.messages.length) throw fail(400, 'messages_required');
  const supported = new Set(['model','messages','stream','stream_options','tools','tool_choice','parallel_tool_calls','temperature','top_p','max_tokens','max_completion_tokens','reasoning_effort','response_format','user','store','n']);
  for (const key of Object.keys(body)) if (!supported.has(key)) throw fail(400, `unsupported_parameter_${key}`);
  if (body.n !== undefined && body.n !== 1) throw fail(400, 'only_n_1_supported');
  if (body.stream !== undefined && typeof body.stream !== 'boolean') throw fail(400, 'invalid_stream');
  const input = [];
  for (const m of body.messages) {
    if (!object(m)) throw fail(400, 'invalid_message');
    if (m.role === 'tool') {
      if (typeof m.tool_call_id !== 'string' || typeof m.content !== 'string') throw fail(400, 'invalid_tool_result');
      input.push({ type: 'function_call_output', call_id: m.tool_call_id, output: m.content });
    } else if (['system','developer','user','assistant'].includes(m.role)) {
      if (m.content != null && m.content !== '') input.push({ role: m.role, content: content(m.content, m.role === 'assistant') });
      if (m.tool_calls !== undefined) {
        if (m.role !== 'assistant' || !Array.isArray(m.tool_calls)) throw fail(400, 'invalid_tool_calls');
        for (const t of m.tool_calls) {
          if (t.type !== 'function' || typeof t.id !== 'string' || typeof t.function?.name !== 'string' || typeof t.function?.arguments !== 'string') throw fail(400, 'invalid_tool_call');
          input.push({ type: 'function_call', call_id: t.id, name: t.function.name, arguments: t.function.arguments });
        }
      }
    } else throw fail(400, 'unsupported_role');
  }
  const out = { model: body.model || DEFAULT_MODEL, input, stream: body.stream === true, store: false };
  for (const k of ['temperature','top_p','parallel_tool_calls','user']) if (body[k] !== undefined) out[k] = body[k];
  const max = body.max_completion_tokens ?? body.max_tokens;
  if (max !== undefined) out.max_output_tokens = max;
  if (body.reasoning_effort) out.reasoning = { effort: body.reasoning_effort };
  if (body.tools !== undefined) {
    if (!Array.isArray(body.tools)) throw fail(400, 'invalid_tools');
    out.tools = body.tools.map(t => {
      if (t.type !== 'function' || typeof t.function?.name !== 'string') throw fail(400, 'unsupported_tool');
      const { name, description, parameters, strict } = t.function;
      return { type: 'function', name, ...(description !== undefined ? { description } : {}), ...(parameters !== undefined ? { parameters } : {}), ...(strict !== undefined ? { strict } : {}) };
    });
  }
  if (body.tool_choice !== undefined) {
    const t = body.tool_choice;
    if (typeof t === 'string' && ['auto','none','required'].includes(t)) out.tool_choice = t;
    else if (t?.type === 'function' && typeof t.function?.name === 'string') out.tool_choice = { type: 'function', name: t.function.name };
    else throw fail(400, 'invalid_tool_choice');
  }
  if (body.response_format) {
    const f = body.response_format;
    if (f.type === 'json_schema' && object(f.json_schema)) out.text = { format: { type: 'json_schema', ...f.json_schema } };
    else if (['text','json_object'].includes(f.type)) out.text = { format: { type: f.type } };
    else throw fail(400, 'unsupported_response_format');
  }
  return out;
}
function usage(u = {}) {
  return { prompt_tokens: u.input_tokens || 0, completion_tokens: u.output_tokens || 0, total_tokens: u.total_tokens ?? ((u.input_tokens || 0) + (u.output_tokens || 0)), ...(u.input_tokens_details ? { prompt_tokens_details: u.input_tokens_details } : {}), ...(u.output_tokens_details ? { completion_tokens_details: u.output_tokens_details } : {}) };
}
function finish(response, hasTools) {
  if (response.status === 'incomplete') return response.incomplete_details?.reason === 'content_filter' ? 'content_filter' : 'length';
  return hasTools ? 'tool_calls' : 'stop';
}
export function toChat(response, model) {
  if (!object(response) || response.error || ['failed','cancelled'].includes(response.status)) throw fail(502, 'upstream_response_failed');
  if (!Array.isArray(response.output)) throw fail(502, 'invalid_upstream_response');
  const texts = [], calls = [], refusals = [];
  for (const item of response.output) {
    if (item.type === 'function_call') calls.push({ id: item.call_id || item.id, type: 'function', function: { name: item.name, arguments: item.arguments || '' } });
    if (item.type === 'message') for (const p of item.content || []) {
      if (p.type === 'output_text') texts.push(p.text);
      if (p.type === 'refusal') refusals.push(p.refusal);
    }
  }
  return { id: response.id || `chatcmpl-${randomUUID()}`, object: 'chat.completion', created: response.created_at || Math.floor(Date.now()/1000), model: response.model || model, choices: [{ index: 0, message: { role: 'assistant', content: texts.join('') || null, ...(calls.length ? { tool_calls: calls } : {}), ...(refusals.length ? { refusal: refusals.join('') } : {}) }, finish_reason: finish(response, calls.length) }], usage: usage(response.usage) };
}
async function readLimited(body, limit) {
  const chunks = []; let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > limit) throw fail(413, 'body_limit_exceeded');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}
export async function* sseEvents(body, limit = 1048576) {
  const decoder = new TextDecoder(); let buffer = '';
  function parse(frame) {
    const data = frame.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).replace(/^ /, '')).join('\n');
    if (!data || data === '[DONE]') return null;
    try { return JSON.parse(data); } catch { throw fail(502, 'invalid_upstream_sse_json'); }
  }
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    // Normalize CRLF only when complete; preserve a trailing CR across network chunks.
    buffer = buffer.replace(/\r\n/g, '\n');
    let at;
    while ((at = buffer.indexOf('\n\n')) >= 0) {
      if (Buffer.byteLength(buffer.slice(0, at)) > limit) throw fail(502, 'upstream_event_limit');
      const event = parse(buffer.slice(0, at)); buffer = buffer.slice(at + 2);
      if (event) yield event;
    }
    if (Buffer.byteLength(buffer) > limit) throw fail(502, 'upstream_event_limit');
  }
  buffer += decoder.decode();
  if (buffer.trim()) { const event = parse(buffer); if (event) yield event; }
}
async function write(res, text, signal) {
  if (signal.aborted || res.destroyed) throw fail(499, 'client_disconnected');
  if (!res.write(text)) await once(res, 'drain', { signal });
}
export async function streamChat(body, res, model, includeUsage, signal, maxOutput) {
  const id = `chatcmpl-${randomUUID()}`, created = Math.floor(Date.now()/1000);
  const send = async (delta, reason = null, u) => write(res, `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: u ? [] : [{ index: 0, delta, finish_reason: reason }], ...(u ? { usage: usage(u) } : {}) })}\n\n`, signal);
  const tools = new Map(); let complete = false, consumed = 0;
  await send({ role: 'assistant', content: '' });
  for await (const event of sseEvents(body)) {
    consumed += Buffer.byteLength(JSON.stringify(event));
    if (consumed > maxOutput) throw fail(502, 'upstream_output_limit');
    const t = event.type;
    if (t === 'error' || t === 'response.failed' || t === 'response.cancelled') throw fail(502, 'upstream_stream_failed');
    if (t === 'response.output_text.delta') await send({ content: event.delta });
    if (t === 'response.refusal.delta') await send({ refusal: event.delta });
    if (t === 'response.output_item.added' && event.item?.type === 'function_call') {
      if (tools.has(event.output_index)) throw fail(502, 'duplicate_tool_index');
      const tool = { index: tools.size, id: event.item.call_id || event.item.id, name: event.item.name, args: event.item.arguments || '' };
      if (!tool.id || !tool.name) throw fail(502, 'invalid_upstream_tool');
      tools.set(event.output_index, tool);
      await send({ tool_calls: [{ index: tool.index, id: tool.id, type: 'function', function: { name: tool.name, arguments: tool.args } }] });
    }
    if (t === 'response.function_call_arguments.delta') {
      const tool = tools.get(event.output_index);
      if (!tool || typeof event.delta !== 'string') throw fail(502, 'unknown_upstream_tool');
      tool.args += event.delta;
      await send({ tool_calls: [{ index: tool.index, function: { arguments: event.delta } }] });
    }
    if (t === 'response.function_call_arguments.done') {
      const tool = tools.get(event.output_index);
      if (!tool || typeof event.arguments !== 'string' || !event.arguments.startsWith(tool.args)) throw fail(502, 'inconsistent_tool_arguments');
      const rest = event.arguments.slice(tool.args.length); tool.args = event.arguments;
      if (rest) await send({ tool_calls: [{ index: tool.index, function: { arguments: rest } }] });
    }
    if (t === 'response.completed' || t === 'response.incomplete') {
      if (!event.response || event.response.error) throw fail(502, 'invalid_terminal_event');
      await send({}, finish(event.response, tools.size));
      if (includeUsage) await send({}, null, event.response.usage || {});
      await write(res, 'data: [DONE]\n\n', signal); complete = true; break;
    }
  }
  if (!complete) throw fail(502, 'upstream_stream_truncated');
}
export function createRelay({ key, token, upstream = 'https://api.xingchiapi.com/v1/responses', model = DEFAULT_MODEL, timeoutMs = 180000, maxBody = 4*1024*1024, maxOutput = 32*1024*1024, concurrency = 4, fetchImpl = fetch, onStop = () => {} }) {
  if (!key || !token) throw new Error('credentials_required');
  const url = new URL(upstream);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname))) throw new Error('upstream_requires_tls');
  if (url.username || url.password) throw new Error('upstream_url_credentials_forbidden');
  let active = 0; const controllers = new Set();
  const server = http.createServer(async (req, res) => {
    const json = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
    // No browser-origin access, CORS or unauthenticated model requests.
    if (req.headers.origin) return json(403, { error: { code: 'browser_origin_forbidden' } });
    if (req.method === 'GET' && req.url === '/health') return json(200, { service: 'dsh-mac-relay', version: 1 });
    if (!authorize(req.headers.authorization, token)) return json(401, { error: { code: 'local_auth_required' } });
    if (req.method === 'POST' && req.url === '/_stop') { json(200, { stopping: true }); res.once('finish', () => setTimeout(onStop, 50)); return; }
    if (req.method === 'GET' && req.url === '/v1/models') return json(200, { object: 'list', data: [{ id: model, object: 'model', owned_by: 'upstream' }] });
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return json(404, { error: { code: 'route_not_found' } });
    if (active >= concurrency) return json(429, { error: { code: 'relay_busy' } });
    if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(415, { error: { code: 'json_required' } });
    active++;
    const controller = new AbortController(); controllers.add(controller);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    req.on('aborted', () => controller.abort());
    // Also end a slow/unfinished incoming body on the overall deadline.
    const abortIncoming = () => { if (!req.complete) req.destroy(); };
    controller.signal.addEventListener('abort', abortIncoming, { once: true });
    try {
      if (Number(req.headers['content-length']) > maxBody) throw fail(413, 'body_limit_exceeded');
      const raw = await readLimited(req, maxBody);
      let body; try { body = JSON.parse(raw); } catch { throw fail(400, 'invalid_json'); }
      const payload = toResponses(body);
      const upstreamResponse = await fetchImpl(url, { method: 'POST', redirect: 'error', signal: controller.signal, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: payload.stream ? 'text/event-stream' : 'application/json', 'User-Agent': 'Minis/1.0' }, body: JSON.stringify(payload) });
      if (!upstreamResponse.ok) {
        await upstreamResponse.body?.cancel();
        // Never reflect upstream error text, which may contain secrets/prompts.
        const status = [400,401,403,404,409,422,429].includes(upstreamResponse.status) ? upstreamResponse.status : 502;
        throw fail(status, `upstream_http_${upstreamResponse.status}`);
      }
      if (payload.stream) {
        if (!(upstreamResponse.headers.get('content-type') || '').includes('text/event-stream')) { await upstreamResponse.body?.cancel(); throw fail(502, 'upstream_not_sse'); }
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-store', 'X-Accel-Buffering': 'no' });
        await streamChat(upstreamResponse.body, res, payload.model, body.stream_options?.include_usage === true, controller.signal, maxOutput);
        res.end();
      } else {
        let response; try { response = JSON.parse(await readLimited(upstreamResponse.body, maxOutput)); } catch (e) { throw e.status ? e : fail(502, 'invalid_upstream_json'); }
        json(200, toChat(response, payload.model));
      }
    } catch (e) {
      const code = timedOut ? 'upstream_timeout' : (e.code && e.status ? e.code : 'upstream_connection_failed');
      if (!res.destroyed && !res.writableEnded) {
        if (res.headersSent) res.end(`data: ${JSON.stringify({ error: { message: code, type: 'relay_error', code } })}\n\n`);
        else json(timedOut ? 504 : (e.status || 502), { error: { message: code, type: 'relay_error', code } });
      }
    } finally {
      clearTimeout(timer); controller.abort(); controllers.delete(controller); active--;
    }
  });
  server.requestTimeout = timeoutMs;
  server.headersTimeout = Math.min(15000, timeoutMs);
  server.maxConnections = 32;
  server.on('clientError', (_e, socket) => socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'));
  server.abortAll = () => { for (const c of controllers) c.abort(); };
  return server;
}
