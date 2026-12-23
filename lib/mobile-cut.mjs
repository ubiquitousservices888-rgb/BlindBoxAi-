import { REVIEW_OBJECT_PREFIX } from "./hair-salon-asset.mjs";

// Pure timing and identity rules shared by the mobile editor and its tests.
export function containsLink(value) {
  return /[<>]|https?:|www\.|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?![a-z0-9-])/i.test(value.normalize("NFKC"));
}

export function disclosureLines(copy) {
  const words=copy.trim().split(/\s+/);
  const lines=[];
  for (const word of words) {
    if (word.length>39) throw Error("Disclosure exceeds safe width");
    const line=lines.at(-1);
    if (line && line.length+word.length+1<=39) lines[lines.length-1]+=" "+word;
    else lines.push(word);
  }
  if (lines.length!==2 || !lines[0]) throw Error("Check disclosure layout");
  return lines;
}

export function subtitles(source, duration) {
  if (!Number.isFinite(duration) || duration < 1 || duration > 180)
    throw Error("Use a clip between 1 and 180 seconds.");
  const time = (raw) => {
    const m = /^(\d\d):([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(raw);
    if (!m) throw Error("Use SRT timestamps, including milliseconds.");
    return +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000;
  };
  let last = 0;
  return source
    .trim()
    .replace(/\r/g, "")
    .split(/\n\s*\n/)
    .map((block) => {
      const lines = block.split("\n");
      if (/^\d+$/.test(lines[0])) lines.shift();
      const range = (lines.shift() ?? "").split(/\s+-->\s+/);
      if (range.length !== 2) throw Error("Paste timed SRT captions or choose a silent edit.");
      const [start, end] = range.map(time);
      const text = lines.join(" ").trim();
      if (
        start < last ||
        end > duration + 0.05 ||
        end - start < 0.5 ||
        !text ||
        text.length > 72 ||
        text.length > 23 * (end - start) ||
        containsLink(text)
      )
        throw Error("Check caption timing, length and order. Use plain text without links.");
      last = end;
      return { start, end, text };
    });
}

export function intervals(cues, duration) {
  const cuts = [];
  for (const { start, end } of cues) {
    const prev = cuts.at(-1);
    if (prev && start - prev.end < 1.4) prev.end = Math.min(duration, end + 0.35);
    else cuts.push({ start: Math.max(0, start - 0.35), end: Math.min(duration, end + 0.35) });
  }
  return cuts;
}

export async function digest(data) {
  const bytes = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, "0")).join("");
}

export async function cutIdentity(file, prefix) {
  const hash = await digest(await file.arrayBuffer());
  const path = "media/review/sha256-" + hash + ".mp4";
  const url = prefix + path;
  const run = "rv-" + (await digest(new TextEncoder().encode(url))).slice(0, 16);
  return { hash, path, url, run };
}

export function checkReceipt(receipt, identity, title) {
  if (
    receipt?.approved !== false ||
    receipt.state !== "READY_FOR_REVIEW" ||
    receipt.researchRunId !== identity.run ||
    receipt.campaignId !== "bb-" + identity.run ||
    receipt.videoUrl !== identity.url ||
    receipt.title !== title
  )
    throw Error("Review identity changed. Check the dashboard before continuing.");
}

function stamp(seconds) {
  return new Date(Math.round(1000 * seconds)).toISOString().slice(11, 23).replace(".", ",");
}

