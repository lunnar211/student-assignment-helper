import { splitIntoChunks } from "./text";

export type AIProvider =
  | "groq"
  | "gemini"
  | "openrouter"
  | "pollinations"
  | "nvidia"
  | "huggingface"
  | "cloudflare"
  | "minicpm"
  | "xai"
  | "fallback";

export const AI_UNAVAILABLE_TEXT =
  "AI is temporarily unavailable right now. Please try again in a minute — your text was not changed.";
const FALLBACK_TEXT = AI_UNAVAILABLE_TEXT;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface GenerateOptions {
  maxTokens?: number;
  temperature?: number;
  rotate?: number; // start provider chain at offset for candidate diversity
}

/** Parse a Pollinations reply: either OpenAI-style JSON or plain text. */
function parsePollinationsResponse(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("{")) {
    try {
      const data = JSON.parse(trimmed) as {
        choices?: { message?: { content?: string } }[];
      };
      const content = data.choices?.[0]?.message?.content?.trim();
      if (content) return content;
    } catch {
      // Not JSON — fall through to plain text.
    }
  }
  return trimmed;
}

async function tryGroq(
  prompt: string,
  maxTokens: number,
  temperature: number,
): Promise<string | null> {
  const groqKey = process.env.GROQ_API_KEY;
  if (!groqKey) return null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${groqKey}`,
        },
        body: JSON.stringify({
          model: attempt===0?(process.env.GROQ_MODEL ?? "openai/gpt-oss-20b"):"openai/gpt-oss-120b",
          messages: [
            {
              role: "system",
              content:
                "You are a helpful writing assistant for students. Follow the user's instruction exactly and output only the requested text, no preamble.",
            },
            { role: "user", content: prompt },
          ],
          temperature,
          max_tokens: maxTokens,
          reasoning_effort: "low",
        }),
        signal: AbortSignal.timeout(8000),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          choices?: { message?: { content?: string } }[];
        };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) return text;
      }
    } catch {
      // Retry once, then fall through to Pollinations.
    }
    if (attempt === 0) await sleep(1000);
  }
  return null;
}



const SYSTEM_PROMPT =
  "You are a helpful writing assistant for students. Follow the user's instruction exactly and output only the requested text, no preamble.";

/** Gemini free tier (GEMINI_API_KEY in Vercel). Mirrors TuneCraft's setup. */
async function tryGemini(
  prompt: string,
  maxTokens: number,
  temperature: number,
): Promise<string | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const model = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
  for (const modelTry of ["gemini-2.0-flash-lite",model]) { try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelTry)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature, maxOutputTokens: maxTokens, thinkingConfig: { thinkingBudget: 0 } },
        }),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) continue;
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? "")
      .join("")
      .trim();
    if (text) return text;
  } catch { /* next model */ } }
  return null;
}

/** OpenRouter free router (OPENROUTER_API_KEY in Vercel). */
async function tryOpenRouter(
  prompt: string,
  maxTokens: number,
  temperature: number,
): Promise<string | null> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
        "HTTP-Referer": "https://student-assignment-helper.vercel.app",
        "X-Title": "Student Assignment Helper",
      },
      body: JSON.stringify({
        model: "openrouter/free",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: prompt },
        ],
        temperature,
        max_tokens: maxTokens,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}


/** Generic OpenAI-compatible free providers, env keys only (never in code).
 *  NVIDIA_API_KEY (integrate.api.nvidia.com), HF_TOKEN (router.huggingface.co),
 *  CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID. Models overridable via env. */
async function tryOpenAICompat(url:string,key:string|undefined,model:string,prompt:string,maxTokens:number,temperature:number):Promise<string|null>{
  if(!key) return null;
  try{ const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${key}`},
    body:JSON.stringify({model,messages:[{role:"system",content:SYSTEM_PROMPT},{role:"user",content:prompt}],temperature,max_tokens:maxTokens}),
    signal:AbortSignal.timeout(9000)});
    if(!res.ok) return null;
    const d=await res.json() as {choices?:{message?:{content?:string}}[]};
    return d.choices?.[0]?.message?.content?.trim()||null;
  }catch{return null;}
}
const tryNvidia=async(p:string,m:number,t:number)=>{const models=[process.env.NVIDIA_MODEL??"qwen/qwen3-next-80b-a3b-instruct","openai/gpt-oss-20b","nvidia/nemotron-3.5-lightning-30b-a3b"];try{return await Promise.any(models.map(async model=>{const r=await tryOpenAICompat("https://integrate.api.nvidia.com/v1/chat/completions",process.env.NVIDIA_API_KEY,model,p,m,t);if(!r)throw new Error(model);return r;}));}catch{return null;}};
const tryHuggingFace=(p:string,m:number,t:number)=>tryOpenAICompat("https://router.huggingface.co/v1/chat/completions",process.env.HF_TOKEN??process.env.HUGGINGFACE_API_KEY,process.env.HF_MODEL??"meta-llama/Llama-3.3-70B-Instruct",p,m,t);
const tryMiniCPM=(p:string,m:number,t:number)=>tryOpenAICompat(process.env.MINICPM_API_URL??"https://api.modelbest.ai/v1/chat/completions",process.env.MINICPM_API_KEY,process.env.MINICPM_MODEL??"MiniCPM-o-5_5",p,m,t);
const tryXAI=(p:string,m:number,t:number)=>tryOpenAICompat("https://api.x.ai/v1/chat/completions",process.env.XAI_API_KEY,process.env.XAI_MODEL??"grok-4.3",p,m,t);
const tryCloudflare=(p:string,m:number,t:number)=>process.env.CLOUDFLARE_ACCOUNT_ID?tryOpenAICompat(`https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions`,process.env.CLOUDFLARE_API_TOKEN,process.env.CLOUDFLARE_MODEL??"@cf/meta/llama-3.3-70b-instruct-fp8-fast",p,m,t):Promise.resolve(null);
export function configuredProviders():string[]{return ["GROQ_API_KEY","GEMINI_API_KEY","OPENROUTER_API_KEY","NVIDIA_API_KEY","HF_TOKEN","CLOUDFLARE_API_TOKEN","MINICPM_API_KEY","XAI_API_KEY"].filter(k=>!!process.env[k]);}

