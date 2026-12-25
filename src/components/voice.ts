"use client";

import { OFFLINE } from "./api";
import { userMessage } from "./user-copy";
import { endOfSpeech, type Heard } from "./end-of-speech";
import { useEffect, useRef, useState } from "react";

const MAX_MS = 30_000;
const NOTHING_HEARD = "Genie didn't hear anything. Try again a little closer to the microphone.";

/**
 * Follows the loudness of a recording and says when to stop. Nothing is sent anywhere: the
 * browser measures it. Returns a function that ends the watch. Without Web Audio, or if it hears
 * pure silence (a muted or blocked input), it never calls back, and the tap and the time limit still work.
 */
function watchForSilence(audio: AudioContext | null, stream: MediaStream, onEnd: (heard: Exclude<Heard, "listening">) => void) {
  if (!audio) return () => {};
  const meter = audio.createAnalyser();
  audio.createMediaStreamSource(stream).connect(meter);
  const samples = new Float32Array(meter.fftSize);
  const listen = endOfSpeech();
  let alive = false;
  const timer = setInterval(() => {
    meter.getFloatTimeDomainData(samples);
    const level = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
    alive ||= level > 0;
    if (!alive) return;
    const heard = listen(performance.now(), level);
    if (heard !== "listening") onEnd(heard);
  }, 50);
  return () => clearInterval(timer);
}

/** Records from the microphone and returns the transcript. Tap to start. It stops when the user stops speaking, or on a second tap. */
export function useDictation(onText: (text: string) => void, onError: (message: string) => void) {
  const [state, setState] = useState<"idle" | "recording" | "transcribing">("idle");
  const recorder = useRef<MediaRecorder | null>(null);
  const callbacks = useRef({ onText, onError });
  useEffect(() => {
    callbacks.current = { onText, onError };
  });
  const starting = useRef(false);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true; // the page closed: end the recording and don't send it
      if (recorder.current?.state === "recording") recorder.current.stop();
    };
  }, []);

  async function start() {
    if (!navigator.mediaDevices || typeof MediaRecorder === "undefined") return onError("This browser can't record audio. Please type instead.");
    if (starting.current) return; // still asking for permission
    starting.current = true;
    // Made before the wait, while the tap still counts: Safari keeps it paused otherwise.
    const audio = typeof AudioContext === "undefined" ? null : new AudioContext();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      void audio?.close();
      return onError("Genie can't hear you yet. Allow the microphone for this site, or type instead.");
    } finally {
      starting.current = false;
    }
    if (gone.current) {
      void audio?.close();
      return stream.getTracks().forEach((t) => t.stop());
    }
    const rec = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    const limit = setTimeout(() => rec.state === "recording" && rec.stop(), MAX_MS);
    let nothing = false;
    const unwatch = watchForSilence(audio, stream, (heard) => {
      nothing = heard === "nothing";
      if (rec.state === "recording") rec.stop();
    });
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = async () => {
      clearTimeout(limit);
      unwatch();
      void audio?.close();
      stream.getTracks().forEach((t) => t.stop());
      if (gone.current) return;
      if (nothing) {
        // Not sent: speech-to-text tends to invent words for silence.
        setState("idle");
        return callbacks.current.onError(NOTHING_HEARD);
      }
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
        else callbacks.current.onError(NOTHING_HEARD);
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
