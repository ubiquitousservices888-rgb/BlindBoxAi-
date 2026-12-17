import { readVideoMetadata } from "./metadata.js";
import { subtitles, intervals } from "../../lib/mobile-cut.mjs";

const POLL_MS = 32;

function wait(video, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Video decoding timed out.")), 12000);
    video.addEventListener(
      event,
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
    video.onerror = () => {
      clearTimeout(timer);
      reject(Error("Cannot decode this MP4."));
    };
  });
}

function lines(ctx, copy) {
  const result = [];
  for (const word of copy.split(/\s+/)) {
    if (ctx.measureText(word).width > 590) throw Error("Shorten the longest title or caption word.");
    const line = result.at(-1);
    if (line && ctx.measureText(line + " " + word).width <= 590) result[result.length - 1] += " " + word;
    else result.push(word);
  }
  if (result.length > 3) throw Error("Shorten the title or split the caption into shorter cues.");
  return result;
}

export async function edit(file, title, transcript, silent, disclosure, onProgress) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream)
    throw Error("This browser cannot record MP4. Try a current browser.");
  const mimeType = (
    silent ? ["video/mp4;codecs=avc1"] : ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4;codecs=avc1,opus"]
  ).find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw Error("No compatible MP4 encoder. Your original is unchanged.");
  const video = document.createElement("video");
  video.playsInline = true;
  video.muted = silent;
  const url = URL.createObjectURL(file);
  let audio, stream, recorder;
  try {
    if (!silent) {
      audio = new AudioContext();
      await audio.resume();
      if (audio.state !== "running") throw Error("Audio unavailable. Check browser playback permissions.");
    }
    const loaded = wait(video, "loadeddata");
    video.src = url;
    await loaded;
    if (![video.videoWidth, video.videoHeight].every(value => Number.isFinite(value) && value > 0))
      throw Error("Choose an MP4 with a video track.");
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration < 1 || duration > 180) throw Error("Choose a 1–180 second MP4.");
    const cues = silent ? [{ start: 0, end: duration, text: title }] : subtitles(transcript, duration);
    const cuts = intervals(cues, duration);
    const canvas = document.createElement("canvas");
    canvas.width = 720;
    canvas.height = 1280;
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.font = "bold 36px sans-serif";
    for (const cue of cues) cue.lines = lines(ctx, cue.text);
    const headline = lines(ctx, title);
    stream = canvas.captureStream(30);
    if (audio) {
      const dest = audio.createMediaStreamDestination();
      audio.createMediaElementSource(video).connect(dest);
      stream.addTrack(dest.stream.getAudioTracks()[0]);
    }
    const chunks = [];
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3000000 });
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    let error;
    const done = new Promise((resolve) => {
      recorder.onstop = resolve;
      recorder.onerror = () => {
        error = Error("Recording failed.");
        resolve();
      };
    });
    const width = Math.min(720, (1280 * video.videoWidth) / video.videoHeight);
    const height = (width * video.videoHeight) / video.videoWidth;
    const total = cuts.reduce((s, c) => s + c.end - c.start, 0);
    let elapsed = 0;
    for (const cut of cuts) {
      if (cut.start > 0) {
        const seek = wait(video, "seeked");
        video.currentTime = cut.start;
        await seek;
      }
      const paint = () => {
        const t = video.currentTime;
        ctx.fillStyle = "#071928";
        ctx.fillRect(0, 0, 720, 1280);
        // Preserve the complete frame, including product numbers at its edges.
        const scale = silent ? 0.96 + 0.04 * Math.min(1, t / duration) : 1;
        ctx.drawImage(
          video,
          (720 - width * scale) / 2,
          (1280 - height * scale) / 2,
          width * scale,
          height * scale,
        );
        const overlay = (list, y, size) => {
          ctx.fillStyle = "rgba(4,17,28,.91)";
          ctx.fillRect(34, y - size - 10, 630, list.length * (size + 9) + 24);
          ctx.font = "bold " + size + "px sans-serif";
          ctx.textAlign = "center";
          ctx.fillStyle = "white";
          list.forEach((line, i) => ctx.fillText(line, 349, y + i * (size + 9), 590));
        };
        const cue = cues.find((c) => t >= c.start && t < c.end);
        const position = elapsed + t - cut.start;
        if (!silent && position < Math.min(2.5, total / 2)) overlay(headline, 206, 36);
        if (position >= Math.max(total / 2, total - 2.5)) overlay(["Check the details before buying."], 206, 31);
        if (cue) overlay(cue.lines, 777, 36);
        overlay(disclosure, 976, 24);
        ctx.fillStyle = "#71ead2";
        ctx.fillRect(34, 914, (630 * (elapsed + t - cut.start)) / total, 5);
        ctx.fillStyle = "rgba(7,25,40," + Math.max(0, 1 - Math.min(t - cut.start, cut.end - t) / 0.12) + ")";
        ctx.fillRect(0, 0, 720, 1280);
      };
      paint();
      if (recorder.state === "inactive") recorder.start(1000);
      else recorder.resume();
      await video.play();
      const deadline = performance.now() + 1000 * (cut.end - cut.start + 8);
      while (!video.ended && video.currentTime < cut.end) {
        if (error || document.hidden || performance.now() > deadline || video.error)
          throw Error("Playback interrupted. Keep this page visible and retry.");
        paint();
        onProgress(Math.floor((100 * (elapsed+video.currentTime-cut.start)) / total));
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
      video.pause();
      recorder.pause();
      elapsed += cut.end - cut.start;
    }
    recorder.stop();
    await done;
    if (error) throw error;
    const out = new File(chunks, "edited.mp4", { type: "video/mp4" });
    if (!out.size || out.size > 100 * 1024 * 1024) throw Error("Edit empty or over 100 MB. Try a shorter clip.");
    // Each retained interval can overrun by one poll. Keep truncation and
    // excessive drift blocked, and compare upload metadata to the actual file.
    const { durationSeconds: seconds, width: w, height: h } = await readVideoMetadata(out);
    if (w !== canvas.width || h !== canvas.height || seconds < 1 || seconds > 180 ||
        total - seconds > 0.65 || seconds - total > 0.65 + cuts.length * POLL_MS / 1000)
      throw Error("Unexpected encoded dimensions or duration. Check the edit and retry.");
    onProgress(100);
    return { file: out, seconds, codec: mimeType };
  } finally {
    if (recorder && recorder.state !== "inactive") recorder.stop();
    stream?.getTracks().forEach((track) => track.stop());
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
    await audio?.close();
  }
}
