// Run after npm run build. Checks the actual emitted browser artifacts and server image traces.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
async function artifacts(root) {
  const files = [];
  for (const d of await readdir(root, { withFileTypes: true })) {
    const path = join(root, d.name);
    if (d.isDirectory()) files.push(...(await artifacts(path)));
    else files.push(path);
  }
  return files;
}
test("emitted browser JS and source maps contain no server answer-key module or grader", async () => {
  const files = await artifacts(".next/static");
  assert.ok(files.length > 0);
  for (const file of files) {
    const text = await readFile(file, "utf8");
    for (const marker of [
      "battleAnswerKey",
      "EXAMPLE-U1-001",
      "A polynomial is continuous, so direct substitution gives",
      "Teacher-supplied answers",
      "assertAnswerKeyConfigured",
      "gradeAnswer(",
      "PREVIEW_VECTOR_01",
      "SEASON_REVIEW_FIXTURE",
      "TIME_ATTACK_REVIEW_FIXTURE",
      "The one-sided limits differ.",
      "SYNTH-U3-008",
      "calculus_arena_unit1_3_question_bank",
      "Demo complete. All activity was simulated locally.",
    ])
      assert.ok(!text.includes(marker), `Server grader content in ${file}`);
    // Minification may erase variable names; also reject the answer mapping itself.
    const decoded = text.replaceAll('\\"', '"');
    for (const [index, answer] of ["B", "C", "C", "D", "C"].entries())
      assert.doesNotMatch(
        decoded,
        new RegExp(`["']battle-q${index + 1}["']\\s*:\\s*["']${answer}["']`),
        `Answer mapping in ${file}`,
      );
    // The Supabase browser library legitimately contains a bare sb_secret_ prefix for key detection.
    assert.ok(
      !/sb_secret_[A-Za-z0-9_-]{16,}/.test(text),
      `Secret credential in ${file}`,
    );
    if (process.env.SUPABASE_SECRET_KEY)
      assert.ok(
        !text.includes(process.env.SUPABASE_SECRET_KEY),
        `Configured secret credential in ${file}`,
      );
  }
});
test("all five synthetic Classic question images are traced into Vercel Battle server functions", async () => {
  for (const route of ["matchmaking", "answer", "cancel", "rematch"]) {
    const trace = JSON.parse(
      await readFile(
        `.next/server/app/api/battle/${route}/route.js.nft.json`,
        "utf8",
      ),
    );
    const names = new Set(
      trace.files
        .filter((path) => path.includes("public/battle/questions/"))
        .map((path) => path.split("/").at(-1)),
    );
    assert.deepEqual([...names].sort(), [
      "q1.png",
      "q2.png",
      "q3.png",
      "q4.png",
      "q5.png",
    ]);
  }
});
test("temporary visual-review files and routes are absent from the final repository", async () => {
  const publicFiles = await artifacts("public");
  assert.ok(publicFiles.every((f) => !f.includes("__battle-review")));
  const routes = JSON.parse(
    await readFile(".next/server/app-paths-manifest.json", "utf8"),
  );
  assert.ok(
    Object.keys(routes).every(
      (f) => !f.includes("design-review") && !f.includes("__battle-review"),
    ),
  );
});
