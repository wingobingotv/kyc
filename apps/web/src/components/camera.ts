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

interface Camera {
  video: RefObject<HTMLVideoElement | null>;
  state: CameraState;
  retry: () => void;
  take: () => Promise<Blob>;
}

/** Runs only while a photo is being taken, and is always switched off afterwards. */
export function useCamera(facing: Facing, on: boolean): Camera {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<CameraState>("starting");
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | undefined;
    let closed = false;
    const start = async (): Promise<void> => {
      stream = await openCamera(facing);
      if (closed || !video.current) return closeCamera(stream);
      // Another app or the system can take the camera away at any time.
      stream.getVideoTracks()[0]?.addEventListener("ended", () => { if (!closed) setState("missing"); });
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
      if (stream) closeCamera(stream);
      setState("starting");
    };
  }, [facing, on, round]);

  const take = useCallback(async (): Promise<Blob> => {
    const from = video.current;
    if (!from?.videoWidth) throw new Error("No picture");
    const canvas = document.createElement("canvas");
    canvas.width = from.videoWidth;
    canvas.height = from.videoHeight;
    canvas.getContext("2d")!.drawImage(from, 0, 0);
    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No picture"))), "image/jpeg", 0.92));
  }, []);
  const retry = useCallback(() => setRound((n) => n + 1), []);
  return { video, state, retry, take };
}
