/**
 * 課序排課系統｜Cloudflare Workers AI 安全代理（方案 A · 極速省 Token 版）
 *
 * 最佳化：
 * 1. 驗證通過的 Firebase 成員憑證於 Worker 記憶體快取 3 分鐘，減少重複驗證延遲
 * 2. 預設使用輕量高速模型 gemini-3.5-flash-lite，並嘗試關閉多餘思考（thinkingBudget: 0）加速首字與總回覆時間
 * 3. 自動記錄不支援 thinkingConfig 的模型，避免重複試探延遲
 *
 * 必要環境變數（Cloudflare Workers Settings → Variables and Secrets）：
 * - OPENAI_API_KEY      (Secret) 使用 GPT-6 Luna 時需要
 * - GEMINI_API_KEY      (Secret) 使用 Gemini 時需要
 * - FIREBASE_API_KEY    (Secret/Text) 與 index.html 中 firebaseConfig.apiKey 相同
 * - FIREBASE_PROJECT_ID (Text)   例如 class-scheduling-dashboard
 * - AI                  (Workers AI 綁定) 使用 gpt-oss-20b 時需要
 *
 * 選用環境變數：
 * - AI_MODEL            (Text) Worker 的預設模型（例如 gpt-6-luna）
 * - GEMINI_MODEL        (Text)   預設 gemini-3.5-flash-lite
 * - ALLOWED_ORIGIN      (Text)   允許的前端網域，逗號分隔（例如 https://huangdawei6.github.io）
 */

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const LUNA_MODEL = 'gpt-6-luna';
const WORKERS_AI_MODEL = '@cf/openai/gpt-oss-20b';

function isGeminiModel(name) {
  return typeof name === 'string'
    && name.length <= 64
    && /^gemini-[0-9]+(?:\.[0-9]+)?-[a-z0-9-]+$/i.test(name);
}

function isAllowedModel(name) {
  return name === LUNA_MODEL || name === WORKERS_AI_MODEL || isGeminiModel(name);
}

const MAX_BODY_BYTES = 64 * 1024;
// 15 history turns (30 messages), the current question, and up to 4 tool rounds.
const MAX_CONTENTS = 38;
const MAX_OUTPUT_TOKENS = 1024;
const MEMBER_CACHE_TTL_MS = 3 * 60 * 1000;
const MEMBER_CACHE_MAX = 100;

const memberCache = new Map();
const noThinkingModels = new Set();

function resolveCorsOrigin(request, env) {
  const origin = request.headers.get('Origin') || '';
  const configured = (env.ALLOWED_ORIGIN || '').trim();
  if (!configured || configured === '*') return origin || '*';
  const allowList = configured.split(',').map(v => v.trim()).filter(Boolean);
  if (origin && allowList.includes(origin)) return origin;
  return allowList[0] || '';
}

function corsHeaders(request, env) {
  const allowOrigin = resolveCorsOrigin(request, env);
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
  if (allowOrigin) headers['Access-Control-Allow-Origin'] = allowOrigin;
  return headers;
}

function jsonResponse(request, env, status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request, env)
    }
  });
}

// Bound both response headers and body reads so an upstream stall returns an error.
async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const host = new URL(url).hostname;
  const stage = host === 'api.openai.com' ? 'OpenAI' :
    host === 'generativelanguage.googleapis.com' ? 'Google AI' : 'Firebase 登入驗證';
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const body = await response.arrayBuffer();
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  } catch (error) {
    if (controller.signal.aborted) throw new Error(stage + ' 服務逾時，請稍後重試。');
    throw new Error(stage + ' 連線失敗，請稍後重試。');
  } finally {
    clearTimeout(timer);
  }
}

async function hashToken(token) {
  const data = new TextEncoder().encode(token);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}

