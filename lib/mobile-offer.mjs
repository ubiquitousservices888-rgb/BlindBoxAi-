import { containsLink } from "./mobile-cut.mjs";
import { classifyProduct } from "./product-classifier.mjs";
import { QUALIFYING_SERIES, LANDING_BASE_URL, reviewVideoLanding } from "./review-landing.mjs";
import { buildTrackedSocialCta } from "./social-attribution.mjs";
import { buildReviewCaption } from "./review-caption.mjs";
import { DISCLOSURE } from "./video-pipeline.mjs";
import { HAIR_SALON_TITLE, REVIEW_OBJECT_PREFIX } from "./hair-salon-asset.mjs";
import { createHash } from "node:crypto";

const normalized = (value) =>
  " " +
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim() +
  " ";
export function subject(title, transcript) {
  const copy = normalized(title + " " + transcript);
  const book = / bell county .*?arrowheads? | arrowheads? .*?bell county /.test(copy);
  const cards =
    / (tcg|trading cards?|sports cards?|pokemon|pok mon|mtg|yugioh|mew ex|baseball cards?|magic the gathering) /.test(
      copy,
    );
  const matches = [...QUALIFYING_SERIES].filter((slug) => {
    const words = normalized(slug);
    if (slug==="labubu-the-monsters-hair-salon" && copy.includes(normalized(HAIR_SALON_TITLE))) return true;
    return copy.includes(words) || copy.includes(words.replace(" the monsters ", " "));
  });
  const otherFamily=matches.length===1 &&
    ["labubu","the monsters","hirono","skullpanda","smiski","twinkle twinkle","unicorno","sonny angel"]
      .some(name=>copy.includes(" "+name+" ") && !normalized(matches[0]).includes(" "+name+" "));
  const figure = classifyProduct({ name: copy });
  if (
    Number(book) + Number(cards) + Number(matches.length > 0 || figure.type === "figure") > 1 ||
    otherFamily || matches.length > 1
  )
    return { hold: "Multiple subjects detected. Verify the exact product." };
  if (book) return { hold: "Bell County Arrowhead book • published Gumroad URL unverified." };
  if (cards) return { hold: "Trading cards • no verified applicable TCG affiliate link for this cut." };
  if (matches.length !== 1 || figure.type === "accessory" || figure.signals.hasAccessory)
    return { hold: "No unique verified product match. Review the title and captions." };
  return { path: "/series/" + matches[0] };
}

export function preview({ hash, title, transcript }, campaign) {
  if (
    typeof hash !== "string" ||
    !/^[a-f0-9]{64}$/.test(hash) ||
    typeof title !== "string" ||
    !title.trim() ||
    title.length > 100 ||
    typeof transcript !== "string" ||
    transcript.length > 24000 ||
    containsLink(title+" "+transcript)
  )
    throw Error("Invalid review details");
  const video_url = REVIEW_OBJECT_PREFIX + "media/review/sha256-" + hash + ".mp4";
  const research_run_id = "rv-" + createHash("sha256").update(video_url).digest("hex").slice(0, 16);
  const item = { video_url, research_run_id, title, vertical: "other_collectible" };
  const { path, hold } = subject(title, transcript);
  const landing = reviewVideoLanding(item);
  const configured = /^\d{7,12}$/.test(campaign || "");
  const reason =
    hold ||
    (!configured
      ? "EPN campaign unavailable."
      : landing.path !== path || !landing.qualifies
        ? "Matching EPN guide found. Exact media landing assignment still required."
        : null);
  const channels = ["youtube", "tiktok"].map((service) => {
    const url =
      path && configured
        ? buildTrackedSocialCta(LANDING_BASE_URL + path, { runId: research_run_id, service })
        : null;
    const caption = reason
      ? [
          title,
          path ? "Compare current eBay listings on BlindBoxAI." : "Check the product details before buying.",
          DISCLOSURE,
        ].join("\n\n")
      : buildReviewCaption(item, service).caption;
    return { service, url, caption };
  });
  return { channels, reason, run: research_run_id };
}
