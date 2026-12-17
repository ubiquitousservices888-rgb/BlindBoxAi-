// Decode each File separately at preview and upload. Never trust a filename,
// cue schedule or the recorder's nominal running time as media metadata.
export async function readVideoMetadata(file) {
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  let timer;
  try {
    await new Promise((resolve, reject) => {
      const fail = () => reject(Error("Could not read this MP4's video metadata."));
      timer = setTimeout(fail, 12000);
      video.preload = "metadata";
      video.onloadedmetadata = resolve;
      video.onerror = fail;
      video.src = url;
    });
    const { duration: durationSeconds, videoWidth: width, videoHeight: height } = video;
    if (![durationSeconds, width, height].every(value => Number.isFinite(value) && value > 0))
      throw Error("Could not read valid duration and dimensions from this MP4.");
    return { durationSeconds, width, height };
  } finally {
    clearTimeout(timer);
    video.onloadedmetadata = video.onerror = null;
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
