"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import {
  detectIndianLanguage,
  getDetectedLanguageByCode,
  type DetectedLanguage,
  INDIAN_LOCALE_BY_CODE,
} from "@/lib/ai/detectLanguage";

// Minimal browser Web Speech API fallback typings for browsers without MediaRecorder
interface BrowserSpeechRecognitionAlternative {
  transcript: string;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  0: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
}

interface BrowserSpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export interface SpeechRecognitionHook {
  transcript: string;
  interimTranscript: string;
  isListening: boolean;
  isTranscribing: boolean;
  isSupported: boolean;
  error: string | null;
  detectedLanguage: DetectedLanguage;
  selectedLanguage: string;
  setSelectedLanguage: (lang: string) => void;
  startListening: () => void;
  stopListening: () => void;
  pauseListening: () => void;
  resetTranscript: () => void;
  setTranscript: React.Dispatch<React.SetStateAction<string>>;
}

export interface UseSpeechRecognitionOptions {
  language?: string; // "auto" or "hi", "mr", "en", "hi-IN", "mr-IN", etc.
  continuous?: boolean;
  autoAdapt?: boolean;
}

const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
];

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  return MIME_CANDIDATES.find((mime) => MediaRecorder.isTypeSupported(mime)) || "";
}

function resolveSpeechLocale(lang: string): string {
  if (!lang || lang === "auto") return "hi-IN";
  if (lang.includes("-")) return lang;
  return getDetectedLanguageByCode(lang).speechLang || "hi-IN";
}

function getBrowserSpeechConstructor(): (new () => BrowserSpeechRecognitionInstance) | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as Record<string, unknown>;
  const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
  return typeof Ctor === "function"
    ? (Ctor as new () => BrowserSpeechRecognitionInstance)
    : null;
}

/**
 * Multilingual voice intake hook backed by MediaRecorder + Groq Whisper (/api/transcribe),
 * with automatic fallback to browser Web Speech API when MediaRecorder is unavailable.
 */
