"use client";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  detectIndianLanguage,
  getDetectedLanguageByCode,
  DetectedLanguage,
  INDIAN_LOCALE_BY_CODE,
} from "@/lib/ai/detectLanguage";

interface ISpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface ISpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: ISpeechRecognitionAlternative;
}

interface ISpeechRecognitionResultList {
  readonly length: number;
  [index: number]: ISpeechRecognitionResult;
}

interface ISpeechRecognitionEvent extends Event {
  readonly resultIndex: number;
  readonly results: ISpeechRecognitionResultList;
}

interface ISpeechRecognitionErrorEvent extends Event {
  readonly error: string;
  readonly message: string;
}

interface ISpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: ISpeechRecognitionEvent) => void) | null;
  onerror: ((event: ISpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructor = new () => ISpeechRecognition;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

export interface SpeechRecognitionHook {
  transcript: string;
  interimTranscript: string;
  isListening: boolean;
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
  language?: string; // 'auto' or 'hi-IN', 'mr-IN', 'en-IN', 'ta-IN', etc.
  continuous?: boolean;
  autoAdapt?: boolean;
}

const INDIAN_SPEECH_LANGS = new Set([
  "en-IN",
  "hi-IN",
  "mr-IN",
  "ta-IN",
  "te-IN",
  "kn-IN",
  "ml-IN",
  "bn-IN",
  "gu-IN",
  "pa-IN",
  "or-IN",
  "ur-IN",
]);

function resolveInitialSpeechLang(lang: string): string {
  if (lang && lang !== "auto") return lang;
  if (typeof navigator !== "undefined" && navigator.language) {
    if (INDIAN_SPEECH_LANGS.has(navigator.language)) {
      return navigator.language;
    }
    const prefix = navigator.language.split("-")[0];
    if (prefix === "hi") return "hi-IN";
    if (prefix === "mr") return "mr-IN";
    if (prefix === "ta") return "ta-IN";
    if (prefix === "te") return "te-IN";
    if (prefix === "bn") return "bn-IN";
    if (prefix === "gu") return "gu-IN";
    if (prefix === "kn") return "kn-IN";
    if (prefix === "ml") return "ml-IN";
    if (prefix === "pa") return "pa-IN";
    if (prefix === "ur") return "ur-IN";
  }
  return "en-IN";
}

export function useSpeechRecognition(
  options: UseSpeechRecognitionOptions = {}
): SpeechRecognitionHook {
  const {
    language: initialLanguage = "auto",
    continuous = true,
    autoAdapt = true,
  } = options;

  const [selectedLanguage, setSelectedLanguageState] = useState<string>(initialLanguage);
  const [transcript, setTranscript] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [isListening, setIsListening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recognitionRef = useRef<ISpeechRecognition | null>(null);
  const shouldRestartRef = useRef(false);
  const isStartingRef = useRef(false);
  const activeLangRef = useRef<string>("en-IN");
  const selectedLangRef = useRef<string>(initialLanguage);

  const isSupported =
    typeof window !== "undefined" &&
    ("SpeechRecognition" in window || "webkitSpeechRecognition" in window);

  // Compute live detected language from combined speech buffer
  const detectedLanguage = useMemo(() => {
    const combined = `${transcript} ${interimTranscript}`.trim();
    if (!combined) {
      if (selectedLanguage && selectedLanguage !== "auto") {
        return getDetectedLanguageByCode(selectedLanguage);
      }
      return INDIAN_LOCALE_BY_CODE.auto;
    }
    return detectIndianLanguage(combined);
  }, [transcript, interimTranscript, selectedLanguage]);

  // Keep ref synchronized
  useEffect(() => {
    selectedLangRef.current = selectedLanguage;
  }, [selectedLanguage]);

  // Safely stop existing recognition
  const safeStop = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // Ignore stop error
      }
      recognitionRef.current = null;
    }
  }, []);

  // Create and configure a SpeechRecognition instance
  const setupRecognition = useCallback(
    (targetLang: string) => {
      if (!isSupported) return null;
      const SpeechRecognitionCtor =
        window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRecognitionCtor) return null;

      const recognition = new SpeechRecognitionCtor();
      recognition.lang = targetLang;
      recognition.continuous = continuous;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      activeLangRef.current = targetLang;

      recognition.onresult = (event: ISpeechRecognitionEvent) => {
        let interim = "";
        let finalChunk = "";

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (result.isFinal) {
            finalChunk += result[0].transcript + " ";
          } else {
            interim += result[0].transcript;
          }
        }

        if (finalChunk) {
          setTranscript((prev) => prev + finalChunk);
        }
        setInterimTranscript(interim);

        // Auto-adaptation: if in 'auto' mode and an Indian language is strongly detected
        if (autoAdapt && selectedLangRef.current === "auto") {
          const sample = (finalChunk || interim).trim();
          if (sample) {
            const detected = detectIndianLanguage(sample);
            if (
              detected.code !== "auto" &&
              detected.code !== "en" &&
              detected.speechLang &&
              detected.speechLang !== activeLangRef.current &&
              (detected.confidence ?? 0) >= 0.8
            ) {
              // Seamlessly adapt speech recognizer locale without clearing transcript
              activeLangRef.current = detected.speechLang;
              if (recognitionRef.current && shouldRestartRef.current) {
                try {
                  recognitionRef.current.stop();
                } catch {
                  // Handled in onend
                }
              }
            }
          }
        }
      };

      recognition.onerror = (event: ISpeechRecognitionErrorEvent) => {
        switch (event.error) {
          case "not-allowed":
            setError(
              "Microphone permission denied. Please allow microphone access in your browser settings."
            );
            shouldRestartRef.current = false;
            setIsListening(false);
            break;
          case "no-speech":
            // Normal silence interval, keep listening
            break;
          case "network":
            setError("Network issue. Voice recognition requires an active internet connection.");
            break;
          case "aborted":
            break;
          default:
            console.warn("[Speech] Notice:", event.error);
        }
      };

      recognition.onend = () => {
        setInterimTranscript("");
        isStartingRef.current = false;

        if (shouldRestartRef.current) {
          try {
            // Determine language for restart
            let target = activeLangRef.current;
            if (selectedLangRef.current !== "auto") {
              target = selectedLangRef.current;
            }
            const nextInstance = setupRecognition(target);
            if (nextInstance) {
              nextInstance.start();
              recognitionRef.current = nextInstance;
              setIsListening(true);
            } else {
              setIsListening(false);
            }
          } catch {
            setIsListening(false);
          }
        } else {
          setIsListening(false);
        }
      };

      return recognition;
    },
    [isSupported, continuous, autoAdapt]
  );

  const startListening = useCallback(() => {
    if (!isSupported) {
      setError(
        "Voice works best in Chrome or Edge. You can still type your statement."
      );
      return;
    }

    setError(null);
    shouldRestartRef.current = true;

    // Clean up any stale session
    safeStop();

    const targetLang =
      selectedLangRef.current !== "auto"
        ? selectedLangRef.current
        : resolveInitialSpeechLang(selectedLangRef.current);

    const recognition = setupRecognition(targetLang);
    if (!recognition) return;

    try {
      isStartingRef.current = true;
      recognition.start();
      recognitionRef.current = recognition;
      setIsListening(true);
    } catch (e) {
      console.warn("[Speech] Start warning:", e);
      setIsListening(false);
      isStartingRef.current = false;
    }
  }, [isSupported, safeStop, setupRecognition]);

  const stopListening = useCallback(() => {
    shouldRestartRef.current = false;
    isStartingRef.current = false;
    safeStop();
    setIsListening(false);
    setInterimTranscript("");
  }, [safeStop]);

  const pauseListening = useCallback(() => {
    shouldRestartRef.current = false;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }
    setIsListening(false);
  }, []);

  const resetTranscript = useCallback(() => {
    setTranscript("");
    setInterimTranscript("");
  }, []);

  // Seamlessly update language and re-bind if currently active
  const setSelectedLanguage = useCallback(
    (newLang: string) => {
      setSelectedLanguageState(newLang);
      selectedLangRef.current = newLang;

      if (newLang !== "auto") {
        activeLangRef.current = newLang;
      }

      if (isListening && recognitionRef.current) {
        shouldRestartRef.current = true;
        try {
          recognitionRef.current.stop();
        } catch {
          // Handled in onend
        }
      }
    },
    [isListening]
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      shouldRestartRef.current = false;
      safeStop();
    };
  }, [safeStop]);

  return {
    transcript,
    interimTranscript,
    isListening,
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
