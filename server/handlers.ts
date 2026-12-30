import { GoogleGenAI, Type, type FunctionDeclaration } from "@google/genai";
import crypto from "node:crypto";
import { DESTINATIONS, DEST_BY_ID, STOPS, matchDestinationByQuery } from "../src/data";
import { findAndRankRoutes } from "../src/engine/routeFinder";
import type { BarrierKind, BarrierReport, Lang, RiderProfile, ToolTraceEntry } from "../src/types/transit";
import {
  createShareRecord,
  getAnalyticsSummary,
  getShareRecord,
  listReports,
  recordFeedback,
  updateShareRecord,
  upsertReport,
  type FeedbackRecord,
} from "./store";

// Small server-side LRU-style audio cache (key -> base64 WAV) so repeated phrases play instantly
const ttsCache = new Map<string, { audioBase64: string; mimeType: string; voice: string }>();
const TTS_CACHE_MAX = 80;

// Discovered Indian voices cache per language
let cachedIndianVoices: Array<{
  name: string;
  languageCode: string;
  accent?: string;
  gender?: string;
  persona?: string;
}> | null = null;

const DEFAULT_PREBUILT_VOICE: Record<Lang, string> = {
  mr: "mr-in-assistant-1", // 37yo Parent from Maharashtra, India (native Marathi female!)
  hi: "hi-in-assistant-1", // Warm conversational Indian Hindi/Urdu assistant
  en: "en-in-assistant-1", // 40yo Sibling from India (warm, empathic Indian English/Hinglish)
};

const CURATED_INDIAN_VOICES: Array<{
  name: string;
  label: string;
  languageCode: string;
  accent?: string;
  gender?: string;
  persona?: string;
}> = [
  { name: "mr-in-assistant-1", label: "Aai / Tai (Marathi · Maharashtra)", languageCode: "mr-IN", accent: "Marathi", gender: "female", persona: "Parent from Maharashtra, warm & clear" },
  { name: "mr-in-assistant-2", label: "Baba / Dada (Marathi · Maharashtra)", languageCode: "mr-IN", accent: "Marathi", gender: "male", persona: "Parent from Maharashtra, encouraging" },
  { name: "hi-in-assistant-1", label: "Hindi Companion (Male · Warm)", languageCode: "hi-IN", accent: "Hindi/Hindustani", gender: "male", persona: "Warm conversational friend" },
  { name: "hi-in-advisor-5", label: "Hindi Guide (Female · Calm)", languageCode: "hi-IN", accent: "Awadhi Hindi", gender: "female", persona: "Calm, trustworthy" },
  { name: "en-in-assistant-1", label: "Indian English / Hinglish (Male · Empathic)", languageCode: "en-IN", accent: "Indian English", gender: "male", persona: "Engaging & empathic sibling" },
  { name: "en-in-assistant-10", label: "Indian English / Hinglish (Male · Calm)", languageCode: "en-IN", accent: "Indian English", gender: "male", persona: "Calm & reassuring friend" },
  { name: "en-in-advisor-11", label: "Indian English / Hinglish (Female · Helpful)", languageCode: "en-IN", accent: "Indian English", gender: "female", persona: "Direct, calm & helpful" },
  { name: "Sulafat", label: "Sulafat (Studio Warm · Multilingual)", languageCode: "multi", accent: "Multilingual", gender: "neutral", persona: "Warm studio voice" },
];

const VOICE_STYLE: Record<Lang, string> = {
  mr: "warm, caring, unhurried natural Indian Marathi voice, speaking clearly and gently like a helpful neighbour guiding an elderly person, natural pauses, never robotic",
  hi: "warm, caring, unhurried natural Indian Hindi voice, speaking clearly and gently like a helpful family member guiding an elderly person, natural pauses, never robotic",
  en: "warm, reassuring, unhurried natural Indian English voice, speaking clearly and gently like a helpful guide, natural pauses, never robotic",
};

export function getApiStatus() {
  const configured = Boolean(process.env.GEMINI_API_KEY?.trim());
  return {
    geminiConfigured: configured,
    models: {
      understand: "gemini-3.8-flash",
      vision: "gemini-3.8-flash",
      tts: "gemini-3.8-flash-lite-tts",
      live: "gemini-live-1",
    },
    cachedAudioCount: ttsCache.size,
  };
}

