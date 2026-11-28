import { validateMath } from "./math";
export const SCHEMA_VERSION = "1.0" as const;
export const IMAGE_SCHEMA_VERSION = "2.0" as const;
export const keys = ["A", "B", "C", "D"] as const;
export type AnswerKey = (typeof keys)[number];
const imageKeys = [...keys, "E"] as const;
export type ImageAnswerKey = (typeof imageKeys)[number];
export type QuestionAsset =
  | { type: "graph"; src: string; alt: string }
  | { type: "table"; headers: string[]; rows: string[][]; caption: string };
export type QuestionRecord = {
  question_id: string;
  unit: number;
  topic: string;
  subtopic: string;
  difficulty_level: number;
  question_type: "multiple_choice";
  representation_type:
    "analytical" | "verbal" | "graphical" | "tabular" | "mixed";
  prompt_latex: string;
  answer_options: Record<AnswerKey, string>;
  correct_answer: AnswerKey;
  detailed_explanation_latex: string;
  tags: string[];
  estimated_time_seconds: number;
  source_type: "original" | "ai_generated" | "licensed" | "public_domain";
  validation_status: "unvalidated" | "validated" | "rejected";
  publication_status: "draft" | "published" | "archived";
  schema_version: typeof SCHEMA_VERSION;
  assets?: QuestionAsset[];
};
export type ImportBank = {
  schema_version: typeof SCHEMA_VERSION;
  questions: QuestionRecord[];
};
export type ImageQuestionRecord = {
  schema_version: typeof IMAGE_SCHEMA_VERSION;
  question_id: string;
  unit: number;
  topic: string;
  difficulty: number;
  image_path: string;
  image_sha256: string;
  image_width: number;
  image_height: number;
  option_count: 4 | 5;
  choice_labels: ImageAnswerKey[];
  correct_answer: ImageAnswerKey;
  validation_status: QuestionRecord["validation_status"];
  publication_status: QuestionRecord["publication_status"];
};
export type BankQuestion = QuestionRecord | ImageQuestionRecord;
export type StoredBankQuestion = (
  | (Omit<QuestionRecord, "schema_version"> & { schema_version: "legacy" | "1.0" })
  | ImageQuestionRecord
) & { revision: number };
export type QuestionImage = { src: string; width: number; height: number };
export const imagePublicDirectory = "/question-assets/arena-bank/";
export function questionImage(q: ImageQuestionRecord): QuestionImage {
  return {
    src: `${imagePublicDirectory}${q.question_id}.png`,
    width: q.image_width,
    height: q.image_height,
  };
}

const imageId = /^CA-[a-f0-9]{16}-Q[0-9]{4}$/;
const sha256 = /^[a-f0-9]{64}$/;
const imageFields = [
  "schema_version", "question_id", "unit", "topic", "difficulty",
  "image_path", "image_sha256", "image_width", "image_height", "option_count",
  "choice_labels", "correct_answer", "validation_status", "publication_status",
];
const provenanceFields = [
  "source_pdf", "source_page", "source_question_number", "source_sha256",
  "answer_evidence_ref",
];
const integerIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

function parseImageRecord(q: unknown): ImageQuestionRecord {
  if (!isObject(q) || Object.keys(q).some((key) => !imageFields.includes(key) && !provenanceFields.includes(key)))
    throw new Error("Invalid image-question fields.");
  if (
    (q.schema_version !== undefined && q.schema_version !== IMAGE_SCHEMA_VERSION) ||
    typeof q.question_id !== "string" || !imageId.test(q.question_id) ||
    q.image_path !== `images/${q.question_id}.png` ||
    typeof q.image_sha256 !== "string" || !sha256.test(q.image_sha256) ||
    !integerIn(q.image_width, 1, 8192) || !integerIn(q.image_height, 1, 8192)
  )
    throw new Error("Invalid image ID, path, SHA-256 or dimensions.");
  if (!integerIn(q.unit, 1, 10) || !integerIn(q.difficulty, 1, 5) || !text(q.topic, 200))
    throw new Error("Image questions require Unit 1–10, difficulty 1–5 and a topic.");
  const count = q.option_count;
  if (count !== 4 && count !== 5) throw new Error("Expected four or five printed choices.");
  const labels = imageKeys.slice(0, count);
  const answer = labels.find((label) => label === q.correct_answer);
  const suppliedLabels = q.choice_labels;
  if (!Array.isArray(suppliedLabels) || suppliedLabels.length !== count ||
      !labels.every((label, i) => suppliedLabels[i] === label) || !answer)
    throw new Error("Expected printed labels A–D or A–E in order and an answer among them.");
  const validation = q.validation_status;
  const publication = q.publication_status ?? "draft";
  if ((validation !== "unvalidated" && validation !== "validated" && validation !== "rejected") ||
      (publication !== "draft" && publication !== "published" && publication !== "archived") ||
      (publication === "published" && validation !== "validated"))
    throw new Error("Invalid validation/publication status.");
  // Copy only the fields the app needs. Provenance and review evidence stay in the source package.
  return {
    schema_version: IMAGE_SCHEMA_VERSION, question_id: q.question_id,
    unit: q.unit, topic: q.topic, difficulty: q.difficulty,
    image_path: q.image_path, image_sha256: q.image_sha256,
    image_width: q.image_width, image_height: q.image_height,
    option_count: count, choice_labels: labels, correct_answer: answer,
    validation_status: validation, publication_status: publication,
  };
}

