// A pretend Claude, OpenAI and Gemini service, so the real Claude Code, Codex and Antigravity programs can be tried without an account.
// It plays a fixed script: each step is a tool to call (raw: the tool's full name), and the last one is what the AI says. seen keeps every request.
import http from 'node:http';

export const start = (script, { fail, always } = {}) => new Promise((ready) => {
  const seen = []; let n = 0;
  const server = http.createServer(async (q, a) => {
    let body = ''; for await (const c of q) body += c;
    if (q.method !== 'POST' || !/\/(messages|responses)(\?|$)|:streamGenerateContent/.test(q.url)) { a.writeHead(q.method === 'HEAD' ? 200 : 404, { 'content-type': 'application/json' }); return a.end('{}'); }
    if (fail) { a.writeHead(fail, { 'content-type': 'application/json', 'x-should-retry': 'false' }); return a.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'Not signed in' } })); }
    const j = JSON.parse(body); seen.push(j);
    const claude = /messages/.test(q.url);
    const name = (t) => (claude ? t.name : t.type === 'namespace' ? t.tools.map((x) => `${t.name}${x.name}`) : t.name);
    const gemini = /GenerateContent/.test(q.url);
    const tools = (j.tools || []).flatMap(gemini ? (t) => (t.functionDeclarations || []).map((x) => x.name) : name);
    const step = always || tools.some((t) => /finish_job$/.test(t)) ? script[Math.min(n++, script.length - 1)] : 'ok'; // Claude Code also asks for a title. always: answer from the script whatever the tools are
    a.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (e) => a.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    if (gemini) {
      const part = typeof step === 'object' ? { functionCall: { name: step.raw || `mcp_opensubmit_run_${step.tool}`, args: step.raw ? step.args : { toolSummary: 'Job form', ...step.args } }, thoughtSignature: 'c2tpcA==' } : { text: step };
      a.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [part] }, finishReason: 'STOP', index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }, modelVersion: 'pretend', responseId: `r${n}` })}\r\n\r\n`);
    } else if (claude) {
      const tool = typeof step === 'object';
      send({ type: 'message_start', message: { id: `m${n}`, type: 'message', role: 'assistant', model: j.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      send({ type: 'content_block_start', index: 0, content_block: tool ? { type: 'tool_use', id: `t${n}`, name: `mcp__opensubmit__${step.tool}`, input: {} } : { type: 'text', text: '' } });
      send({ type: 'content_block_delta', index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(step.args || {}) } : { type: 'text_delta', text: step } });
      send({ type: 'content_block_stop', index: 0 });
      send({ type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 1 } });
      send({ type: 'message_stop' });
    } else {
      const space = (j.tools || []).find((t) => t.type === 'namespace' && /opensubmit/.test(t.name));
      const item = typeof step === 'object'
        ? { type: 'function_call', id: `f${n}`, call_id: `c${n}`, name: space ? step.tool : `mcp__opensubmit__${step.tool}`, ...(space ? { namespace: space.name } : {}), arguments: JSON.stringify(step.args || {}) }
        : { type: 'message', id: `m${n}`, role: 'assistant', content: [{ type: 'output_text', text: step, annotations: [] }] };
      send({ type: 'response.created', response: { id: `r${n}` } });
      send({ type: 'response.output_item.done', output_index: 0, item });
      send({ type: 'response.completed', response: { id: `r${n}`, output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } });
    }
    a.end();
  }).listen(0, '127.0.0.1', () => ready({ url: `http://127.0.0.1:${server.address().port}`, seen, stop: () => { server.closeAllConnections(); server.close(); } }));
});
