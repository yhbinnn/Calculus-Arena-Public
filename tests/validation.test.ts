import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  validateNickname,
  validateRealName,
  MAX_PHOTO_BYTES,
} from "../src/features/profiles/validation";
import { normalizeProfilePhoto } from "../src/features/profiles/image-processing";

test("profile validation trims, handles Korean names and rejects malformed inputs", () => {
  assert.equal(validateNickname(" 학생_01 ").value, "학생_01");
  assert.equal(validateRealName(" 한유빈 ").value, "한유빈");
  for (const input of [
    null,
    {},
    " ",
    "ab",
    "a".repeat(25),
    "abc@def",
    "abc\ndef",
  ])
    assert.ok(validateNickname(input).error);
  for (const input of [null, {}, " ", "a", "a".repeat(81), "Test\u0000Name"])
    assert.ok(validateRealName(input).error);
});

test("real images are decoded, resized and re-encoded to metadata-free WEBP", async () => {
  for (const format of ["jpeg", "png", "webp"] as const) {
    const input = await sharp({
      create: { width: 900, height: 600, channels: 3, background: "#ccf76b" },
    })
      .toFormat(format)
      .toBuffer();
    const output = await normalizeProfilePhoto(input, `image/${format}`);
    const metadata = await sharp(output).metadata();
    assert.equal(metadata.format, "webp");
    assert.equal(metadata.width, 512);
    assert.equal(metadata.height, 512);
    assert.equal(metadata.exif, undefined);
    assert.equal(metadata.icc, undefined);
  }
});

test("spoofed MIME types, invalid bytes, oversized uploads, SVG and pixel bombs are rejected", async () => {
  await assert.rejects(
    normalizeProfilePhoto(
      Buffer.from("<script>alert(1)</script>"),
      "image/png",
    ),
  );
  await assert.rejects(
    normalizeProfilePhoto(
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
      ),
      "image/png",
    ),
  );
  await assert.rejects(
    normalizeProfilePhoto(Buffer.from("GIF89a"), "image/gif"),
  );
  await assert.rejects(
    normalizeProfilePhoto(Buffer.alloc(MAX_PHOTO_BYTES + 1), "image/png"),
  );
  await assert.rejects(normalizeProfilePhoto(Buffer.alloc(0), "image/png"));
  const png = await sharp({
    create: { width: 2, height: 2, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  await assert.rejects(normalizeProfilePhoto(png, "image/jpeg"));
  const huge = await sharp({
    create: { width: 4100, height: 4100, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  await assert.rejects(normalizeProfilePhoto(huge, "image/png"));
});
