import sys
from youtube_transcript_api import YouTubeTranscriptApi

t = YouTubeTranscriptApi().fetch(sys.argv[1], languages=["en", "en-US", "en-GB", "en-IN"]).to_raw_data()
print(len(t), "segments, last starts at", round(t[-1]["start"]), "seconds")
last = -1
for s in t:
    m = int(s["start"] // 60)
    if m != last:
        last = m
        print(f"{m}:{int(s['start'] % 60):02d}  {s['text']}")