export function useSpeechRecognition(
  options: UseSpeechRecognitionOptions = {}
): SpeechRecognitionHook {
  const { language = "auto", continuous = true } = options;

  const [transcript, setTranscript] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSupported, setIsSupported] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedLanguage, setSelectedLanguage] = useState<string>(language);
  const [detectedLanguage, setDetectedLanguage] = useState<DetectedLanguage>(
    language === "auto"
      ? INDIAN_LOCALE_BY_CODE.auto
      : getDetectedLanguageByCode(language)
  );

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const cancelledStartRef = useRef(false);
  const discardAudioRef = useRef(false);
  const startingRef = useRef(false);
  const recordingStartedAtRef = useRef<number>(0);
  const peakRmsRef = useRef<number>(0);
  const hasMeteredRef = useRef<boolean>(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const meterTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const browserRecognitionRef = useRef<BrowserSpeechRecognitionInstance | null>(null);

  const selectedLanguageRef = useRef(selectedLanguage);
  selectedLanguageRef.current = selectedLanguage;

  const hasMediaRecorder = useCallback(() => {
    return (
      typeof window !== "undefined" &&
      typeof MediaRecorder !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia)
    );
  }, []);

  useEffect(() => {
    setIsSupported(hasMediaRecorder() || Boolean(getBrowserSpeechConstructor()));
  }, [hasMediaRecorder]);

  useEffect(() => {
    if (selectedLanguage && selectedLanguage !== "auto") {
      setDetectedLanguage(getDetectedLanguageByCode(selectedLanguage));
    } else if (!transcript.trim()) {
      setDetectedLanguage(INDIAN_LOCALE_BY_CODE.auto);
    }
  }, [selectedLanguage, transcript]);

  const stopAudioMeter = useCallback(() => {
    if (meterTimerRef.current) {
      clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
  }, []);

  const stopMediaStream = useCallback(() => {
    stopAudioMeter();
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  }, [stopAudioMeter]);

  const uploadAudioToWhisper = useCallback(async (audioBlob: Blob) => {
    if (audioBlob.size < 100) {
      return;
    }

    setIsTranscribing(true);
    setError(null);

    try {
      const formData = new FormData();
      const extension = audioBlob.type.includes("mp4")
        ? "m4a"
        : audioBlob.type.includes("ogg")
        ? "ogg"
        : "webm";
      formData.append("file", audioBlob, `recording.${extension}`);
      formData.append("language", selectedLanguageRef.current || "auto");

      const res = await fetch("/api/transcribe", {
        method: "POST",
        body: formData,
      });

      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        data?: {
          text?: string;
          language?: string;
          detectedLanguage?: DetectedLanguage;
        };
      } | null;

      if (!res.ok || !json?.success) {
        setError(
          json?.error || "Voice transcription failed. Please try again or type your message."
        );
        return;
      }

      const text = (json.data?.text || "").trim();
      if (!text) {
        setError("No speech was detected in that recording. Please try speaking clearly.");
        return;
      }

      setTranscript((prev) => (prev ? `${prev.trim()} ${text}` : text));
      if (json.data?.detectedLanguage) {
        setDetectedLanguage(json.data.detectedLanguage);
      } else {
        setDetectedLanguage(detectIndianLanguage(text));
      }
    } catch {
      setError("Network error while transcribing audio. Please check your connection.");
    } finally {
      setIsTranscribing(false);
    }
  }, []);

  const startBrowserFallback = useCallback(() => {
    const SpeechCtor = getBrowserSpeechConstructor();
    if (!SpeechCtor) {
      setIsSupported(false);
      setError("Voice input is not supported in this browser. Please type your complaint.");
      return;
    }

    const recognition = new SpeechCtor();
    recognition.continuous = continuous;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.lang = resolveSpeechLocale(selectedLanguageRef.current);

    recognition.onstart = () => {
      setIsListening(true);
      setError(null);
    };

    recognition.onresult = (event) => {
      let interim = "";
      let finalChunk = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const part = res[0]?.transcript || "";
        if (res.isFinal) {
          finalChunk += `${part} `;
        } else {
          interim += part;
        }
      }

      if (finalChunk.trim()) {
        const cleaned = finalChunk.trim();
        setTranscript((prev) => (prev ? `${prev.trim()} ${cleaned}` : cleaned));
        setDetectedLanguage(detectIndianLanguage(cleaned));
      }
      setInterimTranscript(interim.trim());
    };

    recognition.onerror = (event) => {
      if (event.error === "aborted" || event.error === "no-speech") return;
      setError(
        event.error === "not-allowed"
          ? "Microphone access was denied. Please allow microphone permission."
          : `Speech recognition error: ${event.error}`
      );
      setIsListening(false);
    };

    recognition.onend = () => {
      setIsListening(false);
      setInterimTranscript("");
    };

    browserRecognitionRef.current = recognition;
    recognition.start();
  }, [continuous]);

  const startListening = useCallback(() => {
    if (isListening || isTranscribing || startingRef.current) return;
    setError(null);
    setInterimTranscript("");
    cancelledStartRef.current = false;
    discardAudioRef.current = false;

    if (!hasMediaRecorder()) {
      startBrowserFallback();
      return;
    }

    startingRef.current = true;
    void (async () => {
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        }
        if (cancelledStartRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        const mimeType = pickSupportedMimeType();
        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);

        mediaStreamRef.current = stream;
        mediaRecorderRef.current = recorder;
        audioChunksRef.current = [];
        peakRmsRef.current = 0;
        hasMeteredRef.current = false;

        try {
          const win = window as unknown as {
            AudioContext?: typeof AudioContext;
            webkitAudioContext?: typeof AudioContext;
          };
          const AudioCtx = win.AudioContext || win.webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 1024;
            source.connect(analyser);
            const sampleBuf = new Float32Array(analyser.fftSize);
            audioContextRef.current = ctx;
            hasMeteredRef.current = true;
            meterTimerRef.current = setInterval(() => {
              analyser.getFloatTimeDomainData(sampleBuf);
              let sumSq = 0;
              for (let i = 0; i < sampleBuf.length; i++) {
                const v = sampleBuf[i];
                sumSq += v * v;
              }
              const rms = Math.sqrt(sumSq / sampleBuf.length);
              if (rms > peakRmsRef.current) {
                peakRmsRef.current = rms;
              }
            }, 80);
          }
        } catch {
          hasMeteredRef.current = false;
        }

        recorder.ondataavailable = (event: BlobEvent) => {
          if (event.data && event.data.size > 0) {
            audioChunksRef.current.push(event.data);
          }
        };

        recorder.onerror = () => {
          setError("Microphone recording error. Please try again.");
          setIsListening(false);
          stopMediaStream();
        };

        recorder.onstop = () => {
          const durationMs = Date.now() - recordingStartedAtRef.current;
          const peakRms = peakRmsRef.current;
          const metered = hasMeteredRef.current;

          setIsListening(false);
          stopMediaStream();
          const chunks = audioChunksRef.current;
          audioChunksRef.current = [];
          mediaRecorderRef.current = null;

          if (discardAudioRef.current) {
            discardAudioRef.current = false;
            return;
          }

          const blobType = recorder.mimeType || mimeType || "audio/webm";
          const audioBlob = new Blob(chunks, { type: blobType });
          if (durationMs < 350 || audioBlob.size < 800 || (metered && peakRms < 0.004)) {
            setError(
              "No clear voice detected. Please check your microphone and speak clearly."
            );
            return;
          }
          void uploadAudioToWhisper(audioBlob);
        };

        recordingStartedAtRef.current = Date.now();
        recorder.start(250);
        setIsListening(true);
      } catch (err) {
        const domErr = err as { name?: string };
        if (domErr?.name === "NotAllowedError" || domErr?.name === "PermissionDeniedError") {
          setError("Microphone access denied. Please allow mic permission in your browser.");
        } else if (domErr?.name === "NotFoundError") {
          setError("No microphone found on this device.");
        } else {
          setError("Could not start microphone recording. Please try typing your message.");
        }
        setIsListening(false);
        stopMediaStream();
      } finally {
        startingRef.current = false;
      }
    })();
  }, [
    isListening,
    isTranscribing,
    hasMediaRecorder,
    startBrowserFallback,
    stopMediaStream,
    uploadAudioToWhisper,
  ]);

  const stopListening = useCallback(() => {
    cancelledStartRef.current = true;

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    } else {
      stopMediaStream();
      setIsListening(false);
    }

    if (browserRecognitionRef.current) {
      try {
        browserRecognitionRef.current.stop();
      } catch {
        // ignore already stopped
      }
      browserRecognitionRef.current = null;
    }
    setInterimTranscript("");
  }, [stopMediaStream]);

  const pauseListening = useCallback(() => {
    stopListening();
  }, [stopListening]);

  const resetTranscript = useCallback(() => {
    setTranscript("");
    setInterimTranscript("");
    setError(null);
    if (selectedLanguageRef.current === "auto") {
      setDetectedLanguage(INDIAN_LOCALE_BY_CODE.auto);
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelledStartRef.current = true;
      discardAudioRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      stopMediaStream();
      if (browserRecognitionRef.current) {
        try {
          browserRecognitionRef.current.abort();
        } catch {
          // ignore
        }
      }
    };
  }, [stopMediaStream]);

  return {
    transcript,
    interimTranscript,
    isListening,
    isTranscribing,
    isSupported,
    error,
    detectedLanguage,
    selectedLanguage,
    setSelectedLanguage,
    startListening,
    stopListening,
    pauseListening,
    resetTranscript,
    setTranscript,
  };
}
