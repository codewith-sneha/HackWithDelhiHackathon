import { useState, useRef, useEffect, useCallback } from "react";
import {
  X,
  Loader2,
  Send,
  Mic,
  MicOff,
  Video,
  VideoOff,
  Brain,
  ChevronRight,
  Volume2,
  Download,
  PhoneOff,
  Clock,
  Activity,
} from "lucide-react";
import {
  interviewStart,
  interviewRespond,
  interviewFinish,
} from "../services/api";

const DEEPGRAM_API_KEY = import.meta.env.VITE_DEEPGRAM_API_KEY || "";
const FILLER_REGEX =
  /\b(um|uh|uhh|umm|like|you know|basically|actually|literally)\b/gi;

function countFillers(text) {
  return (text.match(FILLER_REGEX) || []).length;
}

function countWords(text) {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

// ── Hybrid Speech-to-Text (Deepgram if key set, else free browser Web Speech API) ──
function useSpeechToText(onTranscript) {
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState(null);
  const recognitionRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const socketRef = useRef(null);
  const streamRef = useRef(null);

  const stopRecording = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {}
    try {
      if (mediaRecorderRef.current?.state !== "inactive") {
        mediaRecorderRef.current?.stop();
      }
    } catch {}
    try {
      socketRef.current?.close();
    } catch {}
    streamRef.current?.getTracks().forEach((t) => t.stop());
    recognitionRef.current = null;
    mediaRecorderRef.current = null;
    socketRef.current = null;
    streamRef.current = null;
    setRecording(false);
  }, []);

  const startRecording = useCallback(async () => {
    setError(null);

    // Path 1: Deepgram WebSocket if key is configured
    if (DEEPGRAM_API_KEY) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamRef.current = stream;
        const socket = new WebSocket(
          "wss://api.deepgram.com/v1/listen?model=nova-2&language=en&smart_format=true",
          ["token", DEEPGRAM_API_KEY],
        );
        socketRef.current = socket;

        socket.onopen = () => {
          const mediaRecorder = new MediaRecorder(stream, {
            mimeType: "audio/webm",
          });
          mediaRecorderRef.current = mediaRecorder;
          mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0 && socket.readyState === WebSocket.OPEN) {
              socket.send(e.data);
            }
          };
          mediaRecorder.start(250);
          setRecording(true);
        };

        socket.onmessage = (e) => {
          try {
            const data = JSON.parse(e.data);
            const transcript = data?.channel?.alternatives?.[0]?.transcript;
            if (transcript && data.is_final) onTranscript(transcript);
          } catch {}
        };

        socket.onerror = () => setError("Deepgram error. Try typing instead.");
        socket.onclose = () => {
          streamRef.current?.getTracks().forEach((t) => t.stop());
          setRecording(false);
        };
        return;
      } catch {
        setError("Microphone access denied.");
        return;
      }
    }

    // Path 2: Free Browser Web Speech API fallback (no API key needed)
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError(
        "Browser speech recognition unavailable. Please type your answer.",
      );
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = "en-US";
      recognition.continuous = true;
      recognition.interimResults = false;

      recognition.onstart = () => setRecording(true);
      recognition.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) {
            const text = event.results[i][0].transcript.trim();
            if (text) onTranscript(text);
          }
        }
      };
      recognition.onerror = (e) => {
        if (e.error !== "no-speech") {
          setError(`Mic error (${e.error}). You can type your answer below.`);
        }
        setRecording(false);
      };
      recognition.onend = () => setRecording(false);

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setError("Could not start microphone. Please type your answer.");
      setRecording(false);
    }
  }, [onTranscript]);

  return { recording, error, startRecording, stopRecording };
}

// ── Text-to-Speech with Chrome GC Fix ─────────────────────────────────────────
function speakText(text, onStart, onEnd) {
  if (typeof window === "undefined" || !window.speechSynthesis || !text) {
    onEnd?.();
    return;
  }
  if (text.startsWith("⚠️")) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 0.95;
  utterance.pitch = 1;
  utterance.onstart = () => onStart?.();
  utterance.onend = () => {
    window.__activeUtterance = null;
    onEnd?.();
  };
  utterance.onerror = () => {
    window.__activeUtterance = null;
    onEnd?.();
  };
  window.__activeUtterance = utterance;
  window.speechSynthesis.speak(utterance);
}

