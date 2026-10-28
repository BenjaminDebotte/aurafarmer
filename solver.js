import { execFile } from "node:child_process";

const MAX_CACHE_ENTRIES = 200;
const cache = new Map();

function runPi(prompt, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const child = execFile("pi", [
      "--no-session",
      "--no-tools",
      "--no-extensions",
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

export async function solveQuestion(question, choices, timeoutMs = 20000) {
  if (!question || !Array.isArray(choices) || choices.length === 0) {
    throw new Error("Invalid question or choices provided.");
  }

  const cacheKey = JSON.stringify([
    question.trim().toLowerCase(),
    choices.map(c => c.trim().toLowerCase()),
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

  console.log(`[Pi Query] Solving: "${question.slice(0, 50)}..." (${choices.length} choices)`);
  const startTime = Date.now();

  const stdout = await runPi(prompt, timeoutMs);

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
  };

  console.log(`[Pi Solved] Choice ${result.choice_index} (${result.reason}) [${elapsed}ms]`);

  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    cache.delete(oldestKey);
  }
  cache.set(cacheKey, result);
  return result;
}