async function tryPollinations(prompt: string, temperature: number): Promise<string | null> {
  // Pollinations' free (anonymous) tier currently exposes a single model family
  // ("openai-fast", aliases "openai" / "gpt-oss"). We still vary the model
  // parameter and the seed across attempts, because a fresh request path + a
  // new sample is what gets past a transient 429 / timeout.
  const attempts: { model?: string; seed?: number }[] = [
    {},
    { model: "openai-fast", seed: Math.floor(Math.random() * 1_000_000_000) },
  ];
  const backoffs = [500, 1000];

  for (let i = 0; i < attempts.length; i++) {
    try {
      const params = new URLSearchParams();
      if (attempts[i].model) params.set("model", attempts[i].model as string);
      if (attempts[i].seed !== undefined) params.set("seed", String(attempts[i].seed));
      // Temperature is not a documented GET parameter; the model default is used.
      void temperature;
      const qs = params.toString();
      const url = `https://text.pollinations.ai/${encodeURIComponent(prompt)}${
        qs ? `?${qs}` : ""
      }`;
      const res = await fetch(url, {
        headers: { Accept: "text/plain" },
        signal: AbortSignal.timeout(12000),
      });

      if (res.ok) {
        const text = parsePollinationsResponse(await res.text());
        if (text) return text;
      } else if (res.status === 400 || res.status === 404) {
        // Invalid model/alias upstream (seen 18 Dec 2026: anonymous tier
        // maps to a model name its own API rejects). Seed variation cannot
        // heal that — fail fast instead of burning ~17s of retries.
        return null;
      }
    } catch {
      // Next attempt.
    }
    if (i < attempts.length - 1) await sleep(backoffs[i] ?? 5000);
  }
  return null;
}

/**
 * One AI call with retries across backends.
 * Order: Groq, Gemini, OpenRouter (each only if its key is set in Vercel),
 * then keyless Pollinations. Experiential Labs intentionally excluded
 * for privacy (free plan stores content by default).
 */