async function verifyFirebaseMember(idToken, env) {
  const now = Date.now();
  const cacheKey = await hashToken(idToken);
  const cached = memberCache.get(cacheKey);
  if (cached && cached.exp > now) {
    return { ok: true, uid: cached.uid };
  }
  if (cached) memberCache.delete(cacheKey);

  const lookupUrl = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  const lookupRes = await fetchWithTimeout(lookupUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken })
  });
  if (!lookupRes.ok) {
    return { ok: false, status: 401, error: '登入憑證無效或已過期，請重新登入後再試。' };
  }
  const lookupData = await lookupRes.json();
  const user = lookupData?.users?.[0];
  const uid = user?.localId;
  if (!uid || user?.disabled) {
    return { ok: false, status: 401, error: '無法驗證帳號狀態，請重新登入。' };
  }

  const memberUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents/schedulerMembers/${encodeURIComponent(uid)}`;
  const memberRes = await fetchWithTimeout(memberUrl, {
    headers: { Authorization: `Bearer ${idToken}` }
  });
  if (!memberRes.ok) {
    return { ok: false, status: 403, error: '此帳號尚未取得共用排課權限，無法使用 AI 助理。' };
  }

  if (memberCache.size >= MEMBER_CACHE_MAX) {
    const oldestKey = memberCache.keys().next().value;
    if (oldestKey) memberCache.delete(oldestKey);
  }
  memberCache.set(cacheKey, { uid, exp: now + MEMBER_CACHE_TTL_MS });
  return { ok: true, uid };
}

async function callGemini(model, payload, apiKey) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify(payload)
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { ok: res.ok, status: res.status, data };
}

function supportsThinkingDisable(model) {
  return !noThinkingModels.has(model) && /^gemini-2\.5-/i.test(model);
}

// Keep the browser's provider-neutral behavior via its existing Gemini-shaped contract.
function toJsonSchema(schema = {}) {
  const { type, properties, items, ...rest } = schema;
  return {
    ...rest,
    ...(type ? { type: type.toLowerCase() } : {}),
    ...(properties ? { properties: Object.fromEntries(
      Object.entries(properties).map(([name, value]) => [name, toJsonSchema(value)])
    ) } : {}),
    ...(items ? { items: toJsonSchema(items) } : {})
  };
}

function toFunctionInput(contents) {
  const input = [];
  let pendingCalls = [];
  for (const { role, parts } of contents) {
    if (!Array.isArray(parts)) throw new Error('對話內容格式錯誤。');
    const calls = [];
    for (const part of parts) {
      if (typeof part.text === 'string' && part.text) {
        input.push({ role: role === 'model' ? 'assistant' : 'user', content: part.text });
      } else if (role === 'model' && part.functionCall) {
        const { id, name, args } = part.functionCall;
        if (!id || !name) throw new Error('工具呼叫缺少識別碼或名稱。');
        calls.push({ type: 'function_call', call_id: id, name, arguments: JSON.stringify(args ?? {}) });
        input.push(calls.at(-1));
      } else if (role === 'user' && part.functionResponse) {
        const { name, response } = part.functionResponse;
        const call = pendingCalls.shift();
        if (!call || call.name !== name) throw new Error('工具結果與呼叫不符。');
        input.push({ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(response ?? null) });
      }
    }
    if (pendingCalls.length) throw new Error('缺少工具結果。');
    pendingCalls = calls;
  }
  if (pendingCalls.length) throw new Error('缺少工具結果。');
  return input;
}

async function callLuna(request, env, body, maxOutputTokens) {
  let payload;
  try {
    payload = {
      model: LUNA_MODEL,
      store: false,
      // No reasoning items to persist between stateless tool rounds.
      reasoning: { effort: 'none' },
      max_output_tokens: maxOutputTokens,
      input: toFunctionInput(body.contents)
    };
    const instructions = body.systemInstruction?.parts?.map(part => part.text).filter(Boolean).join('\n');
    if (instructions) payload.instructions = instructions;
    const tools = (body.tools ?? []).flatMap(tool => tool.functionDeclarations ?? []).map(tool => ({
      type: 'function',
      name: tool.name,
      description: tool.description,
      parameters: toJsonSchema(tool.parameters),
      strict: false // The scheduling tools intentionally have optional fields.
    }));
    if (tools.length) payload.tools = tools;
  } catch {
    return jsonResponse(request, env, 400, { error: 'OpenAI 對話或工具格式錯誤，請清空對話後重試。' });
  }

  const response = await fetchWithTimeout('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const error = response.status === 429
      ? 'OpenAI 目前請求過多或額度不足，請稍後再試或檢查 API 帳務。'
      : `OpenAI API 回覆失敗（HTTP ${response.status}），請確認金鑰和 GPT-6 Luna 使用權限。`;
    // Do not surface the provider's 401 as a Firebase login failure.
    return jsonResponse(request, env, response.status === 429 ? 429 : 502, { error });
  }
  const data = await response.json();
  if (data.status !== 'completed') {
    return jsonResponse(request, env, 502, { error: 'GPT-6 Luna 未完成回覆，請縮小查詢範圍或重試。' });
  }
  const parts = [];
  for (const item of data.output ?? []) {
    if (item.type === 'message') {
      for (const content of item.content ?? []) {
        if (content.type === 'output_text') parts.push({ text: content.text });
        if (content.type === 'refusal') parts.push({ text: content.refusal });
      }
    } else if (item.type === 'function_call') {
      const args = JSON.parse(item.arguments);
      if (!item.call_id || !item.name || !args || typeof args !== 'object' || Array.isArray(args)) {
        throw new Error('GPT-6 Luna 回傳無效的工具呼叫。');
      }
      parts.push({ functionCall: { id: item.call_id, name: item.name, args } });
    }
  }
  return jsonResponse(request, env, 200, {
    model: LUNA_MODEL,
    candidates: [{ content: { role: 'model', parts } }],
    usageMetadata: data.usage ? { totalTokenCount: data.usage.total_tokens } : null
  });
}

async function callWorkersAi(request, env, body, maxOutputTokens) {
  let payload;
  try {
    const messages = [];
    const system = body.systemInstruction?.parts?.map(part => part.text).filter(Boolean).join('\n');
    if (system) messages.push({ role: 'system', content: system });
    for (const item of toFunctionInput(body.contents)) {
      if (item.type === 'function_call') {
        let last = messages.at(-1);
        if (last?.role !== 'assistant') {
          last = { role: 'assistant', content: null };
          messages.push(last);
        }
        (last.tool_calls ??= []).push({
          id: item.call_id, type: 'function',
          function: { name: item.name, arguments: item.arguments }
        });
      } else if (item.type === 'function_call_output') {
        messages.push({ role: 'tool', tool_call_id: item.call_id, content: item.output });
      } else {
        messages.push(item);
      }
    }
    payload = { messages, max_tokens: maxOutputTokens, reasoning_effort: 'low' };
    const tools = (body.tools ?? []).flatMap(tool => tool.functionDeclarations ?? []).map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: toJsonSchema(tool.parameters)
      }
    }));
    if (tools.length) payload.tools = tools;
  } catch {
    return jsonResponse(request, env, 400, { error: 'Workers AI 對話或工具格式錯誤，請清空對話後重試。' });
  }

  let data;
  let timer;
  try {
    data = await Promise.race([
      env.AI.run(WORKERS_AI_MODEL, payload),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Workers AI 請求逾時，請稍後重試。')), 15000);
      })
    ]);
  } catch (error) {
    // Workers AI also reports daily quota and rate limits as inference errors.
    if (Number(error?.status ?? error?.statusCode) === 429 || /429|quota|rate.?limit|neuron/i.test(error?.message ?? '')) {
      return jsonResponse(request, env, 429, { error: 'Workers AI 請求過多或已達每日額度，請稍後重試或切換模型。' });
    }
    return jsonResponse(request, env, 502, { error: error?.message === 'Workers AI 請求逾時，請稍後重試。'
      ? error.message : 'Workers AI 回覆失敗，請確認 gpt-oss-20b 可用後再試。' });
  } finally {
    clearTimeout(timer);
  }

  const choice = data?.choices?.[0];
  if (choice?.finish_reason && !['stop', 'tool_calls'].includes(choice.finish_reason)) {
    return jsonResponse(request, env, 502, { error: 'gpt-oss-20b 未完成回覆，請縮小查詢範圍或重試。' });
  }
  const parts = [];
  const content = choice?.message?.content ?? data?.response;
  if (typeof content === 'string' && content.trim()) parts.push({ text: content });
  const calls = choice?.message?.tool_calls ?? data?.tool_calls ?? [];
  try {
    for (const [i, call] of calls.entries()) {
      const { name, arguments: rawArgs } = call.function ?? call;
      const args = typeof rawArgs === 'string' ? JSON.parse(rawArgs) : rawArgs;
      if (!name || !args || typeof args !== 'object' || Array.isArray(args)) throw new Error();
      // Some native Workers AI outputs omit IDs; preserve uniqueness across tool rounds.
      const id = call.id || `call_${body.contents.length}_${i}`;
      parts.push({ functionCall: { id, name, args } });
    }
  } catch {
    return jsonResponse(request, env, 502, { error: 'gpt-oss-20b 回傳無效的工具參數，請重試。' });
  }
  if (!parts.length) return jsonResponse(request, env, 502, { error: 'gpt-oss-20b 未回傳文字或工具結果，請重試。' });
  return jsonResponse(request, env, 200, {
    model: WORKERS_AI_MODEL,
    candidates: [{ content: { role: 'model', parts } }],
    usageMetadata: data.usage ? { totalTokenCount: data.usage.total_tokens } : null
  });
}

export default {
  async fetch(request, env) {
    try {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    const url = new URL(request.url);
    const geminiModel = isGeminiModel(env.GEMINI_MODEL) ? env.GEMINI_MODEL : DEFAULT_MODEL;
    const defaultModel = isAllowedModel(env.AI_MODEL) ? env.AI_MODEL : geminiModel;
    const firebaseConfigured = Boolean(env.FIREBASE_API_KEY && env.FIREBASE_PROJECT_ID);
    const providerKey = model => model === WORKERS_AI_MODEL ? 'AI' :
      model === LUNA_MODEL ? 'OPENAI_API_KEY' : 'GEMINI_API_KEY';
    const providerReady = model => model === WORKERS_AI_MODEL
      ? typeof env.AI?.run === 'function' : Boolean(env[providerKey(model)]);

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
      return jsonResponse(request, env, 200, {
        ok: true,
        service: 'scheduler-ai-proxy',
        model: defaultModel,
        fastMode: true,
        configured: firebaseConfigured && providerReady(defaultModel),
        providers: {
          openai: Boolean(firebaseConfigured && env.OPENAI_API_KEY),
          gemini: Boolean(firebaseConfigured && env.GEMINI_API_KEY),
          workersAi: firebaseConfigured && providerReady(WORKERS_AI_MODEL)
        }
      });
    }

    if (request.method !== 'POST') {
      return jsonResponse(request, env, 405, { error: '僅支援 POST 請求。' });
    }

    if (!firebaseConfigured) {
      return jsonResponse(request, env, 500, { error: '代理伺服器尚未設定 FIREBASE_API_KEY 或 FIREBASE_PROJECT_ID。' });
    }

    const configuredOrigin = (env.ALLOWED_ORIGIN || '').trim();
    const requestOrigin = request.headers.get('Origin') || '';
    if (configuredOrigin && configuredOrigin !== '*' && requestOrigin) {
      const allowList = configuredOrigin.split(',').map(v => v.trim()).filter(Boolean);
      if (!allowList.includes(requestOrigin)) {
        return jsonResponse(request, env, 403, { error: '未授權的網站來源。' });
      }
    }

    const authHeader = request.headers.get('Authorization') || '';
    const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!tokenMatch) {
      return jsonResponse(request, env, 401, { error: '請先登入共用排課帳號後再使用 AI 助理。' });
    }

    const rawBody = await request.text();
    if (rawBody.length > MAX_BODY_BYTES) {
      return jsonResponse(request, env, 413, { error: '請求內容過大，請縮短提問或清空對話後再試。' });
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse(request, env, 400, { error: '請求格式錯誤（須為 JSON）。' });
    }

    if (!Array.isArray(body?.contents) || body.contents.length === 0 || body.contents.length > MAX_CONTENTS) {
      return jsonResponse(request, env, 400, { error: '缺少有效的對話內容。' });
    }

    const authCheck = await verifyFirebaseMember(tokenMatch[1].trim(), env);
    if (!authCheck.ok) {
      return jsonResponse(request, env, authCheck.status, { error: authCheck.error });
    }

    let model = isAllowedModel(body.model) ? body.model : defaultModel;
    if (!providerReady(model)) {
      const missing = model === WORKERS_AI_MODEL ? 'Workers AI 綁定（名稱 AI）' : providerKey(model);
      return jsonResponse(request, env, 500, { error: `代理伺服器尚未設定 ${missing}。` });
    }

    const clientGen = body.generationConfig && typeof body.generationConfig === 'object' ? body.generationConfig : {};
    const requestedMax = Number(clientGen.maxOutputTokens);
    const maxOutputTokens = Number.isFinite(requestedMax) && requestedMax > 0
      ? Math.min(Math.round(requestedMax), MAX_OUTPUT_TOKENS)
      : 512;
    if (model === LUNA_MODEL) return await callLuna(request, env, body, Math.max(16, maxOutputTokens));
    if (model === WORKERS_AI_MODEL) return await callWorkersAi(request, env, body, maxOutputTokens);

    const requestedTemp = Number(clientGen.temperature);
    const temperature = Number.isFinite(requestedTemp) && requestedTemp >= 0 && requestedTemp <= 1
      ? requestedTemp
      : 0.1;

    const geminiPayload = {
      contents: body.contents,
      generationConfig: { temperature, maxOutputTokens }
    };
    if (body.systemInstruction && typeof body.systemInstruction === 'object') {
      geminiPayload.systemInstruction = body.systemInstruction;
    }
    if (Array.isArray(body.tools) && body.tools.length > 0) {
      geminiPayload.tools = body.tools;
    }
    if (supportsThinkingDisable(model)) {
      geminiPayload.generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    if (/^gemini-3(?:\.\d+)?-/i.test(model)) {
      geminiPayload.generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
    }

    let result = await callGemini(model, geminiPayload, env.GEMINI_API_KEY);
    if (!result.ok && result.status === 400 && geminiPayload.generationConfig.thinkingConfig) {
      const msg = String(result.data?.error?.message || '');
      if (/thinking/i.test(msg)) {
        noThinkingModels.add(model);
        delete geminiPayload.generationConfig.thinkingConfig;
        result = await callGemini(model, geminiPayload, env.GEMINI_API_KEY);
      }
    }
    if (!result.ok && (result.status === 400 || result.status === 404) && model !== DEFAULT_MODEL) {
      const msg = String(result.data?.error?.message || '');
      if (/no longer available|not found|deprecated/i.test(msg)) {
        model = DEFAULT_MODEL;
        if (supportsThinkingDisable(model)) {
          geminiPayload.generationConfig.thinkingConfig = { thinkingBudget: 0 };
        } else {
          geminiPayload.generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
        }
        result = await callGemini(model, geminiPayload, env.GEMINI_API_KEY);
        if (!result.ok && result.status === 400 && geminiPayload.generationConfig.thinkingConfig && /thinking/i.test(String(result.data?.error?.message || ''))) {
          noThinkingModels.add(model);
          delete geminiPayload.generationConfig.thinkingConfig;
          result = await callGemini(model, geminiPayload, env.GEMINI_API_KEY);
        }
      }
    }

    // One bounded retry for transient provider capacity errors; never retry auth or quota errors.
    if (!result.ok && (result.status === 503 || result.status === 502)) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      result = await callGemini(model, geminiPayload, env.GEMINI_API_KEY);
    }

    if (!result.ok) {
      if (result.status === 429) {
        return jsonResponse(request, env, 429, { error: 'AI 服務目前請求較多或已達免費額度上限，請稍後再試。' });
      }
      const detail = result.data?.error?.message || 'Gemini API 回傳錯誤';
      return jsonResponse(request, env, result.status >= 400 && result.status < 600 ? result.status : 502, {
        error: `AI 回覆失敗：${detail}`
      });
    }

    return jsonResponse(request, env, 200, {
      model,
      candidates: result.data?.candidates || [],
      usageMetadata: result.data?.usageMetadata || null
    });
    } catch (error) {
      return jsonResponse(request, env, 502, { error: error.message || 'AI 代理服務暫時無法回應。' });
    }
  }
};
