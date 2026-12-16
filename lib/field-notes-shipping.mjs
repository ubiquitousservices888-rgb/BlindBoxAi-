// Local FIELD NOTES edition. Original vector artwork and synthesized score.
// node scripts/video-pipeline.mjs field-notes --shipping --output <new.mp4>
import sharp from "sharp";
import { execFileSync } from "node:child_process";
import { constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { disclosureLines } from "./mobile-cut.mjs";
import { DISCLOSURE } from "./video-pipeline.mjs";

const disclosure=disclosureLines(DISCLOSURE);
const fps = 30,
  beat = 0.6,
  rate = 48000;
export const edits = [
  [0, "Would you pay", "$21 over $18?", "Same card. Same condition."],
  [6, "Check the", "shipping.", "One seller ships free."],
  [12, "Add it up.", "Before tax", "Include shipping on both."],
  [18, "The $21 card", "wins by $2.", "The lower price costs more."],
  [24, "Before you buy", "Match the cards.", "Check the print and condition."],
  [30, "Compare the", "final totals.", "Include taxes and fees."],
];
export const seconds = 36 * beat;
const ink = "#07192a",
  paper = "#fff4da",
  gold = "#ffc16a",
  mint = "#78efd4";
const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join("");
const text = (x, y, size, value, fill = paper, weight = 700, anchor = "middle") =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="DejaVu Sans" font-weight="${weight}" font-size="${size}" fill="${fill}">${value}</text>`;
const box = (x, y, w, h, r, c) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`;
const group = (x, y, art, angle = 0, scale = 1, opacity = 1) =>
  `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${scale})" opacity="${opacity}">${art}</g>`;
const defs = `<defs>
  <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#683c72"/><stop offset=".5" stop-color="#ff7051"/><stop offset="1" stop-color="#fdd994"/></linearGradient>
  <linearGradient id="foil" x2=".8" y2="1"><stop stop-color="#ffbc74"/><stop offset=".35" stop-color="#fffde6"/><stop offset=".52" stop-color="#83dbd7"/><stop offset=".82" stop-color="#fc9475"/><stop offset="1" stop-color="#ffe9ad"/></linearGradient>
  <radialGradient id="night"><stop stop-color="#16445a"/><stop offset="1" stop-color="#061422"/></radialGradient>
  <clipPath id="print"><rect x="-166" y="-244" width="332" height="409" rx="9"/></clipPath>
</defs>`;
const mountain = `<g clip-path="url(#print)">
  ${box(-170, -245, 340, 420, 0, "url(#sky)")}
  <circle cx="38" cy="-100" r="98" fill="#ffeaa5"/>
  ${repeat(9, (i) => box(-175 + ((i * 71) % 310), -213 + 19 * i, 70 + i * 4, 3, 1, "#ffb994"))}
  <path fill="#203450" d="M-190 38L-108 -28 -83 -38 -24 -122 4 -118 40 -63 73 -39 178 30V99H-190Z"/>
  <path fill="#ffad77" d="M-24 -122L4 -118 40 -63 73 -39 157 21 44 -17 2 -66 20 -25 -11 -68Z"/>
  <path fill="#fff0d7" d="M-68 -59L-24 -122 4 -118 40 -63 8 -84 12 -70 -13 -93 -26 -71 -22 -89Z"/>
  <path fill="#096575" d="M-170 -12L-98 15 -26 6 18 24 115 -12 170 2V176H-170Z"/>
  ${repeat(23, (i) => box(-64 + ((i * 37) % 53), 30 + 6 * i, 133 - i * 4, 3, 1, i % 2 ? gold : paper))}
  ${repeat(10, (i) => `<path fill="${i % 2 ? "#126074" : "#0d3447"}" stroke="#7cc7bc" stroke-width="2" d="M-190 ${50 + i * 13}q60 -45 148 6t222 -28v160h-370Z"/>`)}
  <path fill="#071f31" d="M-177 18L-115 41 -91 46 -80 84 -25 105 -180 135Z"/>
  ${repeat(7, (i) => group(-162 + 12 * i, 31 + 5 * i, '<path fill="#081e31" d="M0 -104L-14 -62H-8L-20 -30H-12L-25 0H25L12 -30H20L8 -62H14Z"/>', 0, 1 - i * 0.1))}
  ${repeat(3, (i) => group(61 + i * 28, -164 + i * 12, '<path fill="none" stroke="#392638" stroke-width="4" d="M-15 -6Q-5 -6 0 3Q6 -6 15 -6"/>', -16, 0.9 - i * 0.12))}
</g>`;
function card(t) {
  const glint = 135 * Math.sin(t * 1.55);
  return (
    box(-190, -270, 380, 540, 24, "url(#foil)") +
    box(-180, -260, 360, 520, 17, ink) +
    mountain +
    `<g clip-path="url(#print)" opacity=".115" transform="translate(0 0)">${group(glint, 0, box(-22, -400, 44, 800, 0, "white"), 25)}</g>` +
    text(-159, 209, 28, "DUSK", paper, 700, "start") +
    text(158, 209, 21, "07 / 24", gold, 700, "end") +
    box(-157, 229, 314, 2, 1, gold)
  );
}
function ease(n) {
  const u = Math.max(0, Math.min(1, n));
  return u * u * (3 - 2 * u);
}
function listings(i, t, b) {
  const art = card(t);
  if (i === 2) {
    const slip =
      box(-383, -346, 766, 692, 18, paper) +
      repeat(21, (j) => `<circle cx="${-360 + j * 36}" cy="346" r="12" fill="#103247"/>`) +
      text(0, -249, 39, "PRICE   +   SHIPPING", ink) +
      repeat(2, (k) =>
        group(
          0,
          k * 240,
          text(-316, -117, 61, k ? "$21 + $0" : "$18 + $5", ink, 700, "start") +
            box(95, -190, 225, 113, 15, k ? mint : gold) +
            text(207, -110, 67, k ? "$21" : "$23", ink) +
            box(-315, -29, 630, 3, 0, "#c3b99f"),
          0,
          1,
          ease((b - k) * 1.7),
        ),
      );
    return group(510, 929 + 60 * (1 - ease(b)), slip, -2 + Math.sin(t));
  }
  if (i === 4) {
    const lens = group(
      88 + 65 * Math.sin(t * 2),
      170,
      `<path d="M78 78L170 170" stroke="${mint}" stroke-width="32" stroke-linecap="round"/>
      <circle r="112" stroke="${mint}" fill="none" stroke-width="14"/>`,
    );
    return group(510, 906, art + lens, -7 + 3 * Math.sin(t), 1.22);
  }
  return repeat(2, (k) => {
    const winner = i === 3;
    const swing = Math.sin(t * 1.8 + k * 3);
    const tilt = (k ? 5 : -5) + swing * 1.9;
    const x = 296 + 423 * k,
      y = 838 + swing * 11;
    const color = k ? mint : gold;
    const label = i === 0 ? ["$18", "$21"] : i === 1 ? ["+ $5", "FREE"] : ["$23", "$21"];
    const detail = [
      ["LISTING A", "LISTING B"],
      ["SHIPPING", "SHIPPING"],
      ["$18 + $5", "$21 + $0"],
      ["TOTAL A", "TOTAL B"],
      [],
      ["$23 + tax", "$21 + tax"],
    ][i];
    const rise = ease((b - 0.35 * k) * 1.5);
    const tile =
      box(-185, 0, 370, 189, 28, winner && k ? mint : "#102e41") +
      text(0, 53, 34, detail[k], winner && k ? ink : paper) +
      text(0, 151, 89, i === 5 ? "+ fees" : label[k], winner && k ? ink : color);
    return (
      group(x, y, art, tilt, (winner ? (k ? 1.02 : 0.82) : 0.96) + 0.018 * swing, winner && !k ? 0.62 : 1) +
      group(x, 1138 + 36 * (1 - rise), tile, 0, 1, 0.5 + 0.5 * rise)
    );
  });
}
export function frame(n) {
  const t = n / fps,
    i = Math.floor(n / 108),
    b = n / 18 - i * 6;
  const [, a, c, d] = edits[i];
  const entry = i ? ease(b * 1.8) : 1;
  const title = text(505, 364, a.length > 13 ? 84 : 96, a) + text(505, 474, c.length > 14 ? 83 : 99, c, mint);
  const wipe =
    b > 5.65 || (i && b < 0.35)
      ? group(
          -1870 + 3560 * ease(((b > 5 ? b - 6 : b) + 0.35) / 0.7),
          0,
          box(0, -500, 1640, 3000, 0, mint) + box(110, -500, 1530, 3000, 0, "#16445a"),
          8,
        )
      : "";
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920">
    ${defs}${box(0, 0, 1080, 1920, 0, "url(#night)")}
    <g opacity=".20" stroke="#58a3af" fill="none">${repeat(12, (j) => `<circle cx="520" cy="925" r="${365 + j * 24 + 8 * Math.sin(t)}"/>`)}</g>
    ${group(0, 44 * (1 - entry), title + listings(i, t, b) + text(505, 1420, 47, d, paper, 400))}
    ${n < 641 ? wipe : ""}
    ${text(94, 182, 32, "BLINDBOXAI", mint, 700, "start")}${text(923, 182, 32, "FIELD NOTES   /   0" + (i + 1), paper, 700, "end")}
    ${box(94, 216, 829, 4, 2, "#385364")}${box(94, 216, (829 * (n + 1)) / 648, 4, 2, mint)}
    ${text(505, 1497, 30, "ILLUSTRATIVE PRICES", gold)}
    ${text(505, 1554, 35, disclosure[0])}
    ${text(505, 1597, 35, disclosure[1])}
  </svg>`);
}

