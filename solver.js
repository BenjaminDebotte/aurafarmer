import { spawn } from "node:child_process";

// In-memory cache to avoid re-querying identical questions
const cache = new Map();

function generateCacheKey(question, choices) {
  const normQ = (question || "").trim().toLowerCase();
  const normC = (choices || []).map(c => (c || "").trim().toLowerCase()).join("||");
  return `${normQ}:::${normC}`;
}

export function solveQuestion(question, choices) {
  return new Promise((resolve, reject) => {
    if (!question || !Array.isArray(choices) || choices.length === 0) {
      return reject(new Error("Invalid question or choices provided."));
    }

    const cacheKey = generateCacheKey(question, choices);
    if (cache.has(cacheKey)) {
      const cached = cache.get(cacheKey);
      console.log(`[Cache Hit] Reusing cached answer for: "${question.slice(0, 45)}..." -> Choice ${cached.choice_index}`);
      return resolve({ ...cached, cached: true });
    }

    const formattedChoices = choices
      .map((c, idx) => `${idx}: ${c}`)
      .join("\n");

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

    const proc = spawn("pi", [
      "--no-session",
      "--no-tools",
      "--no-extensions",
      "-p",
      "--",
      prompt,
    ], {
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", chunk => { stdout += chunk; });
    proc.stderr.on("data", chunk => { stderr += chunk; });

    proc.on("error", err => reject(err));

    proc.on("close", code => {
      const elapsed = Date.now() - startTime;
      if (code !== 0) {
        return reject(new Error(`pi process exited with code ${code}: ${stderr}`));
      }

      // Extract JSON block
      const jsonMatch = stdout.match(/\{[\s\S]*"choice_index"[\s\S]*\}/);
      if (!jsonMatch) {
        return reject(new Error(`Failed to locate JSON response in model output: ${stdout}`));
      }

      try {
        const parsed = JSON.parse(jsonMatch[0]);
        if (typeof parsed.choice_index !== "number" || parsed.choice_index < 0 || parsed.choice_index >= choices.length) {
          return reject(new Error(`Invalid choice_index: ${parsed.choice_index} for ${choices.length} choices`));
        }

        const result = {
          choice_index: parsed.choice_index,
          choice_text: choices[parsed.choice_index],
          reason: parsed.reason || "Selected best security answer",
          elapsed_ms: elapsed,
        };

        console.log(`[Pi Solved] Choice ${result.choice_index} (${result.reason}) [${elapsed}ms]`);
        cache.set(cacheKey, result);
        resolve(result);
      } catch (err) {
        reject(new Error(`JSON parse error on: ${jsonMatch[0]} (${err.message})`));
      }
    });
  });
}
