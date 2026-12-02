import { execFile } from "node:child_process";

const MAX_CACHE_ENTRIES = 200;
const cache = new Map();

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
// Higher reasoning needs more wall-clock time before we kill the pi subprocess.
const TIMEOUT_BY_LEVEL = { off: 20000, minimal: 20000, low: 30000, medium: 60000, high: 90000, xhigh: 120000, max: 180000 };

// Daemon-wide defaults (empty = use pi's own configured default).
const DEFAULT_MODEL = process.env.AURAFARMER_MODEL || "";
const DEFAULT_THINKING = process.env.AURAFARMER_THINKING || "";

// --- Model catalogue (parsed from `pi --list-models`, cached 5 min) ---
let modelCache = { at: 0, models: [] };

export function listModels(force = false) {
  if (!force && Date.now() - modelCache.at < 300000 && modelCache.models.length) {
    return Promise.resolve(modelCache.models);
  }
  return new Promise((resolve) => {
    execFile("pi", ["--list-models"], { timeout: 15000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(modelCache.models);
      const models = stdout.split("\n").slice(1)
        .map(line => line.trim().split(/\s+/))
        .filter(t => t.length >= 5)
        .map(t => ({ id: `${t[0]}/${t[1]}`, provider: t[0], model: t[1], thinking: t[4] === "yes" }));
      modelCache = { at: Date.now(), models };
      resolve(models);
    });
  });
}

// Validate user-supplied options against the real catalogue (never forward raw strings to argv).
async function resolveOptions({ model, thinking } = {}) {
  model = model || DEFAULT_MODEL;
  thinking = thinking || DEFAULT_THINKING;
  const args = [];
  let supportsThinking = true;

  if (model) {
    const known = (await listModels()).find(m => m.id === model);
    if (!known) throw new Error(`Unknown model: ${model}`);
    args.push("--model", known.id);
    supportsThinking = known.thinking;
  }
  if (thinking) {
    if (!THINKING_LEVELS.includes(thinking)) throw new Error(`Invalid thinking level: ${thinking}`);
    if (supportsThinking) args.push("--thinking", thinking);
  }
  return { args, model: model || "default", thinking: supportsThinking ? (thinking || "default") : "n/a" };
}

function runPi(prompt, extraArgs = [], timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const child = execFile("pi", [
      "--no-session",
      "--no-tools",
      "--no-extensions",
      ...extraArgs,
      "-p",
      "--",
      prompt,
    ], {
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      env: process.env,
    }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve(stdout);
    });
    // Immediately end stdin pipe so pi does not block waiting for EOF
    child.stdin.end();
  });
}

export async function solveQuestion(question, choices, options = {}) {
  if (!question || !Array.isArray(choices) || choices.length === 0) {
    throw new Error("Invalid question or choices provided.");
  }

  const opts = await resolveOptions(options);
  const timeoutMs = options.timeoutMs || TIMEOUT_BY_LEVEL[options.thinking || DEFAULT_THINKING] || 60000;

  const cacheKey = JSON.stringify([
    question.trim().toLowerCase(),
    choices.map(c => c.trim().toLowerCase()),
    opts.model,
    opts.thinking,
  ]);

  if (cache.has(cacheKey)) {
    const cached = cache.get(cacheKey);
    console.log(`[Cache Hit] "${question.slice(0, 45)}..." -> Choice ${cached.choice_index}`);
    return { ...cached, cached: true };
  }

  const formattedChoices = choices.map((c, idx) => `${idx}: ${c}`).join("\n");
  const prompt = `You are an automated corporate cybersecurity awareness solver.
Choose the single safest and most compliant choice.

Question:
${question}

Choices:
${formattedChoices}

Output ONLY valid JSON in this exact shape:
{
  "choice_index": <number 0 to ${choices.length - 1}>,
  "reason": "<short explanation, max 15 words>"
}`;

  console.log(`[Pi Query] Solving: "${question.slice(0, 50)}..." (${choices.length} choices, model=${opts.model}, thinking=${opts.thinking})`);
  const startTime = Date.now();

  const stdout = await runPi(prompt, opts.args, timeoutMs);

  // Extract JSON from code fence or non-greedy object match
  const fenceMatch = stdout.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  const rawJson = fenceMatch ? fenceMatch[1] : (stdout.match(/\{[\s\S]*?"choice_index"[\s\S]*?\}/) || [null])[0];
  if (!rawJson) {
    throw new Error(`Failed to locate JSON response in model output: ${stdout}`);
  }

  const parsed = JSON.parse(rawJson);
  if (typeof parsed.choice_index !== "number" || parsed.choice_index < 0 || parsed.choice_index >= choices.length) {
    throw new Error(`Invalid choice_index: ${parsed.choice_index} for ${choices.length} choices`);
  }

  const elapsed = Date.now() - startTime;
  const result = {
    choice_index: parsed.choice_index,
    choice_text: choices[parsed.choice_index],
    reason: parsed.reason || "Selected best security answer",
    elapsed_ms: elapsed,
    model: opts.model,
    thinking: opts.thinking,
  };

  console.log(`[Pi Solved] Choice ${result.choice_index} (${result.reason}) [${elapsed}ms]`);

  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    cache.delete(oldestKey);
  }
  cache.set(cacheKey, result);
  return result;
}
