import { createClient } from '@supabase/supabase-js';

// ---------- Limits ----------
// Max decoded image size accepted (the client compresses to <=1400px JPEG, usually well under 1 MB)
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);

// Best-effort per-user rate limit. State lives in the memory of a warm serverless
// instance, so it is not global across instances, but it stops a single signed-in
// account from hammering the endpoint in a loop.
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = Number(process.env.OCR_RATE_LIMIT_PER_10_MIN) || 20;
const requestLog = new Map<string, number[]>();

function isRateLimited(userId: string): boolean {
  const now = Date.now();
  const recent = (requestLog.get(userId) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    requestLog.set(userId, recent);
    return true;
  }
  recent.push(now);
  requestLog.set(userId, recent);

  // Keep the map from growing without bound on long-lived instances
  if (requestLog.size > 5000) {
    for (const [key, times] of requestLog) {
      if (!times.some((t) => now - t < RATE_LIMIT_WINDOW_MS)) requestLog.delete(key);
    }
  }
  return false;
}

// ---------- CORS ----------
// Comma-separated list of extra origins allowed to call this endpoint cross-origin,
// e.g. "https://jodbill.vercel.app,http://localhost:5173". Same-origin requests are always allowed.
const allowedOrigins = new Set(
  (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)
);

function firstHeader(value: unknown): string {
  if (Array.isArray(value)) return String(value[0] ?? '');
  return typeof value === 'string' ? value : '';
}

function isOriginAllowed(origin: string, req: any): boolean {
  if (allowedOrigins.has(origin)) return true;
  try {
    const originHost = new URL(origin).host;
    const requestHost = firstHeader(req.headers['x-forwarded-host']) || firstHeader(req.headers.host);
    return Boolean(requestHost) && originHost === requestHost;
  } catch {
    return false;
  }
}

// ---------- Auth ----------
// The anon key is public by design; it is only used here to ask Supabase Auth who owns the token.
const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
const supabaseAnonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
const supabaseAuth =
  supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      })
    : null;

export default async function handler(req: any, res: any) {
  const origin = firstHeader(req.headers.origin);
  if (origin) {
    if (!isOriginAllowed(origin, req)) {
      res.status(403).json({ error: 'Origin not allowed' });
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  // 1. Authenticate: require a valid Supabase session token
  const authHeader = firstHeader(req.headers.authorization);
  const tokenMatch = authHeader.match(/^Bearer\s+(\S+)$/i);
  if (!tokenMatch) {
    res.status(401).json({ error: 'Sign-in required' });
    return;
  }

  if (!supabaseAuth) {
    console.error('SUPABASE_URL / SUPABASE_ANON_KEY are not configured on server');
    res.status(500).json({ error: 'Server auth is not configured' });
    return;
  }

  let userId: string;
  try {
    const { data, error } = await supabaseAuth.auth.getUser(tokenMatch[1]);
    if (error || !data?.user) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }
    userId = data.user.id;
  } catch (err) {
    console.error('Supabase token verification failed:', err);
    res.status(503).json({ error: 'Could not verify session' });
    return;
  }

  // 2. Rate limit per user
  if (isRateLimited(userId)) {
    res.setHeader('Retry-After', String(Math.ceil(RATE_LIMIT_WINDOW_MS / 1000)));
    res.status(429).json({ error: 'Too many OCR requests, please try again later' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    res.status(500).json({ error: 'GEMINI_API_KEY is not configured on server' });
    return;
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        res.status(400).json({ error: 'Invalid JSON body' });
        return;
      }
    }

    const { imageDataUrl, previousReading } = body || {};
    if (typeof imageDataUrl !== 'string' || !imageDataUrl) {
      res.status(400).json({ error: 'Missing imageDataUrl' });
      return;
    }

    // base64 expands data by 4/3; reject before running the regex over a huge string
    if (imageDataUrl.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 100) {
      res.status(413).json({ error: 'Image too large' });
      return;
    }

    const mimeMatch = imageDataUrl.match(/^data:(image\/[a-zA-Z+.-]+);base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!mimeMatch || !ALLOWED_MIME_TYPES.has(mimeMatch[1].toLowerCase())) {
      res.status(400).json({ error: 'Invalid image format' });
      return;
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
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inline_data: {
                mime_type: mimeType,
                data: base64Data,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        response_mime_type: 'application/json',
      },
    });

    // Key goes in a header, not the URL, so it does not end up in request logs
    const callGemini = (model: string) =>
      fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: geminiPayload,
      });

    let response = await callGemini('gemini-2.5-flash');
    if (!response.ok) {
      response = await callGemini('gemini-1.5-flash');
    }

    if (!response.ok) {
      const errText = await response.text();
      console.error(`Gemini API error ${response.status}:`, errText);
      res.status(502).json({ error: `Gemini API Error (${response.status})` });
      return;
    }

    const data: any = await response.json();
    const candidateText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsedData = JSON.parse(candidateText);

    res.status(200).json({
      reading: typeof parsedData.reading === 'number' ? parsedData.reading : parseFloat(parsedData.reading) || 0,
      confidence: parsedData.confidence || 95,
      rawText: candidateText,
      provider: 'gemini',
      meterTypeHint: parsedData.meter_type === 'water' ? 'water' : 'electricity',
      message: `Gemini AI ตรวจพบมิเตอร์${parsedData.meter_type === 'water' ? 'น้ำ' : 'ไฟ'}: ${parsedData.reading} (${parsedData.digits_detail || ''})`,
    });
  } catch (err: any) {
    console.error('OCR handler error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
}