function parseImageImport(records: unknown[]) {
  if (records.length < 1 || records.length > 1000)
    throw new Error("Expected 1–1,000 image questions.");
  const ids = new Set<string>(), hashes = new Set<string>(), errors: string[] = [];
  const questions: ImageQuestionRecord[] = [];
  for (const [index, record] of records.entries()) {
    try {
      const q = parseImageRecord(record);
      if (ids.has(q.question_id) || hashes.has(q.image_sha256))
        throw new Error("Duplicate question ID or image content.");
      ids.add(q.question_id);
      hashes.add(q.image_sha256);
      questions.push(q);
    } catch (error) {
      errors.push(`Record ${index + 1}: ${error instanceof Error ? error.message : "Invalid image question"}`);
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
  return { schema_version: IMAGE_SCHEMA_VERSION, questions };
}

export const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max = 12000): v is string =>
  typeof v === "string" && v.trim().length > 0 && v.length <= max;
const canonical = (v: string) =>
  v
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/\\[()[\]]|\$/g, "");
export const contentKey = (q: { image_sha256: string } | {
  prompt_latex: string;
  assets?: QuestionAsset[];
}) =>
  "image_sha256" in q ? `image:${q.image_sha256}` : canonical(
    `${q.prompt_latex}|${JSON.stringify((q.assets ?? []).map((asset) => (asset.type === "graph" ? ["graph", asset.src] : ["table", asset.headers, asset.rows])))}`,
  );
