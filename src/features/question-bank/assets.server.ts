import "server-only";
import { createHash } from "node:crypto";
import { access, lstat, readFile, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { imagePublicDirectory, questionImage, type BankQuestion, type ImageQuestionRecord } from "./schema";

export async function assertQuestionImage(q: ImageQuestionRecord, directory: string) {
  const path = join(directory, q.question_id + ".png");
  try {
    const file = await lstat(path);
    if (!file.isFile() || dirname(await realpath(path)) !== directory || file.size > 20_000_000)
      throw new Error("Expected a regular PNG in the image directory.");
    const bytes = await readFile(path);
    if (createHash("sha256").update(bytes).digest("hex") !== q.image_sha256)
      throw new Error("SHA-256 mismatch.");
    const { format, width, height } = await sharp(bytes).metadata();
    if (format !== "png" || width !== q.image_width || height !== q.image_height)
      throw new Error("PNG format or dimensions do not match.");
  } catch (error) {
    const reason = error instanceof Error && "code" in error ? "Image unavailable." :
      error instanceof Error ? error.message : "Invalid image.";
    throw new Error(`${q.question_id}: ${reason}`);
  }
}

export async function assertAssetsReady(questions: BankQuestion[]) {
  const publicRoot = join(process.cwd(), "public");
  const imageDirectory = join(publicRoot, imagePublicDirectory);
  let resolvedDirectory: string | undefined;
  for (const q of questions) {
    if (q.schema_version === "2.0") {
      resolvedDirectory ??= await realpath(imageDirectory).catch(() => undefined);
      if (resolvedDirectory !== imageDirectory.replace(/\/$/, ""))
        throw new Error(`${q.question_id}: add ${questionImage(q).src} under public before importing.`);
      await assertQuestionImage(q, resolvedDirectory);
      continue;
    }
    for (const asset of q.assets ?? []) {
      if (asset.type !== "graph") continue;
      try {
        await access(join(publicRoot, asset.src));
      } catch {
        throw new Error(
          `${q.question_id}: missing graph ${asset.src}. Add the file under public/question-assets before importing.`,
        );
      }
    }
  }
}