export async function handleListVoices(lang?: Lang) {
  const ai = getAiClient();
  const base = CURATED_INDIAN_VOICES;
  if (!ai) {
    return { mode: "fallback" as const, voices: base };
  }

  try {
    if (!cachedIndianVoices) {
      const voicesApi = (ai as unknown as {
        voices?: {
          list?: (params?: Record<string, unknown>) => Promise<{
            voices?: Array<Record<string, unknown>>;
          }>;
        };
      }).voices;
      const merged: Array<{
        name: string;
        label?: string;
        languageCode: string;
        accent?: string;
        gender?: string;
        persona?: string;
      }> = [...base];

      if (voicesApi?.list) {
        const resMr = await voicesApi.list({ language_code: ["mr-IN"] });
        for (const v of resMr?.voices ?? []) {
          const id = String(v.id ?? "");
          if (id && !merged.some((m) => m.name === id)) {
            merged.push({
              name: id,
              label: `${String(v.display_name ?? id)} (${String(v.accent ?? "Marathi")})`,
              languageCode: String(v.language_code ?? "mr-IN"),
              accent: String(v.accent ?? ""),
              gender: String(v.gender ?? ""),
              persona: String(v.persona ?? ""),
            });
          }
        }
      }
      cachedIndianVoices = merged;
    }

    if (lang) {
      const target = lang === "mr" ? "mr" : lang === "hi" ? "hi" : "en";
      const sorted = [...cachedIndianVoices].sort((a, b) => {
        const am = a.languageCode.toLowerCase().startsWith(target) ? 0 : 1;
        const bm = b.languageCode.toLowerCase().startsWith(target) ? 0 : 1;
        return am - bm;
      });
      return { mode: "gemini" as const, voices: sorted };
    }
    return { mode: "gemini" as const, voices: cachedIndianVoices };
  } catch (err) {
    console.warn("[saathi] listVoices fallback:", err);
    return { mode: "fallback" as const, voices: base };
  }
}

export async function handleTts(body: {
  text?: string;
  lang?: Lang;
  voice?: string;
}) {
  const text = (body.text ?? "").trim();
  const lang: Lang = body.lang ?? "mr";
  if (!text) {
    return { mode: "fallback" as const, error: "Empty text" };
  }
  const chosenVoice = (body.voice ?? "").trim() || DEFAULT_PREBUILT_VOICE[lang];
  const cacheKey = `${lang}|${chosenVoice}|${text.slice(0, 400)}`;
  const cached = ttsCache.get(cacheKey);
  if (cached) {
    return {
      mode: "gemini" as const,
      cached: true,
      voice: cached.voice,
      mimeType: cached.mimeType,
      audioBase64: cached.audioBase64,
    };
  }

  const ai = getAiClient();
  if (!ai) {
    return { mode: "fallback" as const, reason: "no_key" };
  }

  try {
    const interaction = await (
      ai.interactions as unknown as {
        create: (arg: Record<string, unknown>) => Promise<{
          output_audio?: { data?: string; mime_type?: string };
        }>;
      }
    ).create({
      model: "gemini-3.8-flash-lite-tts",
      input: [
        {
          type: "user_input",
          content: [
            {
              type: "text",
              text: text.slice(0, 500),
              annotations: [
                {
                  type: "speech_metadata",
                  style: VOICE_STYLE[lang],
                },
              ],
            },
          ],
        },
      ],
      response_format: { type: "audio" },
      generation_config: {
        speech_config: [{ voice: chosenVoice }],
      },
      api_version: "v1beta",
    });

    const data = interaction.output_audio?.data;
    if (!data) {
      return { mode: "fallback" as const, reason: "empty_audio" };
    }
    const mimeType = interaction.output_audio?.mime_type || "audio/wav";
    if (ttsCache.size >= TTS_CACHE_MAX) {
      const oldest = ttsCache.keys().next().value;
      if (oldest) ttsCache.delete(oldest);
    }
    ttsCache.set(cacheKey, { audioBase64: data, mimeType, voice: chosenVoice });
    return {
      mode: "gemini" as const,
      cached: false,
      voice: chosenVoice,
      mimeType,
      audioBase64: data,
    };
  } catch (err) {
    console.warn("[saathi] Gemini TTS fallback:", err);
    return { mode: "fallback" as const, reason: "tts_error" };
  }
}

function getAiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  return new GoogleGenAI({ apiKey: key, apiVersion: "v1beta" });
}

function getLangName(lang: Lang): string {
  if (lang === "mr") return "Marathi (Devanagari)";
  if (lang === "hi") return "Hindi (Devanagari)";
  return "English";
}

