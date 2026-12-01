#!/bin/sh
# Re-runs the real analyzer on every clip and stores its JSON in results/. Needs the analyzer's
# Python environment (see README → Run analysis locally): PYTHON_PATH and FFMPEG_PATH.
set -e
cd "$(dirname "$0")"
for clip in clips/*.mp3; do
  name=$(basename "$clip" .mp3)
  node ../../../back-end/src/web-demo.ts "$clip" "" performance > "results/$name.json"
  echo "analyzed $name"
done
