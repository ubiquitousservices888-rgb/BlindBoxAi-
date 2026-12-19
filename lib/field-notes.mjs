// Local review asset only. No queue, account or approval writes.
// Install kokoro-js@1.2.1 locally and supply a local Apache-2.0
// onnx-community/Kokoro-82M-v1.0-ONNX directory (q8) with --model.
import { execFileSync } from "node:child_process";
import { mkdirSync, statSync, mkdtempSync, rmSync, copyFileSync, constants, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import sharp from "sharp";
import { DISCLOSURE } from "./video-pipeline.mjs";
import { MEW_30TH_CARDS } from "./mew-30th-comparison.mjs";

const [a,b] = MEW_30TH_CARDS.map(card => card.number);
export const scenes = [
  ["Mew ex", "Same name. Different print.", a, b, "Two Mew E X listings look alike. Which one matches your card?"],
  ["Read the number", "Check both sides of the slash.", a, "≠  " + b, "Look near the bottom edge. One fifty two over one twenty eight is different from one fifty eight over one twenty eight."],
  ["Check the set", "Match the language, too.", "SET", "LANG.", "Confirm the set and language in the photos. A listing title alone can miss a detail."],
  ["Check condition", "Compare like with like.", "RAW", "GRADED", "Keep ungraded cards separate from graded copies. Check the corners and back for wear."],
  ["Check the sale", "Asking prices can mislead.", "ASK", "SOLD", "Compare recent completed sales for the same print and condition. Include shipping before you decide."],
];
const run = (...args) => execFileSync("ffmpeg", ["-loglevel","error","-nostdin",...args]);
const escapeText = value => value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
function lines(text, width, limit) {
  const result = [];
  for (const word of text.trim().split(/\s+/)) {
    if (word.length > width) throw Error("Caption exceeds safe width");
    if (!result.length || result.at(-1).length + 1 + word.length > width) result.push(word);
    else result[result.length-1] += " " + word;
  }
  if (result.length > limit || !result[0]) throw Error("Caption exceeds safe area");
  return result.map(escapeText);
}

// The panel and narration share one source and the same measured audio interval.
export function panel([title,sub,left,right,spoken], i) {
  const captions = lines(spoken.replace("Mew E X","Mew ex")
    .replace("One fifty two over one twenty eight","152/128")
    .replace("one fifty eight over one twenty eight","158/128"), 34, 4);
  const disclosure = lines(DISCLOSURE, 42, 2);
  const card = (x,label) => `<g transform="translate(${x} 555)">
    <rect width="386" height="540" rx="28" fill="#fffaeb" stroke="#102c36" stroke-width="7"/>
    <rect x="29" y="32" width="328" height="310" rx="12" fill="${x===110?"#90daca":"#ffad86"}"/>
    <path d="M30 290L136 154L226 261L278 215L356 306V342H30Z" fill="#245662"/>
    <circle cx="266" cy="114" r="42" fill="#fff1b3"/>
    <path d="M40 393H340M40 421H241" stroke="#aac3bc" stroke-width="12"/>
    <text x="193" y="502" text-anchor="middle" font-size="48" font-weight="bold">${escapeText(label)}</text></g>`;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920">
    <rect width="1080" height="1920" fill="#f6f1df"/>
    <g font-family="DejaVu Sans" fill="#102c36">
    <text x="96" y="162" font-size="33" letter-spacing="4">BLINDBOX / FIELD NOTES</text>
    <path d="M96 197H962" stroke="#102c36" stroke-width="4"/>
    <text x="96" y="275" font-size="38" fill="#a23821">COLLECTOR CHECK   /   0${i+1}</text>
    <text x="96" y="390" font-size="86" font-weight="bold">${escapeText(title)}</text>
    ${card(110,left)}${card(546,right)}
    <text x="520" y="1150" font-size="30" text-anchor="middle" letter-spacing="4">ILLUSTRATIVE EXAMPLES</text>
    <text x="96" y="478" font-size="44">${escapeText(sub)}</text>
    ${captions.map((line,j) => `<text x="96" y="${1234+j*52}" font-size="41">${line}</text>`).join("")}
    ${disclosure.map((line,j) => `<text x="96" y="${1480+j*45}" fill="#85341e" font-weight="bold" font-size="32">${line}</text>`).join("")}
    <rect x="96" y="1580" width="840" height="12" fill="#ccd5cb"/>
    </g></svg>`);
}
export async function renderNotes(model, output) {
  if (!model || !existsSync(join(model,"onnx/model_quantized.onnx"))) throw Error("Local q8 model required");
  if (!output?.endsWith(".mp4") || existsSync(output)) throw Error("Choose a new .mp4 path");
  const required = ["config.json","tokenizer.json","tokenizer_config.json","onnx/model_quantized.onnx"]
    .map(name => join(model,name));
  required.push(new URL("../voices/af_heart.bin", import.meta.resolve("kokoro-js")));
  for (const file of required) {
    const stat = statSync(file, {throwIfNoEntry:false});
    if (!stat?.isFile() || !stat.size) throw Error("Incomplete local Kokoro model or voice");
  }
  mkdirSync(dirname(resolve(output)), {recursive:true});
  const { env } = await import("@huggingface/transformers");
  env.allowRemoteModels = false;
  const { KokoroTTS } = await import("kokoro-js");
  const voice = await KokoroTTS.from_pretrained(resolve(model), {dtype:"q8",device:"cpu"});
  const dir = mkdtempSync(join(tmpdir(),"field-notes-"));
  try {
    const inputs = [], filters = [], streams = [];
    let duration = 0;
    for (const [i, scene] of scenes.entries()) {
      const base = join(dir,String(i));
      await sharp(panel(scene,i)).png().toFile(base+".png");
      const audio = await voice.generate(scene[4], {voice:"af_heart",speed:1.03});
      await audio.save(base+".wav");
      const seconds = Math.ceil((audio.audio.length/audio.sampling_rate+0.26)*30)/30;
      duration += seconds;
      inputs.push("-loop","1","-framerate","30","-t",String(seconds),"-i",base+".png","-i",base+".wav");
      filters.push(`[${2*i}:v]format=yuv420p,fade=in:d=0.16,fade=out:st=${seconds-0.16}:d=0.16[v${i}]`,
        `[${2*i+1}:a]apad,atrim=duration=${seconds}[a${i}]`);
      streams.push(`[v${i}][a${i}]`);
    }
    filters.push(streams.join("")+`concat=n=${scenes.length}:v=1:a=1[film][speech]`,
      `color=c=0xc94b30:s=840x12:r=30:d=${duration}[bar]`,
      `[film][bar]overlay=x='96-840+840*t/${duration}':y=1580,drawbox=x=0:y=1580:w=96:h=12:c=0xf6f1df:t=fill[video]`,
      "[speech]highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=7,aresample=48000[sound]");
    const movie = join(dir,"review.mp4");
    run(...inputs,"-filter_complex",filters.join(";"),"-map","[video]","-map","[sound]",
      "-r","30","-c:v","libx264","-preset","veryfast","-threads","4","-crf","18","-pix_fmt","yuv420p",
      "-c:a","aac","-b:a","192k","-movflags","+faststart",movie);
    // Compensate for AAC overshoot and first-pass loudness drift.
    const master = join(dir,"master.mp4");
    run("-i",movie,"-c:v","copy","-af","loudnorm=I=-15.85:TP=-1.7:LRA=7,aresample=48000",
      "-c:a","aac","-b:a","192k","-movflags","+faststart",master);
    copyFileSync(master,output,constants.COPYFILE_EXCL);
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