const promptCache=new Map<string,{text:string;provider:AIProvider;at:number}>();
export async function generateText(
  prompt: string,
  opts: GenerateOptions = {},
): Promise<{ text: string; provider: AIProvider }> {
  // Hard cap: sequential provider groups + pollinations retries can exceed
  // Vercel's 60s function limit when free tiers rate-limit/slow down.
  const ck=prompt.slice(0,4000)+"|"+(opts.temperature??0.7)+"|"+(opts.rotate??0);
  const hit=promptCache.get(ck); if(hit&&Date.now()-hit.at<600000) return {text:hit.text,provider:hit.provider};
  const out=await Promise.race([
    generateTextInner(prompt, opts),
    sleep(15000).then(() => ({ text: FALLBACK_TEXT, provider: "fallback" as AIProvider })),
  ]);
  if(out.provider!=="fallback"){ if(promptCache.size>200)promptCache.clear(); promptCache.set(ck,{...out,at:Date.now()}); }
  return out;
}
async function generateTextInner(
  prompt: string,
  opts: GenerateOptions = {},
): Promise<{ text: string; provider: AIProvider }> {
  const maxTokens = opts.maxTokens ?? 3000;
  const temperature = opts.temperature ?? 0.7;

  const chain: [AIProvider, () => Promise<string | null>][] = [
    ["groq", () => tryGroq(prompt, maxTokens, temperature)],
    ["gemini", () => tryGemini(prompt, maxTokens, temperature)],
    ["openrouter", () => tryOpenRouter(prompt, maxTokens, temperature)],
    ["nvidia", () => tryNvidia(prompt, maxTokens, temperature)],
    ["huggingface", () => tryHuggingFace(prompt, maxTokens, temperature)],
    ["cloudflare", () => tryCloudflare(prompt, maxTokens, temperature)],
    ["minicpm", () => tryMiniCPM(prompt, maxTokens, temperature)],
    ["xai", () => tryXAI(prompt, maxTokens, temperature)],
    ["pollinations", () => tryPollinations(prompt, temperature)],
  ];
  const start = ((opts.rotate ?? 0) % chain.length + chain.length) % chain.length;
  const ordered = [...chain.slice(start), ...chain.slice(0, start)];
  // Race configured providers in parallel (sequential fallback x7 timeouts
  // exceeded Vercel 60s). First success wins; pollinations only if all fail.
  // Parallel race: every configured safe provider at once, fastest wins.
  // Unconfigured providers are skipped instantly (no timeout burn).
  const envFor:Record<string,string|undefined>={groq:process.env.GROQ_API_KEY,gemini:process.env.GEMINI_API_KEY,openrouter:process.env.OPENROUTER_API_KEY,nvidia:process.env.NVIDIA_API_KEY,huggingface:process.env.HF_TOKEN??process.env.HUGGINGFACE_API_KEY,cloudflare:process.env.CLOUDFLARE_API_TOKEN,minicpm:process.env.MINICPM_API_KEY,xai:process.env.XAI_API_KEY};
  const keyed = ordered.filter(([p])=>p!=="pollinations"&&envFor[p]);
  const racers = keyed.map(async ([provider,fn])=>{ const text=await fn(); if(!text) throw new Error(provider); return {text,provider}; });
  // Pollinations hedged in after 4s only if keyed providers are slow.
  racers.push(sleep(4000).then(async()=>{ const text=await tryPollinations(prompt,temperature); if(!text) throw new Error("pollinations"); return {text,provider:"pollinations" as AIProvider}; }));
  try { return await Promise.any(racers); } catch { return { text: FALLBACK_TEXT, provider: "fallback" }; }
}

export interface ChunkResult {
  index: number;
  input: string;
  output: string;
  ok: boolean;
  provider: AIProvider;
}

/**
 * Run one prompt per chunk (up to `concurrency` in parallel). A failed chunk
 * keeps its ORIGINAL text so one flaky call never kills a long document.
 */
export async function processChunks(
  chunks: string[],
  buildPrompt: (chunk: string) => string,
  opts: GenerateOptions & { concurrency?: number } = {},
): Promise<ChunkResult[]> {
  const concurrency = Math.max(1, Math.min(4, opts.concurrency ?? 3));
  const results: ChunkResult[] = new Array(chunks.length);
  let next = 0;

  async function worker() {
    while (next < chunks.length) {
      const index = next++;
      const input = chunks[index];
      const { text, provider } = await generateText(buildPrompt(input), opts);
      const ok = provider !== "fallback";
      results[index] = {
        index,
        input,
        output: ok ? text : input,
        ok,
        provider,
      };
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, chunks.length) }, () => worker()),
  );
  return results;
}

