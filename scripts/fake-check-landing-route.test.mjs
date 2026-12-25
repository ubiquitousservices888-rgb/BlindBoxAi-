import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const page = fs.readFileSync(new URL("../app/go/fake-check/page.jsx", import.meta.url), "utf8");
const embeds = fs.readFileSync(new URL("../app/_components/FakeCheckGumroadEmbeds.jsx", import.meta.url), "utf8");

test("owned route renders per-request with verified product facts", () => {
  assert.match(page, /export const dynamic = "force-dynamic"/);
  assert.match(page, /FakeCheckGumroadEmbeds/);
  assert.match(page, /\$7 · 13-page PDF/);
  assert.match(page, /11 side-by-side real-vs-fake drawings/);
  assert.match(page, /printable one-page checklist/);
  assert.match(page, /\$29, 3 volumes in EPUB \+ PDF, 35 chapters/);
});

test("disclosures sit adjacent to claims and no unsupported promises appear", () => {
  assert.match(page, /not an authentication certificate/);
  assert.match(page, /not affiliated with\s+Pop Mart, The Pokémon Company, Nintendo, or eBay/);
  assert.match(page, /complete.*securely on Gumroad|completed securely on Gumroad/);
  assert.match(page, /Ubiquitous Services on Gumroad/);
  assert.doesNotMatch(page, /guaranteed authentic|guaranteed results|best guide|verified delivery|earn a commission from qualifying Gumroad/);
});

test("route CTAs flow through the tracked Gumroad embeds", () => {
  assert.match(embeds, /data-bb-gumroad-product="true"/);
  assert.match(embeds, /Get the \$7 Fake-Check Field Guide/);
  assert.match(embeds, /Get the \$29 Sports Card Series/);
});
