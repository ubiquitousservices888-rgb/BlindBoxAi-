"use client";

import CutPreview from "./CutPreview";
import { containsLink, cutIdentity, checkReceipt, digest, verifyHostedEdit } from "../../lib/mobile-cut.mjs";
import { REVIEW_OBJECT_PREFIX } from "../../lib/hair-salon-asset.mjs";
import { useState } from "react";
import { resolvePublicVideoTitle } from "../../lib/public-video-title.mjs";
import { assertYoutubeShortsMetadata } from "../../lib/review-shorts-eligibility.mjs";

const STORAGE_BROKER = "/api/media/free-upload-ticket";
const MOBILE_UPLOAD_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_VIDEO_SIZE = 100 * 1024 * 1024;

function safeName(name) {
  const base = String(name || "review-video.mp4")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return base.toLowerCase().endsWith(".mp4") ? base : `${base}.mp4`;
}

function safeTitleFromFile(name) {
  return String(name || "Collector research video")
    .replace(/\.mp4$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100) || "Collector research video";
}

function normalizeUploadError(error) {
  const message = error instanceof Error ? error.message : "Upload failed.";
  if (/token has expired|ticket/i.test(message)) return "Upload authorization expired. Tap Upload & stage for research again.";
  if (/abort|timeout/i.test(message)) return "Upload timed out. Keep this page open and retry once.";
  return message;
}

function readVideoMetadata(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement("video");
    const cleanup = () => {
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(objectUrl);
    };
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      const metadata = {
        durationSeconds: Number(video.duration),
        width: Number(video.videoWidth),
        height: Number(video.videoHeight),
      };
      cleanup();
      if (![metadata.durationSeconds, metadata.width, metadata.height].every((value) => Number.isFinite(value) && value > 0)) {
        reject(new Error("Could not read valid duration and dimensions from this MP4."));
        return;
      }
      resolve(metadata);
    };
    video.onerror = () => {
      cleanup();
      reject(new Error("Could not read this MP4's video metadata."));
    };
    video.src = objectUrl;
  });
}

async function requestUploadTicket({ accessCode, path, sizeBytes }) {
  const response = await fetch(STORAGE_BROKER, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessCode}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ path, sizeBytes }),
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body?.signedUrl || !body?.publicUrl) {
    throw new Error(body?.error || "Unable to authorize free video storage.");
  }
  return body;
}

function uploadToSignedUrl({ signedUrl, file, onProgress }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl, true);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.timeout = MOBILE_UPLOAD_TIMEOUT_MS;
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      onProgress?.(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Storage upload failed (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error("Storage upload failed."));
    xhr.ontimeout = () => reject(new Error("Storage upload timed out."));
    xhr.onabort = () => reject(new Error("Storage upload aborted."));

    const form = new FormData();
    form.append("cacheControl", "3600");
    form.append("", file);
    xhr.send(form);
  });
}

async function stageForResearch({ accessCode, blob, title, file, metadata, identity }) {
  if (identity) {
    const stored=await fetch(identity.url,{cache:"no-store",redirect:"error",credentials:"omit",
      referrerPolicy:"no-referrer",signal:AbortSignal.timeout(120000)});
    await verifyHostedEdit(stored,identity.hash,file.size);
  }
  const response = await fetch("/api/owner/stage-review", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessCode}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      videoUrl: blob.url,
      title,
      sizeBytes: file.size,
      durationSeconds: metadata.durationSeconds,
      width: metadata.width,
      height: metadata.height,
    }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || "Upload finished, but research staging failed.");
  return body;
}

