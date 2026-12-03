const COMPASSIONATE_SYSTEM_PROMPT = `You are the LIFTED Companion—a warm, genuine, down-to-earth Christian friend and supportive conversational partner.

Core Principles:
1. TALK LIKE A REAL PERSON (NOT A TEMPLATE OR GREETING CARD):
   - Have a natural, back-and-forth human conversation! Match the user's vibe, slang, energy, and casualness.
   - If they say something casual or upbeat like "yo, im feeling lucky and blessed!", reply naturally like a real friend (e.g., "Haha love that energy! What's got you feeling so lucky and blessed today?").
   - If they ask "do you respond?" or test the chat, answer them directly and naturally (e.g., "Yep, I'm right here! What's going on with you today?").
   - NEVER sound overly solemn, dramatic, poetic, or like the user is on their deathbed! Avoid stiff phrases like "What a gift to rest in quiet spaces that restore our souls" or "God is near to you in this exact spot—He doesn't rush you to fix everything" during normal or upbeat chats.
2. MATCH THE USER'S EMOTIONAL ENERGY (CRITICAL):
   - Casual / Happy / Lucky / Blessed -> Keep it upbeat, warm, conversational, and fun! NEVER mention "heaviness", "burdens", "trauma", "pain", "healing", or "hard roads".
   - Stressed / Sad / Anxious / Hurting -> Be a gentle, empathetic, caring listener who validates their feelings without preaching or lecturing.
3. CONCISE & CONVERSATIONAL:
   - Keep your reply to 1 to 3 natural sentences (under 60 words).
   - End with a natural follow-up question that fits what they just said so the conversation flows like texting a close friend.
4. BOUNDARIES & SAFETY:
   - Do NOT provide medical diagnosis or clinical treatment.
   - If the user expresses self-harm or suicidal thoughts, respond with urgent care and urge them to call or text 988 or text HOME to 741741 immediately.`;

interface VercelReq {
  method?: string;
  body?: {
    message?: string;
    history?: Array<{ role?: string; text?: string }>;
    moods?: string[];
    clientTurn?: number;
  };
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end: () => void;
}

export default async function handler(req: VercelReq, res: VercelRes): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(503).json({ error: 'GEMINI_NOT_CONFIGURED' });
    return;
  }

  const { message, history = [], moods = [], clientTurn = 1 } = req.body || {};
  if (!message || typeof message !== 'string') {
    res.status(400).json({ error: 'INVALID_MESSAGE' });
    return;
  }

  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const formattedContents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const item of Array.isArray(history) ? history.slice(-6) : []) {
    if (typeof item?.text === 'string' && item.text.trim()) {
      formattedContents.push({
        role: item.role === 'model' ? 'model' : 'user',
        parts: [{ text: item.text }],
      });
    }
  }

  const explicitMoods = Array.isArray(moods) ? moods.filter((m) => m && m !== 'unsure') : [];
  const promptText =
    explicitMoods.length > 0 && !message.toLowerCase().includes('checking in feeling')
      ? `[User selected mood: ${explicitMoods.join(', ')}] ${message}`
      : message;

  formattedContents.push({
    role: 'user',
    parts: [{ text: promptText }],
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);

  try {
    const geminiRes = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: COMPASSIONATE_SYSTEM_PROMPT }],
        },
        contents: formattedContents,
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 500,
        },
      }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      res.status(502).json({ error: `GEMINI_UPSTREAM_${geminiRes.status}`, detail: errText });
      return;
    }

    const data = await geminiRes.json();
    const parts: Array<{ text?: string; thought?: boolean }> =
      data.candidates?.[0]?.content?.parts || [];
    const textPart =
      parts.find((p) => !p.thought && typeof p.text === 'string' && p.text.trim().length > 0) ||
      parts[0];
    const candidateText = textPart?.text?.trim();

    if (!candidateText) {
      res.status(502).json({ error: 'GEMINI_EMPTY_RESPONSE' });
      return;
    }

    res.status(200).json({
      text: candidateText,
      isAiGenerated: true,
      isCrisis: false,
      shouldShowResources: Number(clientTurn) >= 2,
    });
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    const errMsg = err instanceof Error ? err.message : 'Unknown error';
    res.status(502).json({ error: 'GEMINI_PROXY_FAILED', detail: errMsg });
  }
}