function stopSpeaking() {
  if (typeof window !== "undefined" && window.speechSynthesis) {
    window.speechSynthesis.cancel();
    window.__activeUtterance = null;
  }
}

// ── Scorecard UI (with Video Playback + Delivery Metrics) ─────────────────────
const ScoreBar = ({ label, value = 0 }) => (
  <div className="mb-3">
    <div className="flex justify-between text-xs mb-1">
      <span className="text-gray-600 dark:text-gray-400 font-medium">
        {label}
      </span>
      <span className="font-bold text-gray-800 dark:text-gray-100">
        {value}/100
      </span>
    </div>
    <div className="h-2 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
      <div
        className={`h-full rounded-full transition-all duration-700 ${
          value >= 75
            ? "bg-green-500"
            : value >= 50
              ? "bg-yellow-500"
              : "bg-red-400"
        }`}
        style={{ width: `${value}%` }}
      />
    </div>
  </div>
);

const Scorecard = ({ scorecard, recordingUrl, onClose, onRetry }) => {
  const m = scorecard.delivery_metrics;
  return (
    <div className="flex flex-col h-full overflow-y-auto px-6 py-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Left Column: Overall Score + Video Replay */}
        <div className="flex flex-col">
          <div className="flex flex-col items-center mb-5">
            <div
              className={`w-24 h-24 rounded-full flex flex-col items-center justify-center border-4 ${
                scorecard.overall_score >= 75
                  ? "border-green-500 bg-green-50 dark:bg-green-900/20"
                  : scorecard.overall_score >= 50
                    ? "border-yellow-500 bg-yellow-50 dark:bg-yellow-900/20"
                    : "border-red-400 bg-red-50 dark:bg-red-900/20"
              }`}
            >
              <span className="text-3xl font-bold text-gray-900 dark:text-white">
                {scorecard.overall_score}
              </span>
              <span className="text-xs text-gray-500 dark:text-gray-400">
                / 100
              </span>
            </div>
            <p className="mt-3 text-sm text-gray-600 dark:text-gray-300 text-center leading-relaxed">
              {scorecard.summary}
            </p>
          </div>

          {m && (
            <div className="grid grid-cols-3 gap-2 mb-4">
              <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-3 text-center">
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  Pace
                </p>
                <p className="text-sm font-bold text-gray-900 dark:text-white">
                  {m.avg_wpm} WPM
                </p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-3 text-center">
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  Fillers
                </p>
                <p className="text-sm font-bold text-gray-900 dark:text-white">
                  {m.total_filler_words}
                </p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-3 text-center">
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  Avg Time
                </p>
                <p className="text-sm font-bold text-gray-900 dark:text-white">
                  {m.avg_response_seconds}s
                </p>
              </div>
            </div>
          )}

          {scorecard.delivery_feedback && (
            <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-xl p-3 mb-4">
              <p className="text-xs font-semibold text-blue-700 dark:text-blue-300 mb-1">
                🎙️ Delivery Feedback
              </p>
              <p className="text-xs text-gray-700 dark:text-gray-300">
                {scorecard.delivery_feedback}
              </p>
            </div>
          )}

          {recordingUrl && (
            <div className="bg-gray-900 rounded-xl p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-gray-200">
                  🎥 Your Interview Recording
                </span>
                <a
                  href={recordingUrl}
                  download="mock-interview.webm"
                  className="flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
                >
                  <Download size={12} /> Download
                </a>
              </div>
              <video
                src={recordingUrl}
                controls
                className="w-full rounded-lg max-h-44 bg-black"
              />
            </div>
          )}
        </div>

        {/* Right Column: Detailed Rubric */}
        <div className="flex flex-col">
          <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-4 mb-4">
            <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-3">
              Scores
            </p>
            <ScoreBar
              label="Technical Knowledge"
              value={scorecard.technical_knowledge}
            />
            <ScoreBar label="Communication" value={scorecard.communication} />
            <ScoreBar
              label="Problem Solving"
              value={scorecard.problem_solving}
            />
            <ScoreBar
              label="Answer Structure"
              value={scorecard.answer_structure}
            />
          </div>

          <div className="mb-3">
            <p className="text-xs font-semibold text-green-700 dark:text-green-400 uppercase tracking-wide mb-1.5">
              ✅ Strengths
            </p>
            <ul className="space-y-1">
              {(scorecard.strengths || []).map((s, i) => (
                <li
                  key={i}
                  className="text-xs text-gray-700 dark:text-gray-300 flex gap-2"
                >
                  <span className="text-green-500 shrink-0">•</span>
                  <span>{s}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mb-3">
            <p className="text-xs font-semibold text-orange-600 dark:text-orange-400 uppercase tracking-wide mb-1.5">
              ⚠️ Areas to Improve
            </p>
            <ul className="space-y-1">
              {(scorecard.improvements || []).map((s, i) => (
                <li
                  key={i}
                  className="text-xs text-gray-700 dark:text-gray-300 flex gap-2"
                >
                  <span className="text-orange-400 shrink-0">•</span>
                  <span>{s}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mb-4">
            <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wide mb-1.5">
              📚 Prep Recommendations
            </p>
            <ul className="space-y-1">
              {(scorecard.recommendations || []).map((s, i) => (
                <li
                  key={i}
                  className="text-xs text-gray-700 dark:text-gray-300 flex gap-2"
                >
                  <span className="text-blue-400 shrink-0">→</span>
                  <span>{s}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <div className="flex gap-3 mt-auto pt-4 border-t border-gray-200 dark:border-gray-800">
        <button
          onClick={onRetry}
          className="flex-1 py-2.5 border border-blue-600 text-blue-600 dark:text-blue-400 dark:border-blue-500 rounded-xl text-sm font-semibold hover:bg-blue-50 dark:hover:bg-blue-900/20 transition"
        >
          New Interview
        </button>
        <button
          onClick={onClose}
          className="flex-1 py-2.5 bg-blue-600 text-white rounded-xl text-sm font-semibold hover:bg-blue-700 transition"
        >
          Close
        </button>
      </div>
    </div>
  );
};

// ── Setup Screen (Synced with Watched Lecture) ────────────────────────────────
const SetupScreen = ({ onStart, loading, lectureTitle, videoId, pauseTime }) => {
  const [config, setConfig] = useState({
    course: lectureTitle || "Photosynthesis & Cellular Processes",
    skill_level: "intermediate",
    interview_type: "mixed",
    num_questions: 5,
    candidate_name: "",
    video_id: videoId || null,
    pause_time: pauseTime ?? null,
  });

  const set = (k, v) => setConfig((c) => ({ ...c, [k]: v }));

  const formatTs = (sec) => {
    const s = Math.floor(sec || 0);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };

  const inputClass =
    "w-full border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 placeholder:text-gray-400 dark:placeholder:text-gray-500 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500";

  const optionClass = (active) =>
    `flex-1 py-1.5 rounded-lg text-xs font-semibold border transition capitalize ${
      active
        ? "bg-blue-600 text-white border-blue-600"
        : "bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:border-blue-300 dark:hover:border-blue-500"
    }`;

  return (
    <div className="flex flex-col h-full max-w-md mx-auto px-6 py-5 overflow-y-auto">
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-1">
          <Video size={18} className="text-blue-600" />
          <h3 className="text-base font-bold text-gray-900 dark:text-white">
            AI Video Mock Interview
          </h3>
        </div>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Face-to-face simulated interview with webcam, voice answers, live
          delivery metrics, and full session recording.
        </p>
        {videoId && pauseTime > 0 && (
          <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-800 text-[11px] font-semibold text-green-700 dark:text-green-300">
            🎯 Synced with watched lecture (0:00 – {formatTs(pauseTime)})
          </div>
        )}
      </div>

      <div className="space-y-4 flex-1">
        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-300 block mb-1">
            Your Name (optional)
          </label>
          <input
            type="text"
            placeholder="e.g. Sneha"
            value={config.candidate_name}
            onChange={(e) => set("candidate_name", e.target.value)}
            className={inputClass}
          />
        </div>

        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-300 block mb-1">
            Topic / Course
          </label>
          <input
            type="text"
            value={config.course}
            onChange={(e) => set("course", e.target.value)}
            className={inputClass}
          />
        </div>

        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-300 block mb-2">
            Skill Level
          </label>
          <div className="flex gap-2">
            {["beginner", "intermediate", "advanced"].map((lvl) => (
              <button
                key={lvl}
                onClick={() => set("skill_level", lvl)}
                className={optionClass(config.skill_level === lvl)}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-300 block mb-2">
            Interview Type
          </label>
          <div className="flex gap-2">
            {["technical", "conceptual", "mixed"].map((t) => (
              <button
                key={t}
                onClick={() => set("interview_type", t)}
                className={optionClass(config.interview_type === t)}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-gray-600 dark:text-gray-300 block mb-2">
            Number of Questions:{" "}
            <span className="text-blue-600 dark:text-blue-400 font-bold">
              {config.num_questions}
            </span>
          </label>
          <input
            type="range"
            min={3}
            max={10}
            value={config.num_questions}
            onChange={(e) => set("num_questions", parseInt(e.target.value))}
            className="w-full accent-blue-600"
          />
          <div className="flex justify-between text-xs text-gray-400 dark:text-gray-500 mt-0.5">
            <span>3 (quick)</span>
            <span>10 (thorough)</span>
          </div>
        </div>
      </div>

      <button
        onClick={() => onStart(config)}
        disabled={loading}
        className="mt-5 w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 rounded-xl transition disabled:opacity-60"
      >
        {loading ? (
          <>
            <Loader2 size={16} className="animate-spin" /> Joining Room…
          </>
        ) : (
          <>
            <ChevronRight size={16} /> Join Video Interview
          </>
        )}
      </button>
    </div>
  );
};

// ── Split-Screen Video Interview Room ─────────────────────────────────────────
const VideoInterviewRoom = ({ config, sessionId, firstQuestion, onFinish }) => {
  const [history, setHistory] = useState([]);
  const [currentQuestion, setCurrentQuestion] = useState(firstQuestion);
  const [answer, setAnswer] = useState("");
  const [loading, setLoading] = useState(false);
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [questionsAnswered, setQuestionsAnswered] = useState(0);

  const [cameraOn, setCameraOn] = useState(true);
  const [camError, setCamError] = useState(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  const videoRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const videoRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const questionStartRef = useRef(Date.now());
  const turnStatsRef = useRef([]);

  const handleTranscript = useCallback((text) => {
    setAnswer((prev) => (prev ? `${prev} ${text}` : text));
  }, []);

  const {
    recording,
    error: micError,
    startRecording,
    stopRecording,
  } = useSpeechToText(handleTranscript);

  useEffect(() => {
    let active = true;
    async function initMedia() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        mediaStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }

        try {
          const recorder = new MediaRecorder(stream, {
            mimeType: MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
              ? "video/webm;codecs=vp8,opus"
              : "video/webm",
          });
          recordedChunksRef.current = [];
          recorder.ondataavailable = (e) => {
            if (e.data.size > 0) recordedChunksRef.current.push(e.data);
          };
          recorder.start(1000);
          videoRecorderRef.current = recorder;
        } catch {}
      } catch {
        setCamError(
          "Camera/mic permission denied. Continuing in audio/text mode.",
        );
        setCameraOn(false);
      }
    }
    initMedia();

    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);

    return () => {
      active = false;
      clearInterval(timer);
      stopRecording();
      stopSpeaking();
      try {
        if (videoRecorderRef.current?.state !== "inactive") {
          videoRecorderRef.current?.stop();
        }
      } catch {}
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [stopRecording]);

  useEffect(() => {
    if (!currentQuestion) return;
    questionStartRef.current = Date.now();
    if (recording) stopRecording();
    speakText(
      currentQuestion,
      () => setAiSpeaking(true),
      () => setAiSpeaking(false),
    );
  }, [currentQuestion]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleCamera = () => {
    const videoTrack = mediaStreamRef.current?.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.enabled = !videoTrack.enabled;
      setCameraOn(videoTrack.enabled);
    }
  };

  const stopAndBuildRecordingUrl = () =>
    new Promise((resolve) => {
      const rec = videoRecorderRef.current;
      if (!rec || rec.state === "inactive") {
        if (recordedChunksRef.current.length > 0) {
          const blob = new Blob(recordedChunksRef.current, {
            type: "video/webm",
          });
          resolve(URL.createObjectURL(blob));
        } else {
          resolve(null);
        }
        return;
      }
      rec.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, {
          type: "video/webm",
        });
        resolve(URL.createObjectURL(blob));
      };
      rec.stop();
    });

  const buildDeliveryMetrics = () => {
    const stats = turnStatsRef.current;
    if (!stats.length) {
      return {
        avg_wpm: 0,
        total_filler_words: 0,
        avg_response_seconds: 0,
        total_words: 0,
        camera_enabled: cameraOn,
      };
    }
    const totalWords = stats.reduce((a, s) => a + s.words, 0);
    const totalFillers = stats.reduce((a, s) => a + s.fillers, 0);
    const totalSec = stats.reduce((a, s) => a + s.seconds, 0);
    const avgWpm = totalSec > 0 ? Math.round((totalWords / totalSec) * 60) : 0;
    return {
      avg_wpm: avgWpm,
      total_filler_words: totalFillers,
      avg_response_seconds: Number((totalSec / stats.length).toFixed(1)),
      total_words: totalWords,
      camera_enabled: cameraOn,
    };
  };

  const finalizeInterview = async (finalHistory) => {
    if (recording) stopRecording();
    stopSpeaking();
    const recUrl = await stopAndBuildRecordingUrl();
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());

    const result = await interviewFinish({
      history: finalHistory,
      config,
      delivery_metrics: buildDeliveryMetrics(),
    });
    onFinish(result.scorecard, recUrl);
  };

  const submitAnswer = async () => {
    if (!answer.trim() || loading) return;
    if (recording) stopRecording();
    stopSpeaking();

    const myAnswer = answer.trim();
    const secondsSpent = Math.max(
      1,
      (Date.now() - questionStartRef.current) / 1000,
    );
    turnStatsRef.current.push({
      words: countWords(myAnswer),
      fillers: countFillers(myAnswer),
      seconds: secondsSpent,
    });

    const updatedHistory = [
      ...history,
      { question: currentQuestion, answer: myAnswer },
    ];
    setHistory(updatedHistory);
    setAnswer("");
    setLoading(true);

    const newCount = questionsAnswered + 1;
    setQuestionsAnswered(newCount);

    try {
      if (newCount >= config.num_questions) {
        await finalizeInterview(updatedHistory);
        return;
      }

      const resp = await interviewRespond({
        session_id: sessionId,
        history: updatedHistory,
        latest_answer: myAnswer,
        config,
        questions_asked: newCount,
      });

      if (resp.done || !resp.next_question) {
        await finalizeInterview(updatedHistory);
      } else {
        setCurrentQuestion(resp.next_question);
      }
    } catch {
      setCurrentQuestion(
        "⚠️ Error fetching next question. Click End & Score to finish.",
      );
    } finally {
      setLoading(false);
    }
  };

  const formatTimer = (sec) => {
    const m = String(Math.floor(sec / 60)).padStart(2, "0");
    const s = String(sec % 60).padStart(2, "0");
    return `${m}:${s}`;
  };

  return (
    <div className="flex flex-col h-full bg-gray-950 text-white">
      {/* Top Status Bar */}
      <div className="flex items-center justify-between px-5 py-2.5 bg-gray-900 border-b border-gray-800 text-xs">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-red-400 font-semibold">
            <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            REC
          </span>
          <span className="text-gray-400 flex items-center gap-1">
            <Clock size={12} /> {formatTimer(elapsedSec)}
          </span>
          <span className="text-gray-300 font-medium">
            Question {Math.min(questionsAnswered + 1, config.num_questions)} /{" "}
            {config.num_questions}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden sm:flex items-center gap-1 text-gray-400">
            <Activity size={12} className="text-blue-400" />
            Live Fillers: {countFillers(answer)}
          </span>
          {history.length > 0 && (
            <button
              onClick={() => finalizeInterview(history)}
              disabled={loading}
              className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-red-600/90 hover:bg-red-600 text-white font-semibold transition"
            >
              <PhoneOff size={12} /> End & Score
            </button>
          )}
        </div>
      </div>

      {/* Main Split-Screen Video Stage */}
      <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-4 p-4 overflow-y-auto">
        {/* Left Tile: AI Interviewer */}
        <div className="relative bg-gray-900 border border-gray-800 rounded-2xl p-6 flex flex-col items-center justify-between min-h-[240px]">
          <div className="w-full flex items-center justify-between text-xs text-gray-400">
            <span className="px-2.5 py-1 rounded-full bg-gray-800 text-gray-200 font-medium">
              AI Interviewer
            </span>
            <button
              onClick={() =>
                speakText(
                  currentQuestion,
                  () => setAiSpeaking(true),
                  () => setAiSpeaking(false),
                )
              }
              className="flex items-center gap-1 text-gray-400 hover:text-blue-400 transition"
            >
              <Volume2 size={13} /> Replay
            </button>
          </div>

          <div className="my-4 relative flex items-center justify-center">
            {aiSpeaking && (
              <span className="absolute w-28 h-28 rounded-full bg-blue-500/20 animate-ping" />
            )}
            <div
              className={`w-24 h-24 rounded-full flex items-center justify-center border-2 transition ${
                aiSpeaking
                  ? "border-blue-400 bg-blue-600/30 shadow-lg shadow-blue-500/30"
                  : "border-gray-700 bg-gray-800"
              }`}
            >
              <Brain size={40} className="text-blue-400" />
            </div>
          </div>

          <div className="w-full bg-gray-950/80 border border-gray-800 rounded-xl p-4 text-sm text-gray-100 leading-relaxed min-h-[76px] flex items-center justify-center text-center">
            {loading ? (
              <span className="flex items-center gap-2 text-gray-400">
                <Loader2 size={16} className="animate-spin" /> Evaluating &
                preparing next question…
              </span>
            ) : (
              currentQuestion
            )}
          </div>
        </div>

        {/* Right Tile: Candidate Live Webcam */}
        <div className="relative bg-black border border-gray-800 rounded-2xl overflow-hidden flex items-center justify-center min-h-[240px]">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`w-full h-full object-cover transform -scale-x-100 ${
              cameraOn ? "opacity-100" : "opacity-0"
            }`}
          />
          {!cameraOn && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-400 gap-2">
              <VideoOff size={36} />
              <span className="text-xs">
                {camError || "Camera is turned off"}
              </span>
            </div>
          )}

          <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-black/60 backdrop-blur text-xs text-gray-200 font-medium">
            {config.candidate_name || "You"}
          </div>

          {recording && (
            <div className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-red-600/90 text-xs font-semibold flex items-center gap-1.5 animate-pulse">
              <Mic size={12} /> Listening…
            </div>
          )}

          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2 bg-black/70 backdrop-blur px-3 py-1.5 rounded-full border border-gray-700">
            <button
              onClick={toggleCamera}
              title={cameraOn ? "Turn camera off" : "Turn camera on"}
              className={`p-2 rounded-full transition ${
                cameraOn
                  ? "bg-gray-800 hover:bg-gray-700 text-white"
                  : "bg-red-600 text-white"
              }`}
            >
              {cameraOn ? <Video size={15} /> : <VideoOff size={15} />}
            </button>
            <button
              onClick={recording ? stopRecording : startRecording}
              disabled={loading || aiSpeaking}
              title={recording ? "Stop speaking" : "Start speaking"}
              className={`p-2 rounded-full transition disabled:opacity-40 ${
                recording
                  ? "bg-red-600 text-white animate-pulse"
                  : "bg-blue-600 hover:bg-blue-500 text-white"
              }`}
            >
              {recording ? <MicOff size={15} /> : <Mic size={15} />}
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Live Transcript & Submit Bar */}
      <div className="px-4 py-3 bg-gray-900 border-t border-gray-800">
        {micError && <p className="text-xs text-red-400 mb-1.5">{micError}</p>}
        <div className="flex gap-2 items-end">
          <textarea
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submitAnswer();
              }
            }}
            placeholder={
              aiSpeaking
                ? "AI Interviewer is speaking…"
                : recording
                  ? "🎙️ Listening… your spoken answer appears here"
                  : "Click the blue mic button to speak, or type your answer…"
            }
            rows={2}
            disabled={loading}
            className="flex-1 resize-none rounded-xl border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100 placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
          />
          <button
            onClick={submitAnswer}
            disabled={loading || !answer.trim()}
            className="px-4 py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-sm font-semibold flex items-center gap-1.5 transition disabled:opacity-50 shrink-0"
          >
            <Send size={15} /> Submit
          </button>
        </div>
      </div>
    </div>
  );
};

// ── Main Modal Container ──────────────────────────────────────────────────────
const InterviewModal = ({ onClose, lectureTitle, videoId, pauseTime }) => {
  const [phase, setPhase] = useState("setup");
  const [config, setConfig] = useState(null);
  const [sessionId, setSessionId] = useState(null);
  const [firstQuestion, setFirstQuestion] = useState("");
  const [scorecard, setScorecard] = useState(null);
  const [recordingUrl, setRecordingUrl] = useState(null);
  const [loading, setLoading] = useState(false);

  const handleStart = async (cfg) => {
    setLoading(true);
    try {
      const resp = await interviewStart(cfg);
      setConfig({
        ...cfg,
        lecture_context: resp.lecture_context || "",
      });
      setSessionId(resp.session_id);
      setFirstQuestion(resp.first_question);
      setPhase("interview");
    } catch {
      alert("Failed to start interview. Is the backend running?");
    } finally {
      setLoading(false);
    }
  };

  const handleFinish = (sc, recUrl) => {
    setScorecard(sc);
    setRecordingUrl(recUrl);
    setPhase("scorecard");
  };

  const handleRetry = () => {
    if (recordingUrl) URL.revokeObjectURL(recordingUrl);
    setPhase("setup");
    setConfig(null);
    setSessionId(null);
    setFirstQuestion("");
    setScorecard(null);
    setRecordingUrl(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-5">
      <div
        className={`bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full flex flex-col border border-gray-200 dark:border-gray-800 overflow-hidden transition-all ${
          phase === "setup" ? "max-w-md" : "max-w-5xl"
        }`}
        style={{ height: "min(92vh, 720px)" }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-gray-200 dark:border-gray-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center">
              <Video size={15} className="text-white" />
            </div>
            <div>
              <p className="text-sm font-bold text-gray-900 dark:text-white">
                AI Video Mock Interview
              </p>
              <p className="text-xs text-gray-400 dark:text-gray-500">
                {phase === "setup"
                  ? "Configure your video interview"
                  : phase === "interview"
                    ? `${config?.course} · ${config?.skill_level}`
                    : "Interview Scorecard & Recording"}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 transition"
          >
            <X size={16} className="text-gray-500 dark:text-gray-400" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-hidden">
          {phase === "setup" && (
            <SetupScreen
              onStart={handleStart}
              loading={loading}
              lectureTitle={lectureTitle}
              videoId={videoId}
              pauseTime={pauseTime}
            />
          )}
          {phase === "interview" && (
            <VideoInterviewRoom
              config={config}
              sessionId={sessionId}
              firstQuestion={firstQuestion}
              onFinish={handleFinish}
            />
          )}
          {phase === "scorecard" && (
            <Scorecard
              scorecard={scorecard}
              recordingUrl={recordingUrl}
              onClose={onClose}
              onRetry={handleRetry}
            />
          )}
        </div>
      </div>
    </div>
  );
};

export default InterviewModal;