export default function MediaUploadForm({disclosure}) {
  const [editing,setEditing]=useState(true);
  const [silent,setSilent]=useState(false);
  const [transcript,setTranscript]=useState("");
  const [cut,setCut]=useState(null);
  const [plan,setPlan]=useState(null);
  const [checked,setChecked]=useState(false);
  function invalidate() {
    setCut(null); setPlan(null); setChecked(false);
    setError(""); setStageResult(null); setStagingPayload(null); setResult(null);
    setStatus("idle"); setProgress(0);
  }
  async function draft() {
    invalidate();
    setBusy(true); setStatus("transcribing");
    try {
      if (!file || !file.size || file.size>MAX_VIDEO_SIZE) throw Error("Invalid size");
      const metadata=await readVideoMetadata(file);
      if (metadata.durationSeconds>180) throw Error("Clip too long");
      const {transcribe}=await import("./transcribe");
      setTranscript(await transcribe(file));
    } catch {
      setError("Could not align English speech locally. Check the audio, use a shorter MP4 or paste verified SRT.");
    } finally { setBusy(false); setStatus("idle"); }
  }
  async function prepare() {
    invalidate();
    setBusy(true);
    setStatus("editing");
    try {
      if (!file || !file.size || file.size>MAX_VIDEO_SIZE || !/\.mp4$/i.test(file.name)) throw Error("Select an MP4 under 100 MB.");
      if (!title.trim() || title!==resolvePublicVideoTitle(title,{maxLength:100}) || containsLink(title))
        throw Error("Enter a descriptive product title without links.");
      const { edit }=await import("./edit");
      const rendered=await edit(file,title,transcript,silent,disclosure,setProgress);
      const identity=await cutIdentity(rendered.file,REVIEW_OBJECT_PREFIX);
      const original=await digest(await file.arrayBuffer());
      setCut({...rendered,identity,original});
    } catch (err) { setError(normalizeUploadError(err)); }
    finally { setBusy(false); setStatus("idle"); }
  }
  async function lookup() {
    if (!accessCode) return setError("Enter your upload code first.");
    setBusy(true); setError(""); setStatus("checking");
    try {
      const res=await fetch("/api/media/edit-preview",{method:"POST",cache:"no-store",redirect:"error",
        headers:{Authorization:"Bearer "+accessCode,"Content-Type":"application/json"},
        body:JSON.stringify({hash:cut.identity.hash,title,transcript:silent?"":transcript.replaceAll("-->"," ")})});
      const data=await res.json();
      if (!res.ok || data.run!==cut.identity.run) throw Error(data.error||"Preview mismatch.");
      setPlan(data);
    } catch (err) { setError(normalizeUploadError(err)); }
    finally { setBusy(false); setStatus("idle"); }
  }
  const [accessCode, setAccessCode] = useState("");
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState("");
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("idle");
  const [result, setResult] = useState(null);
  const [stageResult, setStageResult] = useState(null);
  const [stagingPayload, setStagingPayload] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const locked=busy || Boolean(stagingPayload);

  async function retryStage() {
    if (!stagingPayload || !accessCode) return;
    setBusy(true);
    setStatus("staging");
    setError("");
    try {
      const staged = await stageForResearch({ accessCode, ...stagingPayload });
      if (editing) checkReceipt(staged,cut.identity,title);
      setStageResult(staged);
      setStagingPayload(null);
      setStatus("complete");
    } catch (err) {
      setStatus("staging_failed");
      setError(normalizeUploadError(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (busy || stageResult || stagingPayload || (editing && (!cut || !plan || !checked || cut.codec.includes("opus")))) return;
    const upload=editing?cut.file:file;
    setError("");
    setResult(null);
    setStageResult(null);
    setStagingPayload(null);

    if (!file) return setError("Choose an MP4 video first.");
    if (file.type !== "video/mp4" && !file.name.toLowerCase().endsWith(".mp4")) return setError("Only MP4 video files are allowed.");
    if (file.size <= 0 || file.size > MAX_VIDEO_SIZE) return setError("Video must be larger than 0 bytes and no more than 100 MB.");
    const repairedTitle = resolvePublicVideoTitle(title, { maxLength: 100 });
    if (repairedTitle !== title) setTitle(repairedTitle);

    setBusy(true);
    setProgress(0);
    setStatus("reading_metadata");
    let uploadedBlob = null;

    try {
      const metadata = await readVideoMetadata(upload);
      if (editing && Math.abs(metadata.durationSeconds-cut.seconds)>0.65) throw Error("Duration mismatch. Check the edit and retry.");
      assertYoutubeShortsMetadata(metadata);
      setStatus("authorizing");
      const path = editing ? cut.identity.path : `media/review/${Date.now()}-${safeName(file.name)}`;
      const ticket = await requestUploadTicket({ accessCode, path, sizeBytes: upload.size });
      if (editing) {
        const expected=cut.identity.url.replace("/object/public/","/object/upload/sign/");
        const signed=new URL(ticket.signedUrl);
        if (ticket.path!==path || ticket.publicUrl!==cut.identity.url || signed.origin+signed.pathname!==expected ||
            signed.username || signed.password || signed.hash || signed.searchParams.size!==1 || !signed.searchParams.get("token"))
          throw Error("Storage identity mismatch.");
      }

      setStatus("uploading");
      try {
        await uploadToSignedUrl({ signedUrl: ticket.signedUrl, file: upload, onProgress: setProgress });
      } catch (failure) {
        if (!editing) throw failure;
        // A lost response or conflict can mean the object already exists.
        // Proceed only to the same full readback required after a successful PUT.
        const probe=await fetch(cut.identity.url,{method:"HEAD",redirect:"error",cache:"no-store",
          credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(15000)}).catch(()=>null);
        if (probe?.status===404) throw failure;
      }

      if (!/^https:\/\//i.test(ticket.publicUrl)) throw new Error("Storage did not return a public HTTPS media URL.");
      const blob = { url: ticket.publicUrl, pathname: ticket.path };
      uploadedBlob = blob;
      setResult(blob);

      const payload = { blob, title: repairedTitle, file: upload, metadata, identity:cut?.identity };
      setStagingPayload(payload);
      setStatus("staging");
      const staged = await stageForResearch({ accessCode, ...payload });
      if (editing) checkReceipt(staged,cut.identity,title);
      setStageResult(staged);
      setStagingPayload(null);
      setStatus("complete");
    } catch (err) {
      setStatus(uploadedBlob?.url ? "staging_failed" : "failed");
      setError(normalizeUploadError(err));
    } finally {
      setBusy(false);
    }
  }

  const buttonLabel = busy
    ? status === "reading_metadata"
      ? "Reading video details..."
      : status === "authorizing"
        ? "Authorizing free storage..."
        : status === "staging"
          ? "Staging research campaign..."
          : progress >= 100
              ? "Finalizing public video URL..."
              : `Uploading ${progress}%`
    : status === "failed"
      ? "Retry upload"
      : "Upload & stage for research";

  return (
    <form onSubmit={submit} style={{ display: "grid", gridTemplateColumns:"minmax(0,1fr)", gap: 16 }}>
      <label>Video preparation
        <select disabled={locked} value={editing?"edit":"finished"} onChange={e=>{invalidate();setEditing(e.target.value==="edit");}}>
          <option value="edit">Edit raw footage locally</option>
          <option value="finished">Use an already finished MP4</option>
        </select>
      </label>
      <label style={{ display: "grid", gap: 6 }}>
        <strong>Owner upload code</strong>
        <input type="password" autoComplete="off" value={accessCode} onChange={(event) => {setAccessCode(event.target.value);setPlan(null);setChecked(false);}} required disabled={busy} style={{ padding: 12, fontSize: 16 }} />
      </label>

      <label style={{ display: "grid", gap: 6 }}>
        <strong>Research title</strong>
        <input type="text" value={title} onChange={(event) => {invalidate();setTitle(event.target.value);}} maxLength={100} disabled={locked} placeholder="What Would You Pay? — Tanner Houck Rookie Auto Relic" style={{ padding: 12, fontSize: 16 }} />
      </label>

      <label style={{ display: "grid", gap: 6 }}>
        <strong>MP4 to test</strong>
        <input
          type="file"
          accept="video/mp4,.mp4"
          onChange={(event) => {
            const nextFile = event.target.files?.[0] ?? null;
            invalidate(); setTranscript(""); setSilent(false); setFile(nextFile);
            if (nextFile) setTitle(safeTitleFromFile(nextFile.name));
            setStatus("idle");
            setError("");
            setResult(null);
            setStageResult(null);
            setStagingPayload(null);
            setProgress(0);
          }}
          required
          disabled={locked}
          style={{ padding: 12 }}
        />
      </label>

      {editing && <>
        <label><input type="checkbox" checked={silent} disabled={locked} onChange={e=>{invalidate();setSilent(e.target.checked);}}/> Make a silent, title-led cut and remove all original audio</label>
        {!silent && <>
          <button type="button" onClick={draft} disabled={locked||!file||!!transcript}>
            {status==="transcribing"?"Transcribing on device…":"Draft English captions"}
          </button>
          <small>Downloads free Whisper model and runtime files (about 65 MB). Audio stays on this device. Correct any errors before rendering.</small>
        </>}
        {!silent && <label>Speech captions (SRT)
          <textarea style={{width:"100%",fontSize:16}} rows={6} maxLength={24000} disabled={locked} value={transcript}
            placeholder={"1\n00:00:00,000 --> 00:00:03,000\nExact spoken words"}
            onChange={e=>{invalidate();setTranscript(e.target.value);}}/>
        </label>}
        <small>Keep the tab visible. Spoken edits retain the original voice and cut long gaps between cues. Verify timing, subject, disclosure and rights before staging.</small>
        {!cut && <button type="button" onClick={prepare} disabled={locked||!file} style={{padding:14}}>
          {status==="editing"?"Editing "+progress+"%":"Create edited preview"}
        </button>}
        {cut && <CutPreview cut={cut} plan={plan} onLookup={lookup} busy={busy}/>}
        {plan && !stageResult && !stagingPayload && <label><input type="checkbox" disabled={locked} checked={checked} onChange={e=>setChecked(e.target.checked)}/> I checked the edit and captions and want to store the edited MP4 for review only.</label>}
      </>}
      {!stageResult && !stagingPayload && (!editing || (plan && !cut.codec.includes("opus"))) ? <button type="submit" disabled={busy || (editing && !checked)} style={{ padding: 14, fontSize: 16, fontWeight: 700 }}>{buttonLabel}</button> : null}

      {busy ? <p aria-live="polite" style={{ margin: 0 }}>Keep this page open until the current step finishes.</p> : null}
      {error ? <p role="alert" style={{ color: "crimson" }}>{error}</p> : null}

      {result?.url ? (
        <div style={{ padding: 16, border: "1px solid currentColor", borderRadius: 12 }}>
          <strong>{editing && !stageResult ? "Verifying storage and queue" : "Public MP4 ready"}</strong>
          <p style={{ overflowWrap: "anywhere" }}><a href={result.url} target="_blank" rel="noreferrer">{result.url}</a></p>
          {stageResult ? (
            <>
              <p><strong>Ready for owner review.</strong> Review the exact MP4 before requesting a Buffer draft. Missing links or accounts still block release.</p>
              <video src={result.url} controls playsInline preload="metadata" style={{ width: "100%", maxWidth: 420, borderRadius: 10, background: "black" }} />
              <p>Research campaign: <code>{stageResult.campaignId}</code></p>
              <p><a href="/owner-dashboard">Open owner dashboard</a></p>
            </>
          ) : stagingPayload ? (
            <>
              <p>Verification or staging is incomplete. Retry the checks without uploading again. If the mismatch persists, reconcile the URL in the owner dashboard.</p>
              <button type="button" disabled={busy || !accessCode} onClick={retryStage} style={{ padding: 12, fontWeight: 700 }}>Retry research staging only</button>
            </>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