// Draft only. Do not invent words or substitute timestamps for missing alignments.
export function captionDraft(words, duration) {
  const cues = [];
  let lastStart=-1, lastEnd=-1;
  for (const { text, timestamp } of words) {
    const [start, end] = timestamp || [];
    if (
      !text?.trim() ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < lastStart || end < lastEnd ||
      start < 0 ||
      start >= duration ||
      end <= start ||
      end > duration + 1
    )
      throw Error("Alignment unavailable. Supply verified SRT.");
    lastStart=start; lastEnd=end;
    const prev = cues.at(-1);
    if (prev && start - prev.end < 0.65 && end - prev.start < 4 && prev.text.length + text.length < 52) {
      prev.text += " " + text.trim();
      prev.end = end;
    } else cues.push({ start, end, text: text.trim() });
  }
  if (!cues.length) throw Error("No words detected. Supply SRT or use a silent cut.");
  const draft = cues
    .map(({ start, end, text }, i) => {
      // Allow reading time only within the actual clip and before the next cue.
      // Two milliseconds of margin avoid rounding a valid reading rate down.
      const stop = Math.min(
        cues[i + 1]?.start ?? duration,
        duration,
        Math.max(start + 0.85, end + 0.18, start + text.length / 23 + 0.002),
      );
      return [i + 1, stamp(start) + " --> " + stamp(stop), text].join("\n");
    })
    .join("\n\n");
  // Validate the serialized timestamps too. Dense/overlapping alignment or
  // unsafe text requires a corrected SRT, never an unreadable automatic draft.
  try {
    subtitles(draft, duration);
  } catch {
    throw Error("Cannot make readable aligned captions. Supply verified SRT or use a silent cut.");
  }
  return draft;
}

// Supabase's legacy missing-object HEAD can return 400 without a body.
// Confirm that case only on our canonical content-addressed public storage,
// using a bounded, credentialless GET of the exact same URL.
async function legacyMissingObject(url, fetchImpl) {
  if (typeof url !== "string" || !url.startsWith(REVIEW_OBJECT_PREFIX) || new URL(url).href !== url ||
      !/^media\/review\/sha256-[a-f0-9]{64}\.mp4$/.test(url.slice(REVIEW_OBJECT_PREFIX.length)))
    return false;
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { Range: "bytes=0-0" },
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(15000),
  });
  const reader = response.body?.getReader();
  try {
    if (response.redirected || ![400, 404].includes(response.status) ||
        !/^application\/json(?:\s*;|$)/i.test(response.headers.get("content-type") || "") ||
        !reader || Number(response.headers.get("content-length")) > 2048)
      return false;
    const bytes = new Uint8Array(2048);
    let offset = 0;
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      if (offset + value.length > bytes.length) return false;
      bytes.set(value, offset);
      offset += value.length;
    }
    const error = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes.subarray(0, offset)));
    return error?.statusCode === "404" && error.error === "not_found" &&
      error.message === "Object not found" && error.code === "NoSuchKey";
  } catch {
    return false;
  } finally {
    await reader?.cancel().catch(() => {});
  }
}

// Only definitive absence permits a PUT. A 200 is an existing-object hint,
// not byte verification: the staging caller must still verifyHostedEdit.
export async function ensureEditedUpload({ url, put, fetchImpl = fetch }) {
  const probe = async () => {
    const response = await fetchImpl(url, {
      method: "HEAD",
      redirect: "error",
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.redirected) {
      if ([200, 404].includes(response.status)) return response.status;
      if (response.status === 400 && await legacyMissingObject(url, fetchImpl).catch(() => false))
        return 404;
    }
    throw Error("Storage state unavailable. Retry without replacing the edited MP4.");
  };
  if (await probe() === 200) return;
  try {
    await put();
  } catch (failure) {
    // A lost PUT response may have stored the content. Do not repeat it;
    // reconcile existence now or allow the next attempt to probe again.
    if (await probe().catch(() => null) !== 200) throw failure;
  }
}

export async function verifyHostedEdit(response, expected, size) {
  if (
    response.status !== 200 ||
    response.redirected ||
    !response.body ||
    !/^video\/mp4\b/i.test(response.headers.get("content-type") || "") ||
    Number(response.headers.get("content-length")) !== size
  )
    throw Error("Cannot confirm the uploaded MP4. Retry verification before staging.");
  const bytes = new Uint8Array(size);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > size) throw Error("Oversized upload.");
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally {
    await reader.cancel();
  }
  if (offset !== size || (await digest(bytes)) !== expected)
    throw Error("Stored video differs from the edited copy. Review blocked.");
}