export function parseBankImport(value: unknown) {
  if (Array.isArray(value)) return parseImageImport(value);
  if (isObject(value) && value.schema_version === IMAGE_SCHEMA_VERSION &&
      Object.keys(value).sort().join() === "questions,schema_version" && Array.isArray(value.questions))
    return parseImageImport(value.questions);
  return parseImport(value);
}
export function parseImport(value: unknown): ImportBank {
  if (
    !isObject(value) ||
    Object.keys(value).sort().join() !== "questions,schema_version" ||
    value.schema_version !== SCHEMA_VERSION ||
    !Array.isArray(value.questions) ||
    value.questions.length < 1 ||
    value.questions.length > 500
  )
    throw new Error("Expected schema_version 1.0 and 1–500 questions.");
  const errors: string[] = [],
    ids = new Set<string>(),
    contents = new Set<string>();
  const questions: QuestionRecord[] = [];
  value.questions.forEach((v, index) => {
    try {
      if (!isObject(v)) throw new Error("Expected question object.");
      const q = v as unknown as QuestionRecord;
      const allowed = [
        "question_id",
        "unit",
        "topic",
        "subtopic",
        "difficulty_level",
        "question_type",
        "representation_type",
        "prompt_latex",
        "answer_options",
        "correct_answer",
        "detailed_explanation_latex",
        "tags",
        "estimated_time_seconds",
        "source_type",
        "validation_status",
        "publication_status",
        "schema_version",
        "assets",
      ];
      if (Object.keys(v).some((k) => !allowed.includes(k)))
        throw new Error("Unknown field; use the import template.");
      if (
        !text(q.question_id, 80) ||
        !/^[A-Z0-9][A-Z0-9-]*$/.test(q.question_id) ||
        ids.has(q.question_id)
      )
        throw new Error("Invalid or duplicate question_id.");
      ids.add(q.question_id);
      if (
        !Number.isInteger(q.unit) ||
        q.unit < 1 ||
        q.unit > 4 ||
        !Number.isInteger(q.difficulty_level) ||
        q.difficulty_level < 1 ||
        q.difficulty_level > 5 ||
        !Number.isInteger(q.estimated_time_seconds) ||
        q.estimated_time_seconds < 1 ||
        q.estimated_time_seconds > 300
      )
        throw new Error(
          "Unit 1–4, difficulty 1–5 and time 1–300 must be integers.",
        );
      if (
        !text(q.topic, 200) ||
        !text(q.subtopic, 200) ||
        !text(q.prompt_latex) ||
        !text(q.detailed_explanation_latex)
      )
        throw new Error(
          "Topic, subtopic, prompt and explanation are required.",
        );
      if (
        q.question_type !== "multiple_choice" ||
        !["analytical", "verbal", "graphical", "tabular", "mixed"].includes(
          q.representation_type,
        ) ||
        !["original", "ai_generated", "licensed", "public_domain"].includes(
          q.source_type,
        ) ||
        q.schema_version !== SCHEMA_VERSION
      )
        throw new Error(
          "Unsupported question type, representation, source or schema version.",
        );
      if (
        !["unvalidated", "validated", "rejected"].includes(
          q.validation_status,
        ) ||
        !["draft", "published", "archived"].includes(q.publication_status) ||
        (q.publication_status === "published" &&
          q.validation_status !== "validated")
      )
        throw new Error("Invalid validation/publication status.");
      if (
        !isObject(q.answer_options) ||
        Object.keys(q.answer_options).sort().join() !== "A,B,C,D" ||
        !keys.every((k) => text(q.answer_options[k], 4000)) ||
        !keys.includes(q.correct_answer)
      )
        throw new Error(
          "Exactly four nonempty options A–D and a correct_answer key are required.",
        );
      if (new Set(keys.map((k) => canonical(q.answer_options[k]))).size !== 4)
        throw new Error("Duplicate answer options.");
      if (
        !Array.isArray(q.tags) ||
        q.tags.length > 30 ||
        !q.tags.every((t) => text(t, 80)) ||
        new Set(q.tags).size !== q.tags.length
      )
        throw new Error("Use up to 30 distinct text tags.");
      for (const s of [
        q.prompt_latex,
        ...Object.values(q.answer_options),
        q.detailed_explanation_latex,
      ])
        validateMath(s);
      if (q.assets !== undefined) {
        if (!Array.isArray(q.assets) || q.assets.length > 5)
          throw new Error("Use at most five assets.");
        for (const asset of q.assets) {
          if (!isObject(asset)) throw new Error("Invalid asset.");
          if (asset.type === "graph") {
            if (
              Object.keys(asset).sort().join() !== "alt,src,type" ||
              !text(asset.alt, 500) ||
              !text(asset.src, 500) ||
              !/^\/question-assets\/[A-Za-z0-9/_-]+\.(png|jpg|jpeg|webp)$/.test(
                asset.src,
              )
            )
              throw new Error(
                "Graph requires alt and a local /question-assets/ PNG, JPG or WebP path.",
              );
          } else if (asset.type === "table") {
            if (
              Object.keys(asset).sort().join() !==
                "caption,headers,rows,type" ||
              !text(asset.caption, 500) ||
              !Array.isArray(asset.headers) ||
              asset.headers.length < 1 ||
              asset.headers.length > 12 ||
              !asset.headers.every((s) => text(s, 1000)) ||
              !Array.isArray(asset.rows) ||
              asset.rows.length < 1 ||
              asset.rows.length > 50 ||
              !asset.rows.every(
                (r) =>
                  Array.isArray(r) &&
                  r.length === asset.headers.length &&
                  r.every((s) => text(s, 1000)),
              )
            )
              throw new Error("Invalid rectangular table.");
            for (const s of [
              ...asset.headers,
              ...asset.rows.flat(),
              asset.caption,
            ])
              validateMath(s);
          } else throw new Error("Unknown asset type.");
        }
      }
      if (
        q.representation_type === "graphical" &&
        !q.assets?.some((a) => a.type === "graph")
      )
        throw new Error("Graphical question needs a graph asset.");
      if (
        q.representation_type === "tabular" &&
        !q.assets?.some((a) => a.type === "table")
      )
        throw new Error("Tabular question needs a table asset.");
      const hash = contentKey(q);
      if (contents.has(hash)) throw new Error("Duplicate question content.");
      contents.add(hash);
      questions.push(q);
    } catch (e) {
      errors.push(
        `Record ${index + 1}: ${e instanceof Error ? e.message : "Invalid question"}`,
      );
    }
  });
  if (errors.length) throw new Error(errors.join("\n"));
  return { schema_version: SCHEMA_VERSION, questions };
}
