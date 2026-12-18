const INITIAL_LOAD_MS = 12000;
const RECOVERY_LOAD_MS = 20000;

// Read only box headers. Do not trust an extension or MIME hint, and reject
// boxes that extend past EOF even if the browser can decode the first frame.
async function checkMp4Container(file) {
  const deadline = Date.now() + INITIAL_LOAD_MS;
  let offset = 0;
  let hasBrand = false, hasMovie = false, hasMedia = false;
  for (let boxes = 0; offset < file.size && boxes < 4096; boxes++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw Error("Reading the local MP4 header timed out.");
    let timer;
    let data;
    try {
      data = new DataView(await Promise.race([
        file.slice(offset, offset + 16).arrayBuffer(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error("Reading the local MP4 header timed out.")), remaining);
        }),
      ]));
    } finally {
      clearTimeout(timer);
    }
    if (data.byteLength < 8) throw Error("The MP4 container is truncated.");
    const size32 = data.getUint32(0);
    const type = String.fromCharCode(...[4, 5, 6, 7].map(index => data.getUint8(index)));
    const headerSize = size32 === 1 ? 16 : 8;
    if (data.byteLength < headerSize) throw Error("The MP4 container is truncated.");
    const size = size32 === 1 ? Number(data.getBigUint64(8)) : size32 || file.size - offset;
    if (size < headerSize || size > file.size - offset) throw Error("The MP4 container is damaged or unsupported.");
    hasBrand ||= type === "ftyp" && size >= headerSize + 8;
    hasMovie ||= type === "moov" && size > headerSize;
    hasMedia ||= type === "mdat" && size > headerSize;
    offset += size;
  }
  if (offset !== file.size || !hasBrand || !hasMovie || !hasMedia)
    throw Error("The MP4 container is incomplete or unsupported.");
}

function mediaFailure(video) {
  switch (video.error?.code) {
    case 1: return Error("MP4 loading was interrupted.", { cause: "interrupted" });
    case 2: return Error("The browser could not read the local MP4.", { cause: "unreadable" });
    case 3: return Error("The browser could not decode this MP4. It may be damaged.");
    case 4: return Error("This MP4 codec or container is unsupported by this browser.");
    default: return Error("The browser could not load this MP4.");
  }
}

export function waitForVideo(video, event, start, { timeoutMs = INITIAL_LOAD_MS, ready = () => false } = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(Error("MP4 loading timed out. Keep this page visible and select a local copy.", { cause: "deadline" })), timeoutMs);
    function finish(error) {
      clearTimeout(timer);
      video.removeEventListener(event, onReady);
      video.removeEventListener("error", onError);
      if (error) reject(error);
      else resolve();
    }
    const onReady = () => finish();
    const onError = () => finish(mediaFailure(video));
    video.addEventListener(event, onReady);
    video.addEventListener("error", onError);
    try {
      start();
      if (video.error) onError();
      else if (ready()) onReady();
    } catch (error) {
      finish(error);
    }
  });
}

function releaseVideo(video, url) {
  try {
    video.remove();
    video.removeAttribute("src");
    video.load();
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Mount a non-interactive element while probing. Some mobile engines defer
// loading detached media. Recovery gets a fresh element and object URL.
export async function openLocalVideo(file, { frame = false, muted = true } = {}) {
  await checkMp4Container(file);
  for (const recovery of [false, true]) {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    try {
      video.playsInline = true;
      video.muted = muted;
      video.preload = frame || recovery ? "auto" : "metadata";
      video.setAttribute("aria-hidden", "true");
      video.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none";
      await waitForVideo(video, "loadedmetadata", () => {
        document.body.append(video);
        video.src = url;
        video.load();
      }, { timeoutMs: recovery ? RECOVERY_LOAD_MS : INITIAL_LOAD_MS, ready: () => video.readyState >= 1 });

      const { duration: durationSeconds, videoWidth: width, videoHeight: height } = video;
      if (!width || !height) throw Error("Choose an MP4 with a video track.");
      if (![durationSeconds, width, height].every(value => Number.isFinite(value) && value > 0))
        throw Error("Could not read valid duration and dimensions from this MP4.");

      if (frame && video.readyState < 2) {
        await waitForVideo(video, "loadeddata", () => {}, {
          timeoutMs: recovery ? RECOVERY_LOAD_MS : INITIAL_LOAD_MS,
          ready: () => video.readyState >= 2,
        });
      }
      return { video, metadata: { durationSeconds, width, height }, release: () => releaseVideo(video, url) };
    } catch (error) {
      releaseVideo(video, url);
      if (recovery || !["deadline", "interrupted", "unreadable"].includes(error.cause)) throw error;
    }
  }
}

export async function readVideoMetadata(file, options) {
  const media = await openLocalVideo(file, options);
  try {
    return media.metadata;
  } finally {
    media.release();
  }
}
