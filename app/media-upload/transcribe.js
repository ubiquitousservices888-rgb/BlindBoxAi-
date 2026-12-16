import { captionDraft, digest } from "../../lib/mobile-cut.mjs";

// Apache-2.0 English Whisper weights. The only remote requests load public
// model/runtime files. Decode and inference operate on local samples.
async function runtimeFile(ext, hash) {
  const url =
    "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/ort-wasm-simd-threaded.jsep." + ext;
  const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
  const bytes = await response.arrayBuffer();
  if (!response.ok || (await digest(bytes)) !== hash) throw Error("Unexpected speech runtime");
  return URL.createObjectURL(new Blob([bytes], { type: ext === "mjs" ? "text/javascript" : "application/wasm" }));
}

export async function transcribe(file) {
  const decoder = new OfflineAudioContext(1, 1, 16000);
  const audio = await decoder.decodeAudioData(await file.arrayBuffer());
  if (audio.duration > 180 || audio.duration < 1) throw Error("Use a 1–180 second clip.");
  const mono = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const channel = audio.getChannelData(c);
    for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / audio.numberOfChannels;
  }
  const { pipeline, env } = await import("@huggingface/transformers");
  env.allowLocalModels = false;
  env.backends.onnx.wasm.numThreads = 1;
  // Pin executable bytes to the installed package before running in an owner session.
  const paths = {};
  let asr;
  try {
    paths.mjs = await runtimeFile("mjs", "08fb86ec433c78bfb032c5d84a68b8e8e5a8d81268fa39e24314179a5767a5b9");
    paths.wasm = await runtimeFile("wasm", "c46655e8a94afc45338d4cb2b840475f88e5012d524509916e505079c00bfa39");
    env.backends.onnx.wasm.wasmPaths = paths;
    asr = await pipeline("automatic-speech-recognition", "onnx-community/whisper-tiny.en", {
      revision: "794207fec2761281fe63a23a94b7e9f53a4efbc1",
      device: "wasm",
      dtype: "q8",
    });
    const output = await asr(mono, { return_timestamps: true, chunk_length_s: 25, stride_length_s: 4 });
    return captionDraft(output.chunks, audio.duration);
  } finally {
    for (const url of Object.values(paths)) URL.revokeObjectURL(url);
    await asr?.dispose();
  }
}
