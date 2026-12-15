export interface Shot {
  mediaType: "image/jpeg" | "image/png";
  data: string; // base64, no data: prefix
}

const MAX_EDGE = 1568;

/**
 * Grab the screen. In the desktop app this calls the native capture command;
 * in a plain browser it falls back to the screen-share picker.
 */
export async function captureScreen(): Promise<Shot> {
  if ("__TAURI_INTERNALS__" in window) {
    const { invoke } = await import("@tauri-apps/api/core");
    const data = await invoke<string>("capture_screen");
    return { mediaType: "image/jpeg", data };
  }
  return captureViaBrowser();
}

async function captureViaBrowser(): Promise<Shot> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  try {
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await new Promise((r) => setTimeout(r, 150));
    const scale = Math.min(1, MAX_EDGE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.8);
    return { mediaType: "image/jpeg", data: url.split(",")[1] };
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}