function fallbackUnderstand(text: string | undefined, originStopId: string, profile: RiderProfile) {
  const matched = text ? matchDestinationByQuery(text) : null;
  const toolTrace: ToolTraceEntry[] = [];
  if (!matched) {
    return {
      mode: "fallback" as const,
      destinationId: null,
      profile,
      transcript: text ?? null,
      explanation: null,
      toolTrace,
    };
  }
  const options = findAndRankRoutes({
    originStopId,
    destinationStopId: matched.nearestStopId,
    profile,
    barriers: listReports(),
  });
  toolTrace.push({
    tool: "find_routes",
    args: { originStopId, destinationStopId: matched.nearestStopId, profile },
    resultSummary: `Returned ${options.length} ranked options offline/locally.`,
    timestamp: new Date().toISOString(),
  });
  return {
    mode: "fallback" as const,
    destinationId: matched.id,
    profile,
    transcript: text ?? null,
    explanation: null,
    toolTrace,
    options,
  };
}

export async function handleUnderstand(body: {
  text?: string;
  audioBase64?: string;
  audioMimeType?: string;
  originStopId?: string;
  profile?: RiderProfile;
  lang?: Lang;
}) {
  const originStopId = body.originStopId ?? "stop-cbs";
  const defaultProfile: RiderProfile = body.profile ?? "senior";
  const lang: Lang = body.lang ?? "mr";
  const ai = getAiClient();

  if (!ai) {
    return fallbackUnderstand(body.text, originStopId, defaultProfile);
  }

  const destCatalog = DESTINATIONS.map((d) => `${d.id}: ${d.name.en} (${d.name.mr})`).join("\n");
  const stopCatalog = STOPS.map((s) => `${s.id}: ${s.name.en}`).join("\n");

  const toolTrace: ToolTraceEntry[] = [];
  const functionDeclarations: FunctionDeclaration[] = [
    {
      name: "find_routes",
      description:
        "Find deterministic public transit routes in Chhatrapati Sambhajinagar between two stops.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          destination_id: {
            type: Type.STRING,
            description: "Destination ID from the provided catalog (e.g. dest-ghati).",
          },
          profile: {
            type: Type.STRING,
            description: "senior | wheelchair | low_vision | student | newcomer",
          },
        },
        required: ["destination_id"],
      },
    },
    {
      name: "score_route",
      description: "Return comfort penalty breakdown and barrier notes for a chosen destination and profile.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          destination_id: { type: Type.STRING },
          profile: { type: Type.STRING },
        },
        required: ["destination_id", "profile"],
      },
    },
    {
      name: "report_barrier",
      description: "Record an accessibility barrier report at a stop.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          stop_id: { type: Type.STRING },
          kind: {
            type: Type.STRING,
            description: "broken_footpath | ramp_blocked | no_shelter | bus_late | crowded",
          },
          note: { type: Type.STRING },
        },
        required: ["stop_id", "kind", "note"],
      },
    },
  ];

  const contents: Array<Record<string, unknown>> = [];
  const parts: Array<Record<string, unknown>> = [
    {
      text: `You are Saathi, an inclusive urban mobility assistant for Chhatrapati Sambhajinagar.
Default origin stop: ${originStopId}. Default profile: ${defaultProfile}. Respond in ${getLangName(lang)}.
Known destinations:\n${destCatalog}\nKnown stops:\n${stopCatalog}\n
Rules:
1. Never invent bus numbers, fares, times, or stops.
2. Always call find_routes when the rider wants to go somewhere, then score_route if helpful.
3. Reply in at most 2 short plain sentences easy to read aloud to an older commuter.
${body.text ? `Rider message: ${body.text}` : "Listen to the rider audio clip."}`,
    },
  ];

  if (body.audioBase64 && body.audioMimeType) {
    // Strip codec suffixes like ";codecs=opus" which Gemini inlineData rejects on some formats
    const cleanMime = body.audioMimeType.split(";")[0]?.trim() || "audio/webm";
    parts.push({
      inlineData: {
        mimeType: cleanMime,
        data: body.audioBase64,
      },
    });
  }
  contents.push({ role: "user", parts });

  try {
    const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> => {
      let timer: ReturnType<typeof setTimeout>;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("GEMINI_TIMEOUT")), ms);
      });
      return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
    };

    // Prefer fast gemini-3.1-flash-lite if gemini-3.8-flash spikes or stalls > 12s
    const modelsToTry = ["gemini-3.1-flash-lite", "gemini-3.8-flash"];
    let first = null;
    let usedModel = modelsToTry[0]!;
    let lastErr: unknown = null;
    for (const model of modelsToTry) {
      try {
        first = await withTimeout(
          ai.models.generateContent({
            model,
            contents,
            config: {
              ...(model === "gemini-3.8-flash" ? { thinkingConfig: { thinkingLevel: "low" as never } } : {}),
              tools: [{ functionDeclarations }],
            },
          }),
          12000
        );
        usedModel = model;
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!first) throw lastErr ?? new Error("All Gemini models busy");

    let matchedDestId: string | null = null;
    let resolvedProfile: RiderProfile = defaultProfile;
    let options = undefined;

    const calls = first.functionCalls ?? [];
    for (const call of calls) {
      const args = (call.args ?? {}) as Record<string, unknown>;
      if (call.name === "find_routes" || call.name === "score_route") {
        const destId = String(args.destination_id ?? "");
        const dest = DEST_BY_ID[destId];
        const prof = String(args.profile ?? defaultProfile) as RiderProfile;
        if (dest) {
          matchedDestId = dest.id;
          resolvedProfile = ["senior", "wheelchair", "low_vision", "student", "newcomer"].includes(prof)
            ? prof
            : defaultProfile;
          options = findAndRankRoutes({
            originStopId,
            destinationStopId: dest.nearestStopId,
            profile: resolvedProfile,
            barriers: listReports(),
          });
          toolTrace.push({
            tool: call.name,
            args,
            resultSummary: `Found ${options.length} routes; easiest=${options[0]?.modeSummary ?? "none"} (comfort ${options[0]?.comfortScore ?? "?"}/100)`,
            timestamp: new Date().toISOString(),
          });
        }
      } else if (call.name === "report_barrier") {
        const report: BarrierReport = {
          id: crypto.randomUUID(),
          stopId: String(args.stop_id ?? originStopId),
          kind: (String(args.kind ?? "broken_footpath") as BarrierKind),
          note: String(args.note ?? "Reported via voice"),
          createdAt: new Date().toISOString(),
          isSample: false,
          syncStatus: "synced",
        };
        upsertReport(report);
        toolTrace.push({
          tool: "report_barrier",
          args,
          resultSummary: `Saved barrier report ${report.id}`,
          timestamp: new Date().toISOString(),
        });
      }
    }

    let explanation = first.text?.trim() || null;
    if (options && options.length > 0) {
      const easiest = options[0]!;
      try {
        const explainRes = await withTimeout(
          ai.models.generateContent({
            model: usedModel,
            contents: `Explain in at most 2 short friendly sentences in ${getLangName(lang)} why this option is best for a "${resolvedProfile}" commuter. Use ONLY these verified/estimated facts (say "Not known" for nulls):
Mode: ${easiest.modeSummary}, Time: ${easiest.durationMin ?? "Not known"} min, Fare: ${easiest.fareInr ?? "Not known"} INR, Walking: ${easiest.walkMeters} m, Transfers: ${easiest.transfers}, Active barrier notes: ${easiest.barriers.length}.`,
            ...(usedModel === "gemini-3.8-flash" ? { config: { thinkingConfig: { thinkingLevel: "low" as never } } } : {}),
          }),
          8000
        );
        explanation = explainRes.text?.trim() || explanation;
      } catch {
        explanation = explanation || easiest.why[lang];
      }
    }

    if (!matchedDestId && body.text) {
      const fb = fallbackUnderstand(body.text, originStopId, defaultProfile);
      return { ...fb, mode: "gemini" as const, explanation: explanation ?? fb.explanation, toolTrace: [...toolTrace, ...fb.toolTrace] };
    }

    return {
      mode: "gemini" as const,
      destinationId: matchedDestId,
      profile: resolvedProfile,
      transcript: body.text ?? "(audio input processed by Gemini 3.8 Flash)",
      explanation,
      toolTrace,
      options,
    };
  } catch (err) {
    console.warn("[saathi] Gemini understand fallback:", err);
    return fallbackUnderstand(body.text, originStopId, defaultProfile);
  }
}

