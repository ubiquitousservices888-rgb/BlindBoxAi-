import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { approve, createRenderRecord, DISCLOSURE, generateVideoScript, markRendered, reject, renderCreatomate, selectDailyProduct, validateVerifiedProduct } from "../lib/video-pipeline.mjs";
import { hardenGenerativeVideoScript } from "../lib/epn-genai-safety.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataFile = process.env.VIDEO_PRODUCTS_FILE ?? path.join(root, "data/verified-video-products.json");
const stateFile = process.env.VIDEO_STATE_FILE ?? path.join(root, "output/video-pipeline/state.json");
const command = process.argv[2] ?? "validate";
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (value) => { fs.mkdirSync(path.dirname(stateFile), { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(value, null, 2) + "\n"); };
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? null : process.argv[i + 1]; };

if (command === "validate") {
  const products = read(dataFile).products ?? [];
  for (const product of products) validateVerifiedProduct(product);
  console.log(`Validated ${products.length} verified video product(s).`);
} else if (command === "stage-field-notes") {
  const { stageFieldNotes } = await import("../lib/field-notes-staging.mjs");
  const input = arg("input");
  if (!input || input.startsWith("--")) throw Error("Usage: stage-field-notes --input <review.mp4>");
  const result = await stageFieldNotes(fs.readFileSync(input), process.env.EVIDENCE_UPLOAD_CODE);
  if (process.stdout.isTTY && !process.env.CI) console.log("Review run", result.run);
  console.log("FIELD_NOTES_REVIEW_QUEUE: STAGED_UNAPPROVED");
} else if (command === "field-notes") {
  if (process.argv.includes("--shipping")) {
    const { renderShipping } = await import("../lib/field-notes-shipping.mjs");
    await renderShipping(arg("output"));
  } else {
    const { renderNotes } = await import("../lib/field-notes.mjs");
    await renderNotes(arg("model"), arg("output"));
  }
} else if (command === "daily") {
  if (process.env.ALLOW_MANUAL_VIDEO_RENDER !== "true") {
    throw new Error("Video rendering is paused. Set ALLOW_MANUAL_VIDEO_RENDER=true only for an owner-reviewed manual run.");
  }
  const now = new Date();
  const products = read(dataFile).products ?? [];
  const product = selectDailyProduct(products, now);
  const channels = (process.env.VIDEO_CHANNELS ?? "twitter,tiktok").split(",").map((value) => value.trim()).filter(Boolean);
  if (!channels.length) throw new Error("VIDEO_CHANNELS must contain at least one Buffer service");
  const script = hardenGenerativeVideoScript(generateVideoScript(product, now), DISCLOSURE);
  const record = createRenderRecord(product, script, channels, now);
  const rendered = await renderCreatomate({ apiKey: process.env.CREATOMATE_API_KEY, templateId: process.env.CREATOMATE_TEMPLATE_ID, record });
  write(markRendered(record, rendered));
  console.log(`READY_FOR_REVIEW: ${record.id}`);
} else if (command === "approve") {
  const record = approve(read(stateFile)); write(record); console.log(`APPROVED: ${record.id}`);
} else if (command === "reject") {
  const record = reject(read(stateFile), arg("reason")); write(record); console.log(`REJECTED: ${record.id}`);
} else if (command === "publish") {
  throw new Error("Legacy video publishing retired");
} else throw new Error(`Unknown command: ${command}`);
