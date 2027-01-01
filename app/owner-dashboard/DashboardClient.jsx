"use client";

import { useEffect, useRef, useState } from "react";
import { money, numberOrStatus } from "../../lib/revenue-status.mjs";
import ControlPanel from "./ControlPanel";

const REFRESH_INTERVAL_MS = 30_000;

function startRequest() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  return {
    signal: controller.signal,
    finish: () => clearTimeout(timer),
    cancel() {
      clearTimeout(timer);
      controller.abort();
    },
  };
}

function when(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function epnEpcStatus(status) {
  const normalized = String(status || "").toLowerCase();
  if (!normalized || normalized.includes("not connected")) return "Not connected";
  return "Unavailable in this report";
}

function durationLabel(value) {
  const totalSeconds = Math.max(0, Math.round(Number(value) || 0));
  if (!totalSeconds) return "Duration unavailable";
  return `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`;
}

export default function DashboardClient() {
  const codeInput = useRef(null);
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  const [activeCode, setActiveCode] = useState("");
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reviewMessage, setReviewMessage] = useState("");
  const [reviewQueue, setReviewQueue] = useState([]);
  const [reviewQueueError, setReviewQueueError] = useState("");
  const [watchingReviewUrl, setWatchingReviewUrl] = useState("");
  const [reviewPlayback, setReviewPlayback] = useState({ videoUrl: "", status: "not_started", message: "" });
  const [drafts, setDrafts] = useState(() => new Map());
  const ownerSession = useRef(0);
  const [drafting, setDrafting] = useState("");
  const [deletingReviewId, setDeletingReviewId] = useState("");
  const [epnBusy, setEpnBusy] = useState(false);
  const [epnMessage, setEpnMessage] = useState("");
  const seen = useRef(new Set());
  const snapshotRef = useRef(null);
  const etagRef = useRef("");
  const requestInFlight = useRef(null);
  const reviewQueueRequestInFlight = useRef(null);
  const reviewQueueRefreshPending = useRef(false);
  const epnFileInput = useRef(null);

  function cancelRequests() {
    ownerSession.current++;
    reviewQueueRefreshPending.current = false;
    requestInFlight.current?.cancel();
    reviewQueueRequestInFlight.current?.cancel();
    requestInFlight.current = null;
    reviewQueueRequestInFlight.current = null;
  }

  useEffect(() => cancelRequests, []);

  function expireSession() {
    cancelRequests();
    etagRef.current = "";
    snapshotRef.current = null;
    seen.current = new Set();
    setSnapshot(null);
    setBusy(false);
    setDrafts(new Map());
    setDrafting("");
    setDeletingReviewId("");
    setEpnBusy(false);
    setEpnMessage("");
    setReviewMessage("");
    setReviewQueue([]);
    setReviewQueueError("");
    setWatchingReviewUrl("");
    setReviewPlayback({ videoUrl: "", status: "not_started", message: "" });
    setActiveCode("");
    setError("Invalid owner code.");
  }

  async function load(token, announce = false) {
    if (!token || requestInFlight.current) return false;
    const request = startRequest();
    requestInFlight.current = request;
    setBusy(true);
    setError("");
    try {
      const headers = { Authorization: `Bearer ${token}` };
      if (etagRef.current) headers["If-None-Match"] = etagRef.current;
      const response = await fetch("/api/owner/dashboard", { headers, cache: "no-store", signal: request.signal });
      if (requestInFlight.current !== request) return false;
      request.signal.throwIfAborted();
      if (response.status === 304) return true;
      if (!response.ok) {
        if (response.status === 401) expireSession();
        else setError("Dashboard unavailable. Please try again.");
        return false;
      }
      const data = await response.json();
      if (requestInFlight.current !== request) return false;
      request.signal.throwIfAborted();
      if (announce && snapshotRef.current && "Notification" in window && Notification.permission === "granted") {
        const fresh = [];
        for (const item of data.epnClicks || []) {
          const key = `click:${item.pathname}`;
          if (!seen.current.has(key)) fresh.push({ type: "EPN click", text: `${item.figure || item.seriesName || "Affiliate link"} clicked` });
        }
        for (const item of data.notifications || []) {
          const key = `note:${item.pathname}`;
          if (!seen.current.has(key)) fresh.push({ type: "BlindBoxAI", text: item.message || item.event || "Workflow finished" });
        }
        fresh.slice(0, 3).forEach((item) => new Notification(item.type, { body: item.text }));
      }
      const nextSeen = new Set();
      (data.epnClicks || []).forEach((item) => nextSeen.add(`click:${item.pathname}`));
      (data.notifications || []).forEach((item) => nextSeen.add(`note:${item.pathname}`));
      seen.current = nextSeen;
      etagRef.current = response.headers.get("etag") || "";
      snapshotRef.current = data;
      setSnapshot(data);
      return true;
    } catch {
      if (requestInFlight.current !== request) return false;
      setError(request.signal.aborted
        ? "Dashboard timed out. Check your connection and try again."
        : "Unable to load the dashboard. Check your connection and try again.");
      return false;
    } finally {
      request.finish();
      if (requestInFlight.current === request) {
        requestInFlight.current = null;
        setBusy(false);
      }
    }
  }

  async function loadReviewQueue(token) {
    if (!token) return false;
    if (reviewQueueRequestInFlight.current) {
      reviewQueueRefreshPending.current = true;
      return false;
    }
    const request = startRequest();
    reviewQueueRequestInFlight.current = request;
    setReviewQueueError("");
    try {
      const response = await fetch("/api/owner/review-queue?include=approved", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
        signal: request.signal,
      });
      if (reviewQueueRequestInFlight.current !== request) return false;
      request.signal.throwIfAborted();
      if (response.status === 401) {
        expireSession();
        return false;
      }
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (reviewQueueRequestInFlight.current !== request) return false;
      request.signal.throwIfAborted();
      if (!Array.isArray(data?.items) || data.items.some((item) =>
        !item || typeof item !== "object" || Array.isArray(item))) {
        throw new SyntaxError();
      }
      setReviewQueue(data.items);
      setReviewQueueError("");
      return true;
    } catch (cause) {
      if (reviewQueueRequestInFlight.current !== request) return false;
      setReviewQueueError(request.signal.aborted
        ? "Review queue timed out. Try refreshing."
        : cause instanceof SyntaxError ? "Invalid review queue response." : "Review queue unavailable.");
      return false;
    } finally {
      request.finish();
      // A cancelled request must never release a newer session's request.
      if (reviewQueueRequestInFlight.current === request) {
        reviewQueueRequestInFlight.current = null;
        if (reviewQueueRefreshPending.current) {
          reviewQueueRefreshPending.current = false;
          void loadReviewQueue(token);
        }
      }
    }
  }

  async function unlock(event) {
    event.preventDefault();
    if (!ready || busy || requestInFlight.current) return;
    const session = ownerSession.current;
    // Autofill can update the DOM without firing a React change event.
    const token = codeInput.current.value.trim();
    if (!token) {
      setError("Enter your owner access code.");
      return;
    }
    etagRef.current = "";
    snapshotRef.current = null;
    seen.current = new Set();
    const loaded = await load(token, false);
    if (session !== ownerSession.current) return;
    if (loaded) {
      ownerSession.current++;
      setDrafts(new Map());
      setDrafting("");
      setReviewMessage("");
      setActiveCode(token);
      await loadReviewQueue(token);
    }
  }

  useEffect(() => {
    if (!activeCode || !snapshotRef.current) return undefined;
    const session = ownerSession.current;
    const timer = setInterval(() => {
      if (session !== ownerSession.current) return;
      load(activeCode, true);
      loadReviewQueue(activeCode);
    }, REFRESH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [activeCode]);

  async function enableNotifications() {
    if (!("Notification" in window)) return setError("Browser notifications are not supported on this device/browser.");
    const permission = await Notification.requestPermission();
    if (permission !== "granted") setError("Browser notifications were not enabled.");
  }

  function openReviewVideo(videoUrl) {
    const next = watchingReviewUrl === videoUrl ? "" : videoUrl;
    setWatchingReviewUrl(next);
    setReviewPlayback({ videoUrl: next, status: "loading", message: "" });
  }

  function reviewMetadata(videoUrl, event, expectedDuration) {
    const player = event.currentTarget;
    const duration = Number(player.duration);
    const measured = Number(expectedDuration);
    if (!Number.isFinite(duration) || duration <= 0 || !player.videoWidth || !player.videoHeight ||
        (measured > 0 && Math.abs(duration - measured) > Math.max(2, measured * 0.1))) {
      setReviewPlayback({ videoUrl, status: "failed", message: "Video duration or dimensions do not match the staged review. Check the staged media." });
      return;
    }
    setReviewPlayback({ videoUrl, status: "metadata_ready", message: "" });
  }

  async function requestNativeDraft(item, service) {
    if (!activeCode || drafting || busy ||
        reviewPlayback.videoUrl !== item.mediaUrl || reviewPlayback.status !== "watched" ||
        !item.captionPreview.some((entry) => entry.channel === service && entry.ok)) return;
    const key = item.researchRunId + "/" + service;
    const session = ownerSession.current;
    setDrafting(key);
    setError("");
    setReviewMessage("");
    try {
      const response = await fetch("/api/owner/native-buffer-draft", {
        method: "POST",
        headers: { Authorization: `Bearer ${activeCode}`, "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ run: item.researchRunId, service }),
      });
      const data = await response.json();
      if (session !== ownerSession.current) return;
      if (!response.ok || data.state !== "AWAITING_OWNER" || data.published !== false || !/^[A-Za-z0-9_-]{1,200}$/.test(data.id ?? "")) {
        throw new Error(data.id ? `${data.error} Draft ID: ${data.id}` : data.error || "Unable to verify draft.");
      }
      setDrafts((previous) => new Map(previous).set(key, data.id));
      setReviewMessage("Draft verified. Review the draft and release it in Buffer.");
    } catch (cause) {
      if (session === ownerSession.current) setError(cause instanceof Error ? cause.message : "Unable to verify draft.");
    } finally {
      if (session === ownerSession.current) setDrafting("");
    }
  }

  async function deleteReviewVideo(item) {
    if (!activeCode || !item?.researchRunId || deletingReviewId || busy) return;
    const label = item.title || item.researchRunId || "this video";
    const confirmed = window.confirm(`Delete "${label}" from review? This permanently removes the uploaded media file and removes it from the review queue.`);
    if (!confirmed) return;

    setDeletingReviewId(item.researchRunId);
    setError("");
    const session = ownerSession.current;
    try {
      const response = await fetch("/api/owner/review-queue", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${activeCode}`, "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ researchRunId: item.researchRunId }),
      });
      const data = await response.json().catch(() => ({}));
      if (session !== ownerSession.current) return;
      if (!response.ok) throw new Error(data.error || "Unable to delete this review video.");
      if (watchingReviewUrl === item.mediaUrl) {
        setWatchingReviewUrl("");
        setReviewPlayback({ videoUrl: "", status: "not_started", message: "" });
      }
      setReviewQueue((previous) => previous.filter((row) => row?.research_run_id !== item.researchRunId));
      setReviewMessage(`DELETED — "${label}" was removed from the review queue and review-media storage.`);
      await loadReviewQueue(activeCode);
    } catch (cause) {
      if (session !== ownerSession.current) return;
      setError(cause instanceof Error ? cause.message : "Unable to delete this review video.");
    } finally {
      if (session === ownerSession.current) setDeletingReviewId("");
    }
  }

  function chooseEpnReport() {
    if (!epnBusy) epnFileInput.current?.click();
  }

  async function importEpnReport(event) {
    const file = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (!file || epnBusy) return;
    setError("");
    setEpnMessage("");
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setError("Choose the CSV version of your eBay Partner Network report.");
      return;
    }

    setEpnBusy(true);
    const session = ownerSession.current;
    try {
      const form = new FormData();
      form.append("report", file);
      const response = await fetch("/api/owner/epn-report", { method: "POST", headers: { Authorization: `Bearer ${activeCode}` }, body: form, cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (session !== ownerSession.current) return;
      if (!response.ok) throw new Error(data.error || "Unable to import EPN report.");
      setEpnMessage(`EPN connected from report: ${data.orders ?? "orders unavailable"} orders, ${money(data.earnings)} earnings, ${money(data.epc, epnEpcStatus(data.status))} EPC.`);
      etagRef.current = "";
      await load(activeCode, false);
    } catch (cause) {
      if (session !== ownerSession.current) return;
      setError(cause instanceof Error ? cause.message : "Unable to import EPN report.");
    } finally {
      if (session === ownerSession.current) setEpnBusy(false);
    }
  }

  if (!snapshot) {
    return (
      <form onSubmit={unlock} style={{ display: "grid", gap: 14, maxWidth: 420 }}>
        <label style={{ display: "grid", gap: 6 }}><strong>Owner access code</strong><input type="password" ref={codeInput} disabled={!ready || busy} autoComplete="off" required style={{ padding: 12, fontSize: 16 }} /></label>
        <button type="submit" disabled={!ready || busy} style={{ padding: 13, fontWeight: 700 }}>{!ready ? "Preparing sign-in…" : busy ? "Opening…" : "Open dashboard"}</button>
        {!ready && <p role="status">If sign-in stays disabled, check your connection and reload this page with JavaScript enabled.</p>}
        {error ? <p role="alert" style={{ color: "crimson" }}>{error}</p> : null}
      </form>
    );
  }

  const revenue = snapshot.revenue || {};
  const funnel = snapshot.funnel || {};
  const epn = revenue.epn || {};
  const amazon = revenue.amazon || {};
  const toReviewCard = (item) => ({
      pathname: item.research_run_id,
      mediaUrl: item.video_url,
      title: item.title,
      createdAt: item.created_at,
      researchRunId: item.research_run_id,
      vertical: item.vertical,
      durationSeconds: Number(item.duration_seconds || 0),
      sizeBytes: Number(item.size_bytes || 0),
      captionPreview: Array.isArray(item.caption_preview) ? item.caption_preview : [],
      lastError: typeof item.last_error === "string" ? item.last_error : "",
    });
  const reviewNotifications = reviewQueue
    .filter((item) => item?.status === "ready_for_review" && item?.video_url)
    .map(toReviewCard);
  const approvedNotPublished = reviewQueue
    .filter((item) => item?.status === "approved" && item?.video_url)
    .map(toReviewCard);
  return <div style={{ display: "grid", gap: 24 }}>
    <ControlPanel activeCode={activeCode} />
    <section style={{ border: "1px solid currentColor", borderRadius: 12, padding: 16 }}>
      <h2 style={{ marginTop: 0 }}>Owner video control</h2>
      <p style={{ opacity: 0.75, marginBottom: 0 }}>Watch the staged video, then request a draft for each destination. Rights, audience and disclosure must already be recorded in signed review evidence. Review and release each draft in Buffer.</p>
      <p><a href="https://publish.buffer.com/">Open Buffer</a></p>
      {reviewMessage ? <p role="status" style={{ fontWeight: 700 }}>{reviewMessage}</p> : null}
      {reviewQueueError ? <p role="alert" style={{ color: "crimson" }}>{reviewQueueError}</p> : null}

      <div style={{ marginTop: 16, display: "grid", gap: 12 }}>
        <h3 style={{ marginBottom: 0 }}>Videos waiting for your review ({reviewNotifications.length})</h3>
        {reviewNotifications.length ? reviewNotifications.map((item) => {
          const watching = watchingReviewUrl === item.mediaUrl;
          const playbackPassed = reviewPlayback.videoUrl === item.mediaUrl && reviewPlayback.status === "watched";
          return (
            <article key={item.pathname} style={{ border: "1px solid currentColor", borderRadius: 12, padding: 12 }}>
              <strong>{item.title || item.message || "BlindBoxAI review video"}</strong>
              {item.researchRunId ? <div style={{ fontFamily: "monospace", fontSize: 12, marginTop: 4 }}>{item.researchRunId}</div> : null}
              <div style={{ opacity: 0.7, marginTop: 4 }}>{when(item.createdAt)}</div>
              <div style={{ opacity: 0.7, marginTop: 4 }}>{durationLabel(item.durationSeconds)}{item.sizeBytes > 0 ? ` · ${(item.sizeBytes / 1024 / 1024).toFixed(1)} MB` : ""}</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 10 }}>
                <button type="button" onClick={() => openReviewVideo(item.mediaUrl)} style={{ padding: "11px 15px", border: 0, borderRadius: 9, background: "#facc15", color: "#111827", fontWeight: 800 }}>
                  {watching ? "CLOSE VIDEO" : "WATCH VIDEO"}
                </button>
                {[["youtube", "YouTube"], ["tiktok", "TikTok"]].map(([service, label]) => {
                  const key = item.researchRunId + "/" + service;
                  const captionReady = item.captionPreview.some((entry) => entry.channel === service && entry.ok);
                  return <button key={service} type="button" onClick={() => requestNativeDraft(item, service)}
                    disabled={!playbackPassed || !captionReady || Boolean(drafting) || Boolean(deletingReviewId) || busy || drafts.has(key)}>
                    {drafts.has(key) ? `${label} draft verified · ${drafts.get(key)}` : drafting === key ? `Checking ${label} draft…` : `Send ${label} draft to Buffer`}
                  </button>;
                })}
                <button type="button" onClick={() => deleteReviewVideo(item)} disabled={Boolean(drafting) || Boolean(deletingReviewId) || busy} style={{ padding: "11px 15px", border: "1px solid #b91c1c", borderRadius: 9, background: deletingReviewId === item.researchRunId ? "#64748b" : "#b91c1c", color: "white", fontWeight: 800 }}>
                  {deletingReviewId === item.researchRunId ? "DELETING…" : "DELETE"}
                </button>
              </div>
              <CaptionPreview preview={item.captionPreview} />
              {watching ? (
                <>
                  <video
                    key={item.mediaUrl}
                    src={item.mediaUrl}
                    controls
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={(event) => reviewMetadata(item.mediaUrl, event, item.durationSeconds)}
                    onCanPlay={() => setReviewPlayback((previous) => previous.videoUrl === item.mediaUrl && previous.status === "metadata_ready" ? { ...previous, status: "playable" } : previous)}
                    onEnded={() => setReviewPlayback((previous) => previous.videoUrl === item.mediaUrl && previous.status === "playable" ? { ...previous, status: "watched" } : previous)}
                    onError={() => setReviewPlayback({ videoUrl: item.mediaUrl, status: "failed", message: "This video could not play. Draft handoff is blocked." })}
                    style={{ width: "100%", marginTop: 12, borderRadius: 10, background: "black" }}
                  />
                  <p role="status" style={{ fontWeight: 700 }}>{reviewPlayback.videoUrl === item.mediaUrl ? (reviewPlayback.status === "watched" ? "Playback finished." : reviewPlayback.message || "Playback: " + reviewPlayback.status) : "Open the video to verify playback."}</p>
                </>
              ) : null}
            </article>
          );
        }) : <p>No videos are currently staged for review in the dashboard window.</p>}
      </div>

      <div style={{ marginTop: 24, display: "grid", gap: 12 }}>
        <h3 style={{ marginBottom: 0 }}>Historical approvals ({approvedNotPublished.length})</h3>
        <p>Captions below are current previews for these legacy rows. Publication receipts are tracked separately.</p>
        {approvedNotPublished.map((item) => (
          <article key={item.pathname}>
            <strong>{item.title || item.researchRunId}</strong>
            {item.lastError ? <p>Last legacy attempt: {item.lastError}</p> : null}
            <CaptionPreview preview={item.captionPreview} />
          </article>
        ))}
      </div>
    </section>

    <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
      <button onClick={() => Promise.all([load(activeCode, false), loadReviewQueue(activeCode)])} disabled={busy} style={{ padding: "10px 14px" }}>{busy ? "Refreshing…" : "Refresh now"}</button>
      <button onClick={enableNotifications} style={{ padding: "10px 14px" }}>Enable browser notifications</button>
    </div>

    <section>
      <h2>Verified funnel</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: 12 }}>
        <Stat label="Page views" value={funnel.pageViews ?? 0} />
        <Stat label="Landing sources" value={funnel.landingSources ?? 0} />
        <Stat label="Questions" value={funnel.questions ?? 0} />
        <Stat label="Confirmed signups" value={funnel.confirmedSignups ?? 0} />
        <Stat label="Consented commerce intents" value={funnel.commerceIntentClicks ?? 0} />
        <Stat label="Qualified affiliate clicks" value={funnel.outboundClicks ?? 0} />
        <Stat label="Raw affiliate clicks" value={funnel.rawAffiliateClicks ?? snapshot.totals?.epnClicksLoaded ?? 0} />
        <Stat label="Confirmed conversions" value={funnel.providerConfirmedConversions ?? 0} />
        <Stat label="Confirmed revenue" value={money(funnel.confirmedRevenueUSD)} />
      </div>
      {funnel.zeroState ? <p style={{ opacity: 0.75 }}>{funnel.zeroState}</p> : null}
      <p style={{ opacity: 0.75 }}>Qualified affiliate clicks count only post-gate requests classified as human candidates. Legacy/pre-gate rows and bot, prefetch, or HEAD traffic are excluded. Page views and commerce intents remain consent-gated and should not be compared directly with raw affiliate-click records.</p>
    </section>

    <section>
      <h2>Revenue control room</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: 12 }}>
        <Stat label="Clicks last 24h" value={snapshot.totals?.epnClicksLast24h ?? 0} />
        <Stat label="EPN orders" value={numberOrStatus(epn.orders)} />
        <Stat label="EPN earnings" value={money(epn.earnings)} />
        <Stat label="EPN EPC" value={money(epn.epc, epnEpcStatus(epn.status))} />
      </div>
      <p style={{ opacity: 0.75 }}>eBay EPN reporting: {epn.status || "Not connected"}. Amazon Associates: {amazon.status || "Affiliate links active; reporting pending approval"}. Unverified earnings are never displayed as $0.</p>
      <input ref={epnFileInput} type="file" accept=".csv,text/csv" onChange={importEpnReport} hidden />
      <button type="button" onClick={chooseEpnReport} disabled={epnBusy} style={{ padding: "11px 15px", fontWeight: 800 }}>{epnBusy ? "IMPORTING EPN REPORT…" : "IMPORT EPN REPORT CSV"}</button>
      <p style={{ opacity: 0.75, marginBottom: 0 }}>Best immediate report: EPN Reports → Performance by Day → CSV. The dashboard stores only summarized orders, earnings, clicks/EPC and import time in private storage; the raw CSV is not retained.</p>
      {epn.importedAt ? <p style={{ opacity: 0.75 }}>Last EPN import: {when(epn.importedAt)}{Number.isFinite(epn.networkClicks) ? ` · EPN-reported clicks: ${epn.networkClicks}` : ""}</p> : null}
      {epnMessage ? <p role="status" style={{ fontWeight: 700 }}>{epnMessage}</p> : null}
    </section>

    <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
      <Stat label="EPN click records" value={snapshot.totals?.epnClicksLoaded ?? 0} />
      <Stat label="Finish notices" value={snapshot.totals?.notificationsLoaded ?? 0} />
    </section>

    <section><h2>Finished / ready notifications</h2>{snapshot.notifications?.length ? snapshot.notifications.map((item) => <article key={item.pathname} style={{ border: "1px solid currentColor", borderRadius: 10, padding: 12, marginBottom: 10 }}><strong>{item.message || item.event || "Workflow notification"}</strong><div style={{ opacity: 0.75, marginTop: 5 }}>{when(item.createdAt)}</div>{item.mediaUrl ? <div style={{ marginTop: 6, overflowWrap: "anywhere" }}>{item.mediaUrl}</div> : null}</article>) : <p>No finish notifications in the current dashboard window.</p>}</section>

    <section><h2>Recent eBay EPN clicks</h2>{snapshot.epnClicks?.length ? snapshot.epnClicks.map((item) => <article key={item.pathname} style={{ border: "1px solid currentColor", borderRadius: 10, padding: 12, marginBottom: 10 }}><strong>{item.figure || "Affiliate link"}</strong><div>{item.seriesName || item.seriesSlug || ""}</div><div style={{ opacity: 0.75, marginTop: 5 }}>{when(item.clickedAt)} · {item.kind || "active"} · {item.placement || "unknown"}</div><div style={{ fontFamily: "monospace", fontSize: 12, marginTop: 5, overflowWrap: "anywhere" }}>customid: {item.customId}</div></article>) : <p>No EPN clicks in the current dashboard window.</p>}</section>

    {error ? <p role="alert" style={{ color: "crimson" }}>{error}</p> : null}
    <p style={{ opacity: 0.65, fontSize: 13 }}>Auto-refresh: every 30 seconds. The dashboard scans {snapshot.window?.lookbackDays ?? 2} UTC dates and stores no IP address, email, cookie, referrer, or user-agent in affiliate click events.</p>
  </div>;
}

function CaptionPreview({ preview }) {
  return (
    <details open style={{ marginTop: 10 }}>
      <summary style={{ fontWeight: 700 }}>What will post (read-only)</summary>
      {preview.length ? preview.map((entry) => (
        <div key={entry.channel} style={{ marginTop: 8 }}>
          <strong>{entry.channel === "youtube" ? "YouTube" : entry.channel === "tiktok" ? "TikTok" : entry.channel}</strong>
          {entry.ok ? (
            <>
              {entry.landing ? <div style={{ fontSize: 13, marginTop: 4 }}>Affiliate page: {entry.landing}</div> : null}
              <div style={{ fontSize: 13, marginTop: 4, wordBreak: "break-all" }}>Link: {entry.link}</div>
              <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 13, margin: "4px 0 0", padding: 8, border: "1px solid currentColor", borderRadius: 8 }}>{entry.caption}</pre>
            </>
          ) : <p role="alert" style={{ color: "crimson", margin: "4px 0 0" }}>{entry.error}</p>}
        </div>
      )) : <p role="alert" style={{ color: "crimson", margin: "4px 0 0" }}>Caption preview is missing. Draft handoff is blocked. Refresh and try again.</p>}
    </details>
  );
}

function Stat({ label, value }) {
  return <div style={{ border: "1px solid currentColor", borderRadius: 10, padding: 14 }}><div style={{ opacity: 0.7, fontSize: 13 }}>{label}</div><div style={{ fontSize: 25, fontWeight: 800, overflowWrap: "anywhere" }}>{value}</div></div>;
}
