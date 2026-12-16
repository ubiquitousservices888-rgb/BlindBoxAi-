import { disclosureLines } from "../../lib/mobile-cut.mjs";
import { DISCLOSURE } from "../../lib/video-pipeline.mjs";
import MediaUploadForm from "./MediaUploadForm";

export const metadata = {
  title: "Owner media upload | BlindBoxAI",
  description: "Owner-only upload page for reviewed social-video traction research.",
  robots: { index: false, follow: false },
};

export default function MediaUploadPage() {
  return (
    <main style={{ width: "min(760px, calc(100% - 32px))", margin: "48px auto 80px" }}>
      <p style={{ fontFamily: "monospace", fontSize: "0.75rem", letterSpacing: "0.08em", textTransform: "uppercase", opacity: 0.7 }}>
        Owner media control
      </p>
      <h1>Edit a video for review</h1>
      <p style={{ lineHeight: 1.7 }}>
        Keep your original on your phone. Preview a vertical edit, check captions and destinations, then stage the edited copy for review.
      </p>
      <div style={{ margin: "24px 0", padding: 16, border: "1px solid currentColor", borderRadius: 12, lineHeight: 1.6 }}>
        <strong>Safety rule:</strong> upload does not publish by itself. The exact MP4 still has to pass the owner review gate before Buffer receives it.
      </div>
      <MediaUploadForm disclosure={disclosureLines(DISCLOSURE)} />
    </main>
  );
}