// Nine bars at 100 BPM. Rounded keys, bass, brushed hats and a syncopated motif.
export function score() {
  const samples = new Float32Array(Math.round(seconds * rate));
  const sin = Math.sin;
  let seed = 343;
  function note(at, midi, level, decay, kind = "key") {
    const start = Math.round(at * beat * rate);
    const omega = 2 * Math.PI * 440 * 2 ** ((midi - 69) / 12);
    let prev = 0;
    for (let j = 0; j < rate * decay * 7 && j + start < samples.length; j++) {
      const t = j / rate,
        phase = omega * t;
      const env = level * Math.exp(-t / decay) * Math.min(1, t / (kind === "key" ? 0.013 : 0.002));
      let wave;
      if (kind === "hat") {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const noise = seed / 2147483648 - 1;
        wave = noise - prev;
        prev = noise;
      } else if (kind === "kick") wave = sin(phase + 6 * (1 - Math.exp(-t * 60)));
      else wave = sin(phase + 0.38 * Math.exp(-t * 8) * sin(2 * phase)) + 0.13 * sin(phase * 2.003);
      samples[start + j] += env * wave;
    }
  }
  const chords = [
    [38, 57, 60, 64, 65],
    [43, 59, 62, 65, 69],
    [36, 55, 59, 62, 64],
    [41, 57, 60, 64, 67],
    [38, 57, 60, 64, 65],
    [43, 59, 62, 65, 69],
    [40, 55, 59, 62, 67],
    [45, 55, 60, 64, 69],
    [36, 55, 59, 62, 64],
  ];
  chords.forEach(([bass, ...keys], bar) => {
    const b = bar * 4;
    note(b, bass, 0.24, 0.65);
    keys.forEach((key, i) => note(b + 0.024 * i, key, 0.088, 0.83));
    if (bar === 8) return;
    note(b + 2.52, bass + 12, 0.13, 0.32);
    for (const off of [0, 2.52]) note(b + off, 33, 0.32, 0.095, "kick");
    for (const off of [1, 3]) note(b + off, 0, 0.078, 0.047, "hat");
    for (let j = 0; j < 8; j++) note(b + j / 2 + 0.035 * (j % 2), 0, 0.034, 0.021, "hat");
  });
  [76, 81, 79, 74, 76, 72, 69, 72, 76, 81, 84, 79, 76, 72, 74, 79, 76, 72].forEach((pitch, i) => {
    const at = Math.floor(i / 3) * 6 + [0.5, 1.5, 3.5][i % 3];
    note(at, pitch, 0.115, 0.35);
    note(at + 0.75, pitch, 0.032, 0.29);
  });
  for (let j = 0; j < samples.length; j++) samples[j] *= Math.min(1, (samples.length - 1 - j) / rate);
  return Buffer.from(samples.buffer);
}

export async function renderShipping(output) {
  if (!output?.endsWith(".mp4") || existsSync(output)) throw Error("Choose a new .mp4 path");
  const dir = mkdtempSync(join(tmpdir(), "field-notes-"));
  try {
    writeFileSync(join(dir, "score.raw"), score());
    const count = Math.round(seconds * fps);
    for (let n = 0; n < count; n++) {
      await sharp(frame(n))
        .png({ compressionLevel: 1 })
        .toFile(join(dir, n + ".png"));
    }
    const movie = join(dir, "shipping.mp4");
    execFileSync("ffmpeg", [
      "-nostdin",
      "-v",
      "error",
      "-framerate",
      String(fps),
      "-i",
      join(dir, "%d.png"),
      "-f",
      "f32le",
      "-ar",
      String(rate),
      "-ac",
      "1",
      "-i",
      join(dir, "score.raw"),
      "-af",
      "loudnorm=I=-16:TP=-2:LRA=7,aresample=48000",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-preset",
      "veryfast",
      "-crf",
      "16",
      "-threads",
      "3",
      "-movflags",
      "+faststart",
      movie,
    ]);
    mkdirSync(dirname(output), {recursive:true});
    copyFileSync(movie, output, constants.COPYFILE_EXCL);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
