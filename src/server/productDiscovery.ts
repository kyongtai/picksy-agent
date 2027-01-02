import { createSign } from "node:crypto";
import type { ProductCandidate, AIReview } from "../types";

type SearchResult = { title?: string; url?: string; content?: string };
type ServiceAccount = { project_id?: string; client_email?: string; private_key?: string; token_uri?: string };
const categories = ["Kitchen", "Cleaning", "Storage", "Bathroom", "Small Space", "Other"];
const clean = (v: unknown, n = 500) => typeof v === "string" ? v.trim().slice(0, n) : "";
const score = (v: unknown) => Math.max(1, Math.min(5, Math.round(Number(v) || 1)));

function asinFrom(url: string) {
  try {
    const u = new URL(url);
    if (!/(^|\.)amazon\.com$/i.test(u.hostname)) return "";
    const m = u.pathname.match(/\/(?:dp|gp\/product|product)\/([A-Z0-9]{10})(?:[/?]|$)/i);
    return m ? m[1].toUpperCase() : "";
  } catch { return ""; }
}

async function search(key: string, query: string): Promise<SearchResult[]> {
  const r = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: key, query, search_depth: "advanced", max_results: 10 }),
    signal: AbortSignal.timeout(30000)
  });
  if (!r.ok) throw new Error("Tavily search failed (HTTP " + r.status + "). Check the API key and usage.");
  const data = await r.json() as { results?: SearchResult[] };
  return Array.isArray(data.results) ? data.results : [];
}

function base64url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url");
}

async function googleAccessToken(rawCredentials: string) {
  let account: ServiceAccount;
  try { account = JSON.parse(rawCredentials) as ServiceAccount; }
  catch { throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON must contain valid service-account JSON."); }
  if (!account.project_id || !account.client_email || !account.private_key) {
    throw new Error("Google service-account JSON is missing project_id, client_email, or private_key.");
  }
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64url(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/cloud-platform",
    aud: account.token_uri || "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));
  const unsigned = header + "." + claim;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  const assertion = unsigned + "." + signer.sign(account.private_key, "base64url");
  const response = await fetch(account.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    }),
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json() as { access_token?: string; error_description?: string };
  if (!response.ok || !data.access_token) {
    throw new Error("Google OAuth token request failed (HTTP " + response.status + "): " + (data.error_description || "No access token returned."));
  }
  return { token: data.access_token, project: account.project_id };
}

async function analyzeWithAgentPlatform(
  system: string,
  input: unknown,
  credentialsJson: string,
  configuredProject: string
) {
  if (!credentialsJson) {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is missing. PICKSY needs its existing Google Cloud service-account credentials for Agent Platform.");
  }
  const auth = await googleAccessToken(credentialsJson);
  const project = configuredProject || auth.project;
  const location = "global";
  const model = "gemini-3.8-flash";
  const endpoint = "https://aiplatform.googleapis.com/v1/projects/" +
    encodeURIComponent(project) + "/locations/" + location +
    "/publishers/google/models/" + model + ":generateContent";
  let lastParseError = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const retryInstruction = attempt === 0 ? "" :
      "\n\nIMPORTANT: Your previous response was not valid JSON. Return one complete, syntactically valid JSON object only. Do not use Markdown fences, comments, trailing commas, or explanatory text. Keep the response concise and include only the required product fields.";
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + auth.token,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system + retryInstruction }] },
        contents: [{ role: "user", parts: [{ text: JSON.stringify(input) }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 8192,
          responseMimeType: "application/json"
        }
      }),
      signal: AbortSignal.timeout(90000)
    });
    const raw = await response.text();
    if (!response.ok) {
      throw new Error("Google Agent Platform Gemini request failed (HTTP " + response.status + "): " + raw.slice(0, 900));
    }
    let payload: {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
      promptFeedback?: { blockReason?: string };
    };
    try { payload = JSON.parse(raw) as typeof payload; }
    catch { throw new Error("Google Agent Platform returned invalid JSON."); }
    const output = payload.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim() || "";
    if (!output) {
      throw new Error("Google Agent Platform returned no analysis text. " +
        (payload.promptFeedback?.blockReason || payload.candidates?.[0]?.finishReason || "Empty model response."));
    }
      const unfenced = output.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    const first = unfenced.indexOf("{");
    const last = unfenced.lastIndexOf("}");
    if (first >= 0 && last > first) {
      try {
        const parsed = JSON.parse(unfenced.slice(first, last + 1)) as { products?: Array<Record<string, unknown>> };
        if (Array.isArray(parsed.products)) return parsed;
        lastParseError = "JSON object is missing a products array.";
      } catch (error) {
        lastParseError = error instanceof Error ? error.message : "Invalid JSON syntax.";
      }
    } else {
      lastParseError = "Response did not contain a complete JSON object.";
    }
    if (payload.candidates?.[0]?.finishReason === "MAX_TOKENS") {
      lastParseError = "Gemini output was truncated at the token limit.";
    }
  }
  throw new Error("Gemini returned malformed product-analysis JSON after one retry: " + lastParseError);
}


