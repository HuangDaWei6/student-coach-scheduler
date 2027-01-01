import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../ai-proxy/worker.js';

const luna = 'gpt-6-luna';
const gemini = 'gemini-3.5-flash-lite';
const workersModel = '@cf/openai/gpt-oss-20b';
const env = {
  AI_MODEL: luna,
  OPENAI_API_KEY: 'mock-openai',
  FIREBASE_API_KEY: 'mock-firebase',
  FIREBASE_PROJECT_ID: 'mock-project'
};
const contents = [
  { role: 'user', parts: [{ text: '這週呢？' }] },
  { role: 'model', parts: [{ text: '這週沒有課。' }] },
  { role: 'user', parts: [{ text: '下週待確認的課？' }] }
];
const tools = [{ functionDeclarations: [{
  name: 'query_schedules',
  parameters: { type: 'OBJECT', properties: {
    pendingOnly: { type: 'BOOLEAN' },
    studentNames: { type: 'ARRAY', items: { type: 'STRING' } }
  } }
}] }];
let nextToken = 0;
const post = (body, config = env, token = `member-${++nextToken}`) => worker.fetch(
  new Request('https://worker.test/', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify({ contents, tools, ...body })
  }), config
);
const mockFetch = (t, provider, memberStatus = 200) => t.mock.method(globalThis, 'fetch', async (url, options) => {
  const { hostname } = new URL(url);
  if (hostname === 'identitytoolkit.googleapis.com') return Response.json({ users: [{ localId: 'member' }] });
  if (hostname === 'firestore.googleapis.com') return Response.json({}, { status: memberStatus });
  return provider(url, options);
});

test('Luna preserves history, optional tool schemas, and matching IDs across tool rounds', async t => {
  let rounds = 0;
  const fetch = mockFetch(t, (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(options.headers.Authorization, 'Bearer mock-openai');
    const body = JSON.parse(options.body);
    assert.equal(body.model, luna);
    assert.equal(body.store, false);
    assert.equal(body.instructions, '使用繁體中文');
    assert.deepEqual(body.input.slice(0, 3), contents.map(({ role, parts }) => ({
      role: role === 'model' ? 'assistant' : role, content: parts[0].text
    })));
    assert.equal(body.tools[0].strict, false);
    assert.deepEqual(body.tools[0].parameters.properties.studentNames, { type: 'array', items: { type: 'string' } });
    if (++rounds === 1) {
      return Response.json({ status: 'completed', output: [true, false].map((pendingOnly, i) => ({
        type: 'function_call', call_id: `call_${i}`, name: 'query_schedules', arguments: JSON.stringify({ pendingOnly })
      })) });
    }
    assert.deepEqual(body.input.slice(3).map(item => [item.type, item.call_id]), [
      ['function_call', 'call_0'], ['function_call', 'call_1'],
      ['function_call_output', 'call_0'], ['function_call_output', 'call_1']
    ]);
    assert.deepEqual(body.input.slice(-2).map(item => JSON.parse(item.output).count), [2, 4]);
    return Response.json({ status: 'completed', output: [
      { type: 'message', content: [{ type: 'output_text', text: '有兩堂待確認。' }] }
    ], usage: { total_tokens: 123 } });
  });
  const systemInstruction = { parts: [{ text: '使用繁體中文' }] };
  const first = await post({ systemInstruction }, env, 'tool-member');
  assert.equal(first.status, 200);
  const { candidates: [{ content: calls }] } = await first.json();
  assert.deepEqual(calls.parts[0].functionCall, { id: 'call_0', name: 'query_schedules', args: { pendingOnly: true } });
  const second = await post({ systemInstruction, contents: [...contents, calls, {
    role: 'user', parts: [2, 4].map(count => ({ functionResponse: { name: 'query_schedules', response: { count } } }))
  }] }, env, 'tool-member');
  assert.equal(second.status, 200);
  const result = await second.json();
  assert.equal(result.model, luna);
  assert.equal(result.candidates[0].content.parts[0].text, '有兩堂待確認。');
  assert.equal(result.usageMetadata.totalTokenCount, 123);
  assert.equal(fetch.mock.callCount(), 4);
});

test('requests require Firebase membership before calling the model', async t => {
  const fetch = mockFetch(t, () => assert.fail('Unexpected provider request'), 403);
  assert.equal((await post({}, env, '')).status, 401);
  assert.equal((await post({})).status, 403);
  assert.equal(fetch.mock.callCount(), 2);
});

test('missing Luna key is reported without falling back to Gemini', async t => {
  mockFetch(t, () => assert.fail('Unexpected provider request'));
  const config = { ...env, OPENAI_API_KEY: '', GEMINI_API_KEY: 'mock-gemini' };
  const health = await worker.fetch(new Request('https://worker.test/health'), config);
  assert.deepEqual((await health.json()).providers, { openai: false, gemini: true, workersAi: false });
  const result = await post({}, config);
  assert.equal(result.status, 500);
  assert.match((await result.json()).error, /OPENAI_API_KEY/);
});

