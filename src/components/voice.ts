"use client";

import { OFFLINE } from "./api";
import { userMessage } from "./user-copy";
import { useEffect, useRef, useState } from "react";

const MAX_MS = 30_000;

/** Records from the microphone and returns the transcript. Tap to start, tap to stop. */
export function useDictation(onText: (text: string) => void, onError: (message: string) => void) {
  const [state, setState] = useState<"idle" | "recording" | "transcribing">("idle");
  const recorder = useRef<MediaRecorder | null>(null);
  const callbacks = useRef({ onText, onError });
  useEffect(() => {
    callbacks.current = { onText, onError };
  });
  useEffect(() => () => recorder.current?.stream.getTracks().forEach((t) => t.stop()), []);

  async function start() {
    if (!navigator.mediaDevices || typeof MediaRecorder === "undefined") return onError("This browser can't record audio. Please type instead.");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return onError("Genie can't hear you yet. Allow the microphone for this site, or type instead.");
    }
    const rec = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    const limit = setTimeout(() => rec.state === "recording" && rec.stop(), MAX_MS);
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = async () => {
      clearTimeout(limit);
      stream.getTracks().forEach((t) => t.stop());
      setState("transcribing");
      try {
        const type = rec.mimeType || "audio/webm";
        const form = new FormData();
        form.set("audio", new File(chunks, type.includes("mp4") ? "speech.mp4" : "speech.webm", { type }));
        const res = await fetch("/api/voice", { method: "POST", body: form }).catch(() => {
          throw new Error(OFFLINE);
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error((data?.error && userMessage(data.error)) ?? data?.error?.message ?? "Voice didn't work. Please type instead.");
        if (data.text) callbacks.current.onText(data.text);
        else callbacks.current.onError("Genie didn't hear anything. Try again a little closer to the microphone.");
      } catch (e) {
        callbacks.current.onError((e as Error).message);
      }
      setState("idle");
    };
    recorder.current = rec;
    rec.start();
    setState("recording");
  }

  return { state, toggle: () => (state === "recording" ? recorder.current?.stop() : state === "idle" ? void start() : undefined) };
}

/** Reads text aloud with the browser's own voice: no quota, no audio leaves the device. */
export function speak(markdown: string) {
  if (typeof speechSynthesis === "undefined") return;
  speechSynthesis.cancel();
  const text = markdown
    .replace(/[*_`#]/g, "")
    .replace(/₹\s?([\d,]+)/g, "$1 rupees")
    .replace(/×/g, " times ")
    .replace(/\p{Extended_Pictographic}/gu, "");
  const u = new SpeechSynthesisUtterance(text);
  u.lang = /[\u0900-\u097F]/.test(text) ? "hi-IN" : "en-IN";
  const voice = speechSynthesis.getVoices().find((v) => v.lang.replace("_", "-") === u.lang);
  if (voice) u.voice = voice;
  speechSynthesis.speak(u);
}
export const stopSpeaking = () => typeof speechSynthesis !== "undefined" && speechSynthesis.cancel();
