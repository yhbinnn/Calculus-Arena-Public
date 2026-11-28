import sharp from "sharp";
import { ACCEPTED_PHOTO_TYPES, MAX_PHOTO_BYTES } from "./validation";

// Kept independent of Next.js so byte validation can be tested with real image fixtures.
export async function normalizeProfilePhoto(
  bytes: Buffer,
  declaredType: string,
): Promise<Buffer> {
  if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES)
    throw new Error("Choose an image smaller than 2 MB.");
  if (!ACCEPTED_PHOTO_TYPES.some((type) => type === declaredType))
    throw new Error("Choose a JPEG, PNG, or WebP image.");
  try {
    const image = sharp(bytes, {
      limitInputPixels: 16_000_000,
      failOn: "warning",
      animated: false,
    });
    const metadata = await image.metadata();
    const mime = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
    if (
      !metadata.format ||
      !(metadata.format in mime) ||
      mime[metadata.format as keyof typeof mime] !== declaredType ||
      (metadata.pages ?? 1) > 1
    )
      throw new Error("Invalid format");
    // Decode, orient, resize, remove metadata and emit fresh bytes; no active/original content survives.
    const output = await image
      .rotate()
      .resize(512, 512, { fit: "cover", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    if (output.length > MAX_PHOTO_BYTES) throw new Error("Invalid size");
    return output;
  } catch {
    throw new Error(
      "This image could not be read. Choose a valid, still JPEG, PNG, or WebP image (up to 16 megapixels).",
    );
  }
}
