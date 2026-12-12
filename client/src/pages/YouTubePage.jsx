
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  PlayCircle,
  ArrowLeft,
  ArrowRight,
  Link2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Sparkles,
} from "lucide-react";

import YouTubePlayer from "../components/YouTubePlayer";
import ChatPanel from "../components/ChatPanel";
import { useVideoTime } from "../hooks/useVideoTime";
import { ingestYouTube } from "../services/api";

const YouTubeSession = ({ video, onReset }) => {
  const playerRef = useRef(null);
  const [playerReady, setPlayerReady] = useState(false);
  const [playerError, setPlayerError] = useState("");

  const {
    currentTime,
    formattedTime,
    seekTo,
    pauseAndGetTime,
  } = useVideoTime(playerRef);

  useEffect(() => {
    return () => {
      playerRef.current = null;
    };
  }, []);

  return (
    <div className="flex flex-col lg:flex-row flex-1 min-h-0 overflow-hidden">

      {/* Video section */}
      <div className="w-full lg:w-[70%] p-4 lg:p-6 overflow-y-auto">

        <YouTubePlayer
          videoId={video.video_id}
          playerRef={playerRef}
          onReady={() => {
            setPlayerReady(true);
            setPlayerError("");
          }}
          onError={() => {
            playerRef.current = null;
            setPlayerReady(false);
            setPlayerError(
              "This video cannot be played here. Please try another video."
            );
          }}
        />

        {playerError && (
          <div className="mt-4 flex gap-2 items-center text-red-500 text-sm">
            <AlertCircle size={18} />
            {playerError}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white">
              YouTube Learning Session
            </h2>

            <p className="text-sm text-gray-500 mt-1">
              Current timestamp: {formattedTime}
            </p>
          </div>

          <button
            onClick={onReset}
            className="px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-700 text-sm font-medium"
          >
            Change video
          </button>
        </div>

        <div className="mt-5 p-4 rounded-xl border border-green-500/20 bg-green-500/5">

          <div className="flex items-center gap-2 text-green-600 dark:text-green-400 font-semibold text-sm">
            <CheckCircle2 size={18} />
            Transcript indexed successfully
          </div>

          <p className="text-sm text-gray-500 mt-2">
            {video.chunks} transcript segments available.
            Ask questions based on your current playback position.
          </p>

          {video.already_ingested && (
            <p className="text-xs text-gray-500 mt-2">
              Previously indexed video — ready to learn.
            </p>
          )}
        </div>
      </div>

      {/* Existing chatbot */}
      <div className="w-full lg:w-[30%] min-h-[420px] lg:min-h-0 flex-1 flex flex-col overflow-hidden border-t lg:border-t-0 lg:border-l border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">

        {playerReady ? (
          <ChatPanel
            lectureId={video.video_id}
            currentTime={currentTime}
            formattedTime={formattedTime}
            pauseAndGetTime={pauseAndGetTime}
            seekTo={seekTo}
            onPdfCitation={() => {}}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-sm text-gray-500 text-center">
            {playerError
              ? "Choose another video to start learning."
              : "Waiting for the YouTube player..."}
          </div>
        )}

      </div>
    </div>
  );
};

const YouTubePage = () => {
  const navigate = useNavigate();

  const [url, setUrl] = useState("");
  const [video, setVideo] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleIngest = async (event) => {
    event.preventDefault();

    if (!url.trim() || loading) return;

    setLoading(true);
    setError("");

    try {
      const data = await ingestYouTube(url);

      if (
        !data?.video_id ||
        !/^[A-Za-z0-9_-]{11}$/.test(data.video_id)
      ) {
        throw new Error(
          "The server returned an invalid video ID."
        );
      }

      setVideo(data);
    } catch (err) {
      setError(
        err.message || "Could not process this video."
      );
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setVideo(null);
    setUrl("");
    setError("");
  };

  return (
    <div className="flex flex-col min-h-screen lg:h-[100dvh] bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-white">

      {/* Header */}
      <header className="shrink-0 flex items-center gap-3 px-5 py-4 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800">

        <button
          onClick={() => navigate("/")}
          className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800"
          aria-label="Back to dashboard"
        >
          <ArrowLeft size={20} />
        </button>

        <PlayCircle size={26} className="text-red-500" />

        <div>
          <h1 className="font-bold">
            YouTube Learning
          </h1>
          <p className="text-xs text-gray-500">
            Your video. Your AI tutor.
          </p>
        </div>

      </header>

      {!video ? (
        <main className="flex-1 flex items-center justify-center p-6">

          <div className="w-full max-w-xl">

            <div className="flex justify-center mb-6">
              <div className="p-5 rounded-2xl bg-red-500/10">
                <PlayCircle size={48} className="text-red-500" />
              </div>
            </div>

            <h2 className="text-3xl lg:text-4xl font-bold text-center">
              Turn any lecture into an
              <span className="text-[#3E3AF7] dark:text-indigo-400">
                {" "}interactive lesson.
              </span>
            </h2>

            <p className="mt-4 text-center text-gray-500 dark:text-gray-400">
              Paste a YouTube video link and learn with
              your personal AI assistant.
            </p>

            <form
              onSubmit={handleIngest}
              className="mt-8"
            >
              <div className="flex items-center gap-3 p-4 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900">

                <Link2
                  size={20}
                  className="text-gray-400 shrink-0"
                />

                <input
                  type="text"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="Paste YouTube video link..."
                  disabled={loading}
                  required
                  maxLength={300}
                  className="w-full bg-transparent outline-none text-sm"
                />

              </div>

              <button
                type="submit"
                disabled={loading || !url.trim()}
                className="mt-4 w-full flex items-center justify-center gap-2 py-3.5 rounded-xl bg-[#3E3AF7] hover:bg-[#3230d6] text-white font-semibold disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <Loader2
                      size={19}
                      className="animate-spin"
                    />
                    Processing video...
                  </>
                ) : (
                  <>
                    Start Learning
                    <ArrowRight size={18} />
                  </>
                )}
              </button>
            </form>

            {loading && (
              <div className="mt-5 p-4 rounded-xl bg-indigo-500/5 border border-indigo-500/20">
                <p className="font-medium text-sm">
                  Preparing your learning session
                </p>
                <p className="mt-1 text-xs text-gray-500">
                  Fetching captions, processing the
                  transcript and indexing lecture content.
                </p>
              </div>
            )}

            {error && (
              <div role="alert" className="mt-4 flex gap-2 p-4 rounded-xl bg-red-500/10 text-red-500 text-sm">
                <AlertCircle
                  size={18}
                  className="shrink-0"
                />
                {error}
              </div>
            )}

            <div className="mt-8 grid grid-cols-2 gap-3">

              {[
                "Context-aware answers",
                "Timestamp citations",
                "Playback-based learning",
                "Interactive AI assistant",
              ].map((feature) => (
                <div
                  key={feature}
                  className="flex items-center gap-2 p-3 rounded-lg border border-gray-200 dark:border-gray-800 text-xs text-gray-600 dark:text-gray-300"
                >
                  <Sparkles
                    size={15}
                    className="text-indigo-500 shrink-0"
                  />
                  {feature}
                </div>
              ))}

            </div>
          </div>
        </main>
      ) : (
        <YouTubeSession
          key={video.video_id}
          video={video}
          onReset={handleReset}
        />
      )}
    </div>
  );
};

export default YouTubePage;
