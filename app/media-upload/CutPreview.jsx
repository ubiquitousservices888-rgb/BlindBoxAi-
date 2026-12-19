"use client";
import { useEffect, useState } from "react";

export default function CutPreview({ cut, plan, onLookup, busy }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(cut.file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [cut]);
  return (
    <section style={{ overflowWrap: "anywhere", minWidth: 0 }}>
      <h2>Edited copy</h2>
      {url && (
        <video
          src={url}
          controls
          playsInline
          style={{ display: "block", width: "100%", maxHeight: "60vh", background: "#071928" }}
        />
      )}
      <p>
        <a href={url} download="edited.mp4">
          Save edited MP4
        </a>{" "}
        · {cut.seconds.toFixed(1)} seconds
      </p>
      <p>
        Original retained on this device. SHA-256 <code>{cut.original}</code>
      </p>
      <p>
        Edited SHA-256 <code>{cut.identity.hash}</code>
      </p>
      {cut.codec.includes("opus") && (
        <p>Opus preview only. Use a browser with AAC recording for spoken uploads.</p>
      )}
      {!plan ? (
        <>
          <p>
            Checking destinations sends your title, caption text and edited hash to BlindBoxAI with your upload
            code. The video stays on this device.
          </p>
          <button type="button" disabled={busy} onClick={onLookup}>
            Check destinations
          </button>
        </>
      ) : (
        <>
          <h3>Proposed destinations</h3>
          {plan.reason && <p role="status">Link review required. {plan.reason}</p>}
          {plan.channels.map(({ service, caption, url }) => (
            <div key={service} style={{ borderTop: "1px solid", paddingBlock: 12 }}>
              <strong>
                {service === "youtube" ? "YouTube Shorts" : "TikTok"} ·{" "}
                {plan.accounts?.[service] || "Account unverified"}
              </strong>
              <p style={{ whiteSpace: "pre-line" }}>{caption}</p>
              {url && <p>Proposed eBay guide via EPN · {url}</p>}
            </div>
          ))}
          <p>
            Verify profile link placement separately. Caption URLs may be plain text. Account checks do not
            authorize release.
          </p>
          <p>
            Staging stores the edited file at a public URL for review. A separate signed review must bind the final
            caption, landing and each destination before any Buffer request.
          </p>
        </>
      )}
    </section>
  );
}