export async function handleCheckBus(body: {
  imageBase64?: string;
  expectedRouteNumber?: string;
  destinationName?: string;
  lang?: Lang;
}) {
  const ai = getAiClient();
  const lang: Lang = body.lang ?? "mr";
  if (!ai || !body.imageBase64) {
    return {
      mode: "fallback" as const,
      isMatch: null,
      detectedText: "Offline / GEMINI_API_KEY not configured",
      spokenAnswer:
        lang === "mr"
          ? "कॅमेरा वाचन सध्या ऑफलाइन आहे. कृपया बस नंबर तपासा किंवा ड्रायव्हरला विचारा."
          : lang === "hi"
            ? "कैमरा पढ़ना अभी ऑफ़लाइन है। कृपया बस नंबर देखें या ड्राइवर से पूछें।"
            : "Bus-board reading requires internet & Gemini key. Please ask the conductor or check the board.",
    };
  }

  try {
    let res = null;
    let lastErr: unknown = null;
    for (const model of ["gemini-3.8-flash", "gemini-3.1-flash-lite"]) {
      try {
        res = await ai.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: `Read the bus route number or destination board in this photo.
Expected route: "${body.expectedRouteNumber ?? ""}"
Expected destination: "${body.destinationName ?? ""}"
Return strict JSON with keys: {"isMatch": boolean|null, "detectedText": string, "spokenAnswer": string}.
Write spokenAnswer in ${getLangName(lang)} in 1 short clear sentence. If you cannot read the board clearly, set isMatch to null.`,
                },
                {
                  inlineData: {
                    mimeType: "image/jpeg",
                    data: body.imageBase64,
                  },
                },
              ],
            },
          ],
          config: {
            responseMimeType: "application/json",
            ...(model === "gemini-3.8-flash" ? { thinkingConfig: { thinkingLevel: "low" as never } } : {}),
          },
        });
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!res) throw lastErr ?? new Error("All vision models busy");
    const parsed = JSON.parse(res.text ?? "{}") as {
      isMatch?: boolean | null;
      detectedText?: string;
      spokenAnswer?: string;
    };
    return {
      mode: "gemini" as const,
      isMatch: parsed.isMatch ?? null,
      detectedText: parsed.detectedText ?? "Unknown",
      spokenAnswer: parsed.spokenAnswer ?? "Could not confirm bus board clearly.",
    };
  } catch (err) {
    console.warn("[saathi] check-bus error:", err);
    return {
      mode: "fallback" as const,
      isMatch: null,
      detectedText: "Could not reach Gemini Vision",
      spokenAnswer: "Could not read the bus board right now. Please ask the conductor.",
    };
  }
}