test('incomplete Luna responses do not hand partial tool calls to the browser', async t => {
  mockFetch(t, () => Response.json({
    status: 'incomplete', output: [{ type: 'function_call', call_id: 'partial', name: 'query_schedules', arguments: '{' }]
  }));
  const result = await post({});
  assert.equal(result.status, 502);
  assert.equal((await result.json()).candidates, undefined);
});

test('Luna authentication errors are not mistaken for expired Firebase sessions', async t => {
  mockFetch(t, () => Response.json({ error: { message: 'invalid OpenAI key' } }, { status: 401 }));
  assert.equal((await post({})).status, 502);
});

test('Gemini still works without an OpenAI key when explicitly selected', async t => {
  mockFetch(t, (url, options) => {
    assert.match(url, /generativelanguage\.googleapis\.com/);
    assert.equal(options.headers['x-goog-api-key'], 'mock-gemini');
    assert.deepEqual(JSON.parse(options.body).tools, tools);
    return Response.json({ candidates: [] });
  });
  const result = await post({ model: gemini }, { ...env, OPENAI_API_KEY: '', GEMINI_API_KEY: 'mock-gemini' });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).model, gemini);
});

test('Workers AI runs without provider keys and preserves tool call IDs', async t => {
  mockFetch(t, () => assert.fail('Unexpected provider HTTP request'));
  let rounds = 0;
  const config = {
    ...env, AI_MODEL: workersModel, OPENAI_API_KEY: '',
    AI: { async run(model, payload) {
      assert.equal(model, workersModel);
      assert.deepEqual(payload.messages.slice(0, 4), [
        { role: 'system', content: '使用繁體中文' },
        { role: 'user', content: '這週呢？' },
        { role: 'assistant', content: '這週沒有課。' },
        { role: 'user', content: '下週待確認的課？' }
      ]);
      assert.equal(payload.tools[0].function.parameters.properties.pendingOnly.type, 'boolean');
      const call = { id: 'call_query', type: 'function', function: {
        name: 'query_schedules', arguments: '{"pendingOnly":true}'
      } };
      if (++rounds === 1) return {
        choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [call] } }]
      };
      assert.deepEqual(payload.messages.slice(4), [
        { role: 'assistant', content: null, tool_calls: [call] },
        { role: 'tool', tool_call_id: 'call_query', content: '{"count":2}' }
      ]);
      return { choices: [{ finish_reason: 'stop', message: { content: '有兩堂待確認。' } }], usage: { total_tokens: 123 } };
    } }
  };
  const health = await worker.fetch(new Request('https://worker.test/health'), config);
  assert.equal((await health.json()).providers.workersAi, true);
  const systemInstruction = { parts: [{ text: '使用繁體中文' }] };
  const first = await post({ systemInstruction }, config);
  assert.equal(first.status, 200);
  const { candidates: [{ content: calls }] } = await first.json();
  assert.deepEqual(calls.parts[0].functionCall, { id: 'call_query', name: 'query_schedules', args: { pendingOnly: true } });
  const second = await post({ model: workersModel, systemInstruction, contents: [...contents, calls, {
    role: 'user', parts: [{ functionResponse: { name: 'query_schedules', response: { count: 2 } } }]
  }] }, config);
  assert.equal(second.status, 200);
  const result = await second.json();
  assert.equal(result.model, workersModel);
  assert.equal(result.candidates[0].content.parts[0].text, '有兩堂待確認。');
  assert.equal(result.usageMetadata.totalTokenCount, 123);
});

test('Workers AI without the binding reports the configuration error without falling back', async t => {
  mockFetch(t, () => assert.fail('Unexpected provider request'));
  const result = await post({ model: workersModel });
  assert.equal(result.status, 500);
  assert.match((await result.json()).error, /Workers AI 綁定/);
});

test('Workers AI reports quota and incomplete generations without emitting tool calls', async t => {
  mockFetch(t, () => assert.fail('Unexpected provider request'));
  const config = { ...env, AI: { async run() { throw new Error('Daily quota exceeded'); } } };
  const limited = await post({ model: workersModel }, config);
  assert.equal(limited.status, 429);
  config.AI.run = async () => ({ choices: [{ finish_reason: 'length', message: {
    tool_calls: [{ function: { name: 'query_schedules', arguments: '{' } }]
  } }] });
  const incomplete = await post({ model: workersModel }, config);
  assert.equal(incomplete.status, 502);
  assert.equal((await incomplete.json()).candidates, undefined);
});
