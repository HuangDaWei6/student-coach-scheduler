/**
 * 課序排課系統｜Cloudflare Workers AI 安全代理（方案 A · 極速省 Token 版）
 *
 * 最佳化：
 * 1. 驗證通過的 Firebase 成員憑證於 Worker 記憶體快取 3 分鐘，減少重複驗證延遲
 * 2. 預設使用輕量高速模型 gemini-3.5-flash-lite，並嘗試關閉多餘思考（thinkingBudget: 0）加速首字與總回覆時間
 * 3. 自動記錄不支援 thinkingConfig 的模型，避免重複試探延遲
 *
 * 必要環境變數（Cloudflare Workers Settings → Variables and Secrets）：
 * - GEMINI_API_KEY      (Secret) Google AI Studio 取得的 Gemini API Key
 * - FIREBASE_API_KEY    (Secret/Text) 與 index.html 中 firebaseConfig.apiKey 相同
 * - FIREBASE_PROJECT_ID (Text)   例如 class-scheduling-dashboard
 *
 * 選用環境變數：
 * - GEMINI_MODEL        (Text)   預設 gemini-3.5-flash-lite
 * - ALLOWED_ORIGIN      (Text)   允許的前端網域，逗號分隔（例如 https://huangdawei6.github.io）
 */

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

function isAllowedModel(name) {
  return typeof name === 'string'
    && name.length <= 64
    && /^gemini-[0-9]+(?:\.[0-9]+)?-[a-z0-9-]+$/i.test(name);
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
  const stage = String(url).includes('generativelanguage') ? 'Google AI' : 'Firebase 登入驗證';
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

export default {
  async fetch(request, env) {
    try {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    const url = new URL(request.url);
    const defaultModel = isAllowedModel(env.GEMINI_MODEL) ? env.GEMINI_MODEL : DEFAULT_MODEL;

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
      return jsonResponse(request, env, 200, {
        ok: true,
        service: 'scheduler-ai-proxy',
        model: defaultModel,
        fastMode: true,
        configured: Boolean(env.GEMINI_API_KEY && env.FIREBASE_API_KEY && env.FIREBASE_PROJECT_ID)
      });
    }

    if (request.method !== 'POST') {
      return jsonResponse(request, env, 405, { error: '僅支援 POST 請求。' });
    }

    if (!env.GEMINI_API_KEY || !env.FIREBASE_API_KEY || !env.FIREBASE_PROJECT_ID) {
      return jsonResponse(request, env, 500, { error: '代理伺服器尚未完成環境變數設定（GEMINI_API_KEY / FIREBASE_API_KEY / FIREBASE_PROJECT_ID）。' });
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

    const clientGen = body.generationConfig && typeof body.generationConfig === 'object' ? body.generationConfig : {};
    const requestedMax = Number(clientGen.maxOutputTokens);
    const maxOutputTokens = Number.isFinite(requestedMax) && requestedMax > 0
      ? Math.min(Math.round(requestedMax), MAX_OUTPUT_TOKENS)
      : 512;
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