export async function handleLiveToken(body: { lang?: Lang; profile?: RiderProfile }) {
  const ai = getAiClient();
  if (!ai) {
    throw new Error("GEMINI_API_KEY not configured on server");
  }
  const lang = body.lang ?? "mr";
  const profile = body.profile ?? "senior";
  const interaction = await (ai.interactions as unknown as {
    create: (arg: Record<string, unknown>) => Promise<{ id: string }>;
    authTokens: { create: (id: string, opts: Record<string, unknown>) => Promise<{ auth_token: string }> };
  }).create({
    model: "gemini-live-1",
    store: false,
    system_instruction: `You are Saathi, a calm, reassuring transit voice companion in Chhatrapati Sambhajinagar helping a ${profile} commuter. Speak short clear sentences in ${getLangName(lang)}. Never invent bus routes or timings; tell the user to check the screen card or ask the conductor when unsure. Remind them to check traffic before crossing.`,
    generation_config: {
      thinking_level: "low",
      speech_config: [{ voice: "Fola", language: lang === "mr" ? "mr-IN" : lang === "hi" ? "hi-IN" : "en-US" }],
    },
    api_version: "v1beta",
  });

  const tokenRes = await (ai.interactions as unknown as {
    authTokens: { create: (id: string, opts: Record<string, unknown>) => Promise<{ auth_token: string }> };
  }).authTokens.create(interaction.id, { api_version: "v1beta" });

  return {
    interactionId: interaction.id,
    authToken: tokenRes.auth_token,
    model: "gemini-live-1",
  };
}

export function getReports() {
  return listReports();
}

export function addReport(report: BarrierReport) {
  return upsertReport(report);
}

export function addFeedback(entry: FeedbackRecord) {
  return recordFeedback(entry);
}

export function getAnalytics() {
  return getAnalyticsSummary();
}

export function createShareEntry(data: {
  routeSummary: string;
  destinationName: string;
  currentStep: string;
  arrived: boolean;
}) {
  const token = crypto.randomBytes(6).toString("hex");
  const rec = createShareRecord(token, data);
  return { token: rec.token, shareUrl: `/?share=${rec.token}`, expiresAt: rec.expiresAt };
}

export function patchShareEntry(
  token: string,
  patch: { currentStep?: string; arrived?: boolean; routeSummary?: string }
) {
  return updateShareRecord(token, patch);
}

export function getShareEntry(token: string) {
  return getShareRecord(token);
}
