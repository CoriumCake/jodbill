// Cloudflare Worker for jodbill.
// Static files (the Vite build) are served by Workers Static Assets before this
// code runs; only requests under /api/ reach the Worker (see run_worker_first in
// wrangler.jsonc).

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/ocr') {
      return handleOcr(request, env);
    }
    return json({ error: 'Not found' }, 404);
  },
} satisfies ExportedHandler<Env>;

function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

// ---------- CORS ----------
// Same-origin requests are always allowed. ALLOWED_ORIGINS adds extra origins,
// comma-separated, e.g. "http://localhost:5173".
function corsHeaders(request: Request, env: Env): Record<string, string> | null {
  const origin = request.headers.get('Origin');
  if (!origin) return {};

  const extra = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  let sameOrigin = false;
  try {
    sameOrigin = new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return null;
  }
  if (!sameOrigin && !extra.includes(origin)) return null;

  return {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '600',
  };
}

// ---------- Auth ----------
// Asks Supabase Auth who owns the access token. The anon key is public by design.
async function getUserId(token: string, env: Env): Promise<string | null> {
  const res = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
  });
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw new Error(`Supabase auth returned ${res.status}`);
  const user = (await res.json()) as { id?: string };
  return user.id ?? null;
}

async function handleOcr(request: Request, env: Env): Promise<Response> {
  const cors = corsHeaders(request, env);
  if (cors === null) return json({ error: 'Origin not allowed' }, 403);

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') {
    return json({ error: 'Method Not Allowed' }, 405, { ...cors, Allow: 'POST, OPTIONS' });
  }

  // 1. Authenticate: require a valid Supabase session token
  const tokenMatch = (request.headers.get('Authorization') || '').match(/^Bearer\s+(\S+)$/i);
  if (!tokenMatch) return json({ error: 'Sign-in required' }, 401, cors);

  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    console.error('SUPABASE_URL / SUPABASE_ANON_KEY are not configured');
    return json({ error: 'Server auth is not configured' }, 500, cors);
  }

  let userId: string | null;
  try {
    userId = await getUserId(tokenMatch[1], env);
  } catch (err) {
    console.error('Supabase token verification failed:', err);
    return json({ error: 'Could not verify session' }, 503, cors);
  }
  if (!userId) return json({ error: 'Invalid or expired session' }, 401, cors);

  // 2. Rate limit per user (Cloudflare Rate Limiting binding, counted across all locations)
  if (env.OCR_LIMITER) {
    const { success } = await env.OCR_LIMITER.limit({ key: userId });
    if (!success) {
      return json({ error: 'Too many OCR requests, please try again later' }, 429, { ...cors, 'Retry-After': '60' });
    }
  }

  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) return json({ error: 'GEMINI_API_KEY is not configured on server' }, 500, cors);

  // 3. Validate input. base64 expands data by 4/3; reject before parsing a huge body.
  const maxBodyChars = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 1000;
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > maxBodyChars) return json({ error: 'Image too large' }, 413, cors);

  let body: { imageDataUrl?: unknown; previousReading?: unknown };
  try {
    const text = await request.text();
    if (text.length > maxBodyChars) return json({ error: 'Image too large' }, 413, cors);
    body = JSON.parse(text);
  } catch {
    return json({ error: 'Invalid JSON body' }, 400, cors);
  }

  const { imageDataUrl, previousReading } = body || {};
  if (typeof imageDataUrl !== 'string' || !imageDataUrl) {
    return json({ error: 'Missing imageDataUrl' }, 400, cors);
  }

  const mimeMatch = imageDataUrl.match(/^data:(image\/[a-zA-Z+.-]+);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!mimeMatch || !ALLOWED_MIME_TYPES.has(mimeMatch[1].toLowerCase())) {
    return json({ error: 'Invalid image format' }, 400, cors);
  }
  const mimeType = mimeMatch[1].toLowerCase();
  const base64Data = mimeMatch[2];

  const prevNumber = Number(previousReading);
  const prevHint =
    previousReading != null && Number.isFinite(prevNumber) && prevNumber > 0
      ? `Previous recorded reading was approx: ${prevNumber}`
      : '';
  const prompt = `You are an expert utility meter reader for Thai dorm electricity and water meters.
Analyze this utility meter photo.
${prevHint}

Instructions:
1. Identify if this is an electricity meter (มิเตอร์ไฟ) or water meter (มิเตอร์น้ำ).
2. Read the cumulative number shown in the main rolling dials / mechanical counter window.
3. For electricity meters (e.g., Mitsubishi MF-33E, Holley, Chang), read all counter digits. Ignore 220V, 50Hz, 5(15)A, model names, and serial numbers.
4. For water meters (e.g., Asahi, Sanwa), read the main counter digits in m³.
5. Return strictly a valid JSON object with this exact structure:
{
  "meter_type": "electricity" | "water",
  "reading": number,
  "confidence": number,
  "digits_detail": string,
  "notes": string
}`;

  const geminiPayload = JSON.stringify({
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mimeType, data: base64Data } }] }],
    generationConfig: { temperature: 0.1, response_mime_type: 'application/json' },
  });

  // 4. Call Gemini. The key goes in a header, not the URL, so it stays out of logs.
  const callGemini = (model: string) =>
    fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: geminiPayload,
    });

  try {
    let response = await callGemini('gemini-2.5-flash');
    if (!response.ok) response = await callGemini('gemini-2.5-flash-lite');

    if (!response.ok) {
      console.error(`Gemini API error ${response.status}:`, await response.text());
      return json({ error: `Gemini API Error (${response.status})` }, 502, cors);
    }

    const data = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const candidateText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(candidateText) as {
      reading?: number | string;
      confidence?: number;
      meter_type?: string;
      digits_detail?: string;
    };
    const isWater = parsed.meter_type === 'water';

    return json(
      {
        reading: typeof parsed.reading === 'number' ? parsed.reading : parseFloat(String(parsed.reading)) || 0,
        confidence: parsed.confidence || 95,
        rawText: candidateText,
        provider: 'gemini',
        meterTypeHint: isWater ? 'water' : 'electricity',
        message: `Gemini AI ตรวจพบมิเตอร์${isWater ? 'น้ำ' : 'ไฟ'}: ${parsed.reading} (${parsed.digits_detail || ''})`,
      },
      200,
      cors
    );
  } catch (err) {
    console.error('OCR handler error:', err);
    return json({ error: 'Internal server error' }, 500, cors);
  }
}
