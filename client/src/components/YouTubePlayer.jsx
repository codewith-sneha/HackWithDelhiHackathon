
import YouTube from "react-youtube";

const YouTubePlayer = ({
  videoId,
  playerRef,
  onReady,
  onError,
}) => {
  const handleReady = (event) => {
    const player = event.target;

    playerRef.current = {
      currentTime: (time) => {
        if (time !== undefined) {
          player.seekTo(time, true);
        }

        return player.getCurrentTime() || 0;
      },

      pause: () => player.pauseVideo(),

      play: () => player.playVideo(),

      duration: () => player.getDuration(),

      isDisposed: () => false,
    };

    onReady?.();
  };

  return (
    <div className="w-full aspect-video overflow-hidden rounded-xl bg-black">
      <YouTube
        videoId={videoId}
        className="w-full h-full"
        iframeClassName="w-full h-full"
        onReady={handleReady}
        onError={onError}
        opts={{
          width: "100%",
          height: "100%",
          playerVars: {
            autoplay: 0,
            controls: 1,
            rel: 0,
            playsinline: 1,
          },
        }}
      />
    </div>
  );
};

export default YouTubePlayer;