export interface ChunkedResult {
  text: string;
  provider: AIProvider;
  failedChunks: number;
  chunkCount: number;
}

/**
 * Rewrite a long text chunk by chunk (~700 words each) and rejoin in order.
 * When EVERY chunk fails, returns the fallback text with provider "fallback"
 * so the caller can treat the whole call as failed. Partial failures keep
 * the original wording for just those chunks.
 */
export async function generateTextChunked(
  buildPrompt: (chunk: string) => string,
  text: string,
  opts: GenerateOptions & { maxWords?: number; concurrency?: number } = {},
): Promise<ChunkedResult> {
  const chunks = splitIntoChunks(text, opts.maxWords ?? 700);
  const results = await processChunks(chunks, buildPrompt, opts);
  const failedChunks = results.filter((r) => !r.ok).length;
  const provider: AIProvider =
    results.find((r) => r.provider !== "fallback")?.provider ?? "fallback";

  if (failedChunks === chunks.length) {
    return { text: FALLBACK_TEXT, provider: "fallback", failedChunks, chunkCount: chunks.length };
  }
  return {
    text: results.map((r) => r.output).join("\n\n"),
    provider,
    failedChunks,
    chunkCount: chunks.length,
  };
}

/** Generate diverse candidates in parallel (rotated providers + varied prompts). */
export async function generateCandidates(prompts: string[], opts: GenerateOptions = {}): Promise<{text:string;provider:AIProvider}[]> {
  const results = await Promise.all(prompts.map((prompt,i)=>generateText(prompt,{...opts,rotate:i,temperature:(opts.temperature??0.85)+i*0.07})));
  const seen=new Set<string>(); return results.filter(r=>r.provider!=="fallback" && !seen.has(r.text) && seen.add(r.text));
}
export function providerStatus(){return {configured:configuredProviders(),chain:["groq","gemini","openrouter","nvidia","huggingface","cloudflare","minicpm","xai","pollinations"]};}

/** Safe diagnostics: status codes only, never key values. */
export async function pingProviders(){
  const tests:[string,string,string|undefined,string][]=[
    ["groq","https://api.groq.com/openai/v1/chat/completions",process.env.GROQ_API_KEY,"openai/gpt-oss-20b"],
    ["openrouter","https://openrouter.ai/api/v1/chat/completions",process.env.OPENROUTER_API_KEY,"openrouter/free"],
    ["nvidia","https://integrate.api.nvidia.com/v1/chat/completions",process.env.NVIDIA_API_KEY,process.env.NVIDIA_MODEL??"meta/llama-3.3-70b-instruct"],
    ["huggingface","https://router.huggingface.co/v1/chat/completions",process.env.HF_TOKEN,process.env.HF_MODEL??"meta-llama/Llama-3.3-70B-Instruct"],
  ];
  const out:Record<string,unknown>={};
  await Promise.all(tests.map(async([name,url,key,model])=>{
    if(!key){out[name]="no-key";return;}
    const t=Date.now();
    try{const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${key}`},body:JSON.stringify({model,messages:[{role:"user",content:"Say OK"}],max_tokens:5}),signal:AbortSignal.timeout(9000)});
      out[name]={status:r.status,ms:Date.now()-t,body:(await r.text()).slice(0,180)};}catch(e){out[name]={error:String(e).slice(0,120),ms:Date.now()-t};}
  }));
  // Gemini separately
  const gk=process.env.GEMINI_API_KEY; const model=process.env.GEMINI_MODEL??"gemini-2.5-flash";
  if(!gk) out.gemini="no-key"; else {const t=Date.now(); try{const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":gk},body:JSON.stringify({contents:[{parts:[{text:"Say OK"}]}],generationConfig:{maxOutputTokens:5}}),signal:AbortSignal.timeout(9000)}); out.gemini={model,status:r.status,ms:Date.now()-t,body:(await r.text()).slice(0,180)};}catch(e){out.gemini={error:String(e).slice(0,120)};}}
  return out;
}