async function analyzeWithOpenRouter(
  system: string,
  input: unknown,
  apiKey: string
) {
  if (!apiKey) throw new Error("OPENROUTER_API_KEY is missing; fallback analysis is unavailable.");

  // Try several free endpoints, then OpenRouter's automatic free-model router.
  const models = [
    "google/gemma-4-26b-a4b-it:free",
    "google/gemma-4-31b-it:free",
    "nvidia/nemotron-3-super-120b-a12b:free",
    "openrouter/free"
  ];
  const failures: string[] = [];

  for (const model of models) {
    try {
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + apiKey,
          "Content-Type": "application/json",
          "HTTP-Referer": "http://localhost:5173",
          "X-Title": "PICKSY Studio"
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: system + "\nReturn one valid JSON object only. Do not use Markdown fences or explanatory text." },
            { role: "user", content: JSON.stringify(input) }
          ],
          temperature: 0,
          max_tokens: 8192
        }),
        signal: AbortSignal.timeout(90000)
      });
      const raw = await response.text();
      if (!response.ok) {
        failures.push(model + " HTTP " + response.status + ": " + raw.slice(0, 220));
        console.warn("[PICKSY][Discovery] OpenRouter model unavailable; trying next:", model, response.status);
        continue;
      }

      let payload: { choices?: Array<{ message?: { content?: string | Array<{ text?: string }> }; finish_reason?: string }> };
      try { payload = JSON.parse(raw) as typeof payload; }
      catch {
        failures.push(model + ": invalid response envelope");
        continue;
      }
      const content = payload.choices?.[0]?.message?.content;
      const output = (typeof content === "string" ? content : Array.isArray(content) ? content.map(part => part.text || "").join("") : "").trim();
      const unfenced = output.replace(/^\`\`\`(?:json)?\\s*/i, "").replace(/\\s*\`\`\`$/, "").trim();
      const first = unfenced.indexOf("{");
      const last = unfenced.lastIndexOf("}");
      if (first < 0 || last <= first) {
        failures.push(model + ": no complete JSON object");
        continue;
      }
      try {
        const parsed = JSON.parse(unfenced.slice(first, last + 1)) as { products?: Array<Record<string, unknown>> };
        if (!Array.isArray(parsed.products)) {
          failures.push(model + ": products array missing");
          continue;
        }
        console.info("[PICKSY][Discovery] Analysis completed with OpenRouter model:", model);
        return { ...parsed, _analysisModel: model };
      } catch {
        failures.push(model + ": malformed product-analysis JSON");
      }
    } catch (error) {
      failures.push(model + ": " + (error instanceof Error ? error.message : "request failed"));
    }
  }

  throw new Error("All OpenRouter fallback models failed: " + failures.join(" | ").slice(0, 1400));
}

export async function discoverProducts(
  rawCategory: unknown,
  tavilyKey: string,
  googleCredentialsJson: string,
  googleProject: string,
  rawExcludeAsins: unknown = [],
  openRouterKey = ""
) {
  const category = categories.includes(String(rawCategory)) ? String(rawCategory) : "Kitchen";
  if (!tavilyKey) throw new Error("TAVILY_API_KEY is missing. Add it to .env.local and restart PICKSY Studio.");

  const excludeAsins = new Set(
    (Array.isArray(rawExcludeAsins) ? rawExcludeAsins : [])
      .map(value => clean(value, 10).toUpperCase())
      .filter(value => /^[A-Z0-9]{10}$/.test(value))
      .slice(0, 500)
  );
  const found = new Map<string, { asin: string; url: string; title: string; evidence: string[] }>();
  const queryRounds = [
    [
      "site:amazon.com/dp " + category + " useful products customer reviews",
      "Amazon " + category + " best selling products common complaints review",
      "best " + category + " products practical problems product reviews"
    ],
    [
      "site:amazon.com " + category + " product organizer tool gadget buyer guide tested alternatives",
      "Amazon " + category + " highly rated practical household products review comparison"
    ],
    [
      "site:amazon.com/dp " + category + " innovative everyday problem solving products",
      "Amazon " + category + " niche useful products customer feedback buying guide"
    ]
  ];
  let searchRounds = 0;
  for (const queries of queryRounds) {
    searchRounds += 1;
    const results = (await Promise.all(queries.map(q => search(tavilyKey, q)))).flat();
    for (const r of results) {
      const url = clean(r.url, 1000);
      const asin = asinFrom(url);
      if (!asin || excludeAsins.has(asin)) continue;
      const entry = found.get(asin) || {
        asin,
        url: "https://www.amazon.com/dp/" + asin,
        title: clean(r.title, 180) || "Amazon product",
        evidence: []
      };
      const snippet = clean(r.content, 1000);
      if (snippet && !entry.evidence.includes(snippet)) entry.evidence.push(snippet);
      found.set(asin, entry);
    }
    // Gather a wider pool so the AI can return up to five genuinely new products.
    if (found.size >= 10) break;
  }
  const sourceProducts = [...found.values()].slice(0, 15);
  if (!sourceProducts.length) {
    throw new Error(excludeAsins.size
      ? "No new Amazon ASINs were found after three search rounds. Existing products were excluded; try another category later."
      : "No Amazon product page with a verifiable ASIN was found. Try another category.");
  }

  const system = 'You are a cautious US Amazon affiliate product researcher. Return ONLY JSON with a products array. Each product: asin, name, notes, scores (demand,visual,intent,trust,economics,differentiation,repeatability all 1-5), reviewSummary, checks (listingVerified,factsSourced,assetRightsVerified,safetyChecked,affiliateEligible each pass|warning|block), evidence array. Return up to 5 unique products, only using supplied ASINs. Never invent product facts, sales, price, ratings, commission, stock, reviews or personal testing. If evidence is thin use warning and low scores. Asset rights and affiliate eligibility must be warning unless explicitly proven. Safety must be warning unless authoritative evidence proves otherwise.';
  let parsed: { products?: Array<Record<string, unknown>>; _analysisModel?: string };
  let analysisProvider = "Google Agent Platform";
  let analysisModel = "gemini-3.8-flash";
  try {
    if (!googleCredentialsJson) throw new Error("Google service-account credentials are not configured.");
    parsed = await analyzeWithAgentPlatform(
      system,
      { category, products: sourceProducts },
      googleCredentialsJson,
      googleProject
    );
  } catch (googleError) {
    const reason = googleError instanceof Error ? googleError.message : "Unknown Google analysis error.";
    console.warn("[PICKSY][Discovery] Agent Platform unavailable; switching to OpenRouter:", reason);
    try {
      parsed = await analyzeWithOpenRouter(system, { category, products: sourceProducts }, openRouterKey);
      analysisProvider = "OpenRouter fallback";
      analysisModel = String(parsed._analysisModel || "OpenRouter free-model fallback");
    } catch (fallbackError) {
      const fallbackReason = fallbackError instanceof Error ? fallbackError.message : "Unknown fallback error.";
      console.warn("[PICKSY][Discovery] Remote AI analysis unavailable; using evidence-only local fallback:", fallbackReason);
      parsed = {
        products: sourceProducts.slice(0, 5).map(source => ({
          asin: source.asin,
          name: source.title,
          notes: source.evidence.slice(0, 3).join(" ").slice(0, 1200),
          scores: {
            demand: 1,
            visual: 2,
            intent: 2,
            trust: 1,
            economics: 1,
            differentiation: 1,
            repeatability: 1
          },
          reviewSummary: "원격 AI 분석이 실패하여 검색 결과의 제목과 근거만 보존했습니다. 상품성·가격·리뷰·안전성은 분석 또는 검증되지 않았습니다.",
          checks: {
            listingVerified: "warning",
            factsSourced: "warning",
            assetRightsVerified: "warning",
            safetyChecked: "warning",
            affiliateEligible: "warning"
          }
        })),
        _analysisModel: "evidence-only-local-fallback"
      };
      analysisProvider = "Local evidence-only fallback";
      analysisModel = "No AI model (Tavily evidence only)";
    }
  }

  const candidates: ProductCandidate[] = [];
  for (const item of (parsed.products || []).slice(0, 5)) {
    const asin = clean(item.asin, 10).toUpperCase();
    const source = sourceProducts.find(p => p.asin === asin);
    if (!source) continue;
    const s = (item.scores || {}) as Record<string, unknown>;
    const c = (item.checks || {}) as Record<string, unknown>;
    const checks = {
      listingVerified: c.listingVerified === "pass" ? "pass" as const : c.listingVerified === "block" ? "block" as const : "warning" as const,
      factsSourced: c.factsSourced === "pass" ? "pass" as const : c.factsSourced === "block" ? "block" as const : "warning" as const,
      assetRightsVerified: "warning" as const,
      safetyChecked: "warning" as const,
      affiliateEligible: "warning" as const
    };
    const status = Object.values(checks).includes("block") ? "blocked" : Object.values(checks).every(v => v === "pass") ? "passed" : "warning";
    const aiReview: AIReview = {
      status,
      summary: clean(item.reviewSummary, 700) || "AI research completed; review unresolved checks.",
      checkedAt: new Date().toISOString(),
      checks,
      evidence: [source.url, ...source.evidence].slice(0, 8)
    };
    candidates.push({
      id: crypto.randomUUID(),
      name: clean(item.name, 160) || source.title,
      asin,
      category,
      url: source.url,
      notes: clean(item.notes, 1500),
      scores: {
        demand: score(s.demand),
        visual: score(s.visual),
        intent: score(s.intent),
        trust: score(s.trust),
        economics: score(s.economics),
        differentiation: score(s.differentiation),
        repeatability: score(s.repeatability)
      },
      verification: {
        listingVerified: checks.listingVerified === "pass",
        factsSourced: checks.factsSourced === "pass",
        assetRightsVerified: false,
        safetyChecked: false,
        affiliateEligible: false
      },
      aiReview,
      status: "Candidate",
      createdAt: new Date().toISOString()
    });
  }
  if (!candidates.length) throw new Error("AI did not return candidates tied to verified Amazon ASIN results. Nothing was saved.");
  return {
    category,
    candidates,
    searchedAt: new Date().toISOString(),
    sourceCount: sourceProducts.length,
    excludedExistingCount: excludeAsins.size,
    searchRounds,
    analysisProvider,
    analysisModel
  };
}
