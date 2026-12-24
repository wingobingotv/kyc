"use client";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

export type Facing = "environment" | "user";
export type CameraState = "starting" | "ready" | "blocked" | "missing";

/** The server refuses anything smaller (QUALITY in the API), so a weaker camera is better known before the first photo. */
const MIN_LONG_SIDE = 900;
const MIN_SHORT_SIDE = 540;
export const sharpEnough = (width: number, height: number): boolean => Math.max(width, height) >= MIN_LONG_SIDE && Math.min(width, height) >= MIN_SHORT_SIDE;

/** Browsers offer no camera at all on a page that is not https, hence the check. */
export async function openCamera(facing: Facing): Promise<MediaStream> {
  if (!navigator.mediaDevices) throw new Error("No camera");
  return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 2560 }, height: { ideal: 1440 } } });
}
export const refusal = (err: unknown): "blocked" | "missing" => (err instanceof DOMException && err.name === "NotAllowedError" ? "blocked" : "missing");
export const closeCamera = (stream: MediaStream): void => stream.getTracks().forEach((track) => track.stop());

/** Ten pictures, five across and two down, as the engine reads them. Each is the middle of the picture, where the oval is. */
const [ACROSS, DOWN, CELL_WIDTH, CELL_HEIGHT] = [5, 2, 360, 480];
export async function filmSheet(from: HTMLVideoElement, ms: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = ACROSS * CELL_WIDTH;
  canvas.height = DOWN * CELL_HEIGHT;
  const context = canvas.getContext("2d")!;
  const count = ACROSS * DOWN;
  for (let i = 0; i < count; i++) {
    if (i) await new Promise((done) => setTimeout(done, ms / (count - 1)));
    const { videoWidth: w, videoHeight: h } = from;
    if (!w) throw new Error("No picture");
    const width = Math.min(w, (h * CELL_WIDTH) / CELL_HEIGHT);
    const height = (width * CELL_HEIGHT) / CELL_WIDTH;
    context.drawImage(from, (w - width) / 2, (h - height) / 2, width, height, (i % ACROSS) * CELL_WIDTH, Math.floor(i / ACROSS) * CELL_HEIGHT, CELL_WIDTH, CELL_HEIGHT);
  }
  return toJpeg(canvas, 0.88);
}
const toJpeg = (canvas: HTMLCanvasElement, quality: number): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No picture"))), "image/jpeg", quality));

/** Small, because it is sent as one file: about 3 MB for half a minute. `voice` is the open microphone of a call. */
export async function openForSpeech(voice: MediaStreamTrack | null): Promise<MediaStream> {
  if (!navigator.mediaDevices || !window.MediaRecorder) throw new Error("No camera");
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: voice ? false : { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: { facingMode: { ideal: "user" }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } },
  }).catch((err: unknown) => {
    voice?.stop();
    throw err;
  });
  if (voice) stream.addTrack(voice);
  return stream;
}
const TYPES = ["video/webm;codecs=vp8,opus", "video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/webm", "video/mp4"];
/** Films until `stop` is called. */
export function record(stream: MediaStream): { stop: () => void; film: Promise<Blob> } {
  const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 900_000, audioBitsPerSecond: 64_000 });
  const parts: Blob[] = [];
  const film = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    recorder.onstop = () => resolve(new Blob(parts, { type: recorder.mimeType.split(";")[0]! }));
    recorder.onerror = () => reject(new Error("Recording failed"));
  });
  recorder.start(1000);
  return { stop: () => { if (recorder.state !== "inactive") recorder.stop(); }, film };
}

interface Camera {
  stream: RefObject<MediaStream | null>;
  video: RefObject<HTMLVideoElement | null>;
  state: CameraState;
  retry: () => void;
  take: () => Promise<Blob>;
}

const OPEN = { environment: () => openCamera("environment"), user: () => openCamera("user") };
/** Runs only while it is needed, and is always switched off afterwards. `open` must stay the same function between renders. */
export function useCamera(facing: Facing, on: boolean, open: () => Promise<MediaStream> = OPEN[facing]): Camera {
  const live = useRef<MediaStream | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<CameraState>("starting");
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | undefined;
    let closed = false;
    const start = async (): Promise<void> => {
      stream = await open();
      if (closed || !video.current) return closeCamera(stream);
      // Another app or the system can take the camera away at any time.
      stream.getVideoTracks()[0]?.addEventListener("ended", () => { if (!closed) setState("missing"); });
      live.current = stream;
      video.current.srcObject = stream;
      await video.current.play();
      if (!closed) setState("ready");
    };
    start().catch((err: unknown) => {
      if (stream) closeCamera(stream);
      if (!closed) setState(refusal(err));
    });
    return () => {
      closed = true;
      live.current = null;
      if (stream) closeCamera(stream);
      setState("starting");
    };
  }, [open, on, round]);

  const take = useCallback(async (): Promise<Blob> => {
    const from = video.current;
    if (!from?.videoWidth) throw new Error("No picture");
    const canvas = document.createElement("canvas");
    canvas.width = from.videoWidth;
    canvas.height = from.videoHeight;
    canvas.getContext("2d")!.drawImage(from, 0, 0);
    return toJpeg(canvas, 0.92);
  }, []);
  const retry = useCallback(() => setRound((n) => n + 1), []);
  return { stream: live, video, state, retry, take };
}
