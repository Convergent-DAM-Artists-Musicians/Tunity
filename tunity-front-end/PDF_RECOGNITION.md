# PDF sheet music and recording comparison

The main website can now recognize new or saved PDF sheet music. No separate
port-8080 server and no manually supplied XML/JSON are needed for this flow.

1. Sign in and choose **Upload a recording**.
2. Select the recording and a new PDF, or choose a saved PDF.
3. Audio recordings are analyzed automatically; videos are saved for playback only.
4. Set the practice tempo in quarter notes per minute. Choose **Written B-flat
   trumpet** for normal trumpet notation, or **Concert pitch** if the PDF displays
   concert pitches. These settings override the recognized tempo/transposition.
5. Click **Recognize sheet music**. This can take a few minutes.
6. Open the original PDF, inspect the table of sounding notes/rests and their
   lengths, and use **Hear recognized melody** if helpful.
7. Check the review confirmation, then save/analyze the recording. The approved
   comparison reference is passed to the existing performance analyzer.

Changing the PDF or recognition settings invalidates its approval. If recognition
is incorrect, try a clearer PDF or correct the notation in an editor and use the
MusicXML/MXL reference input instead. For multi-part results, the error identifies
the available part IDs; enter the desired ID and retry. This is a single-melody
analyzer, not a full-band recognizer.

## Server setup

Audiveris must be installed on the machine running Next.js. The backend uses
`AUDIVERIS_PATH` from its server environment. On Windows, the standard installation
at `C:/Program Files/Audiveris/Audiveris.exe` is used if that variable is absent.
For a different location, put the following in ignored `.env.local` and restart:

```dotenv
AUDIVERIS_PATH=C:/your-installation/Audiveris.exe
```

Install Audiveris's English OCR language data using its language-installation menu
if it is not already installed. Python/CREPE, rhythm dependencies and FFmpeg are
still required for audio analysis. No OpenAI API key is used for PDF recognition.

The endpoint `POST /api/scores/import` accepts multipart fields `score` (PDF),
`tempoBpm`, `transpositionSemitones` (-2 for written B-flat trumpet, 0 for concert),
and optional `partId`. It uses the existing Firebase account check, permits a trial
that has not yet started, does not consume a recording upload, limits PDFs to
500 KiB, and returns an imported score with `requiresReview: true`. It invokes the
server-owned Audiveris command through the backend JSON bridge; clients cannot
supply executable paths or arguments. Temporary files are cleaned up. One PDF is
recognized at a time per Next.js process. Conversion can run for up to four minutes.

Recognition and approval happen before the existing recording upload. The PDF is
still saved as reusable sheet music with the take. The approved reference and
analysis stay in the existing analysis/project flow; reopening an attached PDF
requires recognizing/reviewing it again. A production deployment should use a job
queue/status endpoint for long conversions.

## Checks

```powershell
node --test --test-isolation=none tests/pdf-score-import.test.mjs tests/analyze-mode.test.mjs tests/studio.test.mjs
```

The route tests exercise authentication, explicit settings, upload validation,
safe worker options, review status, error recovery, and temporary-file cleanup.
Live Audiveris recognition was also checked against the four-note MuseScore PDF
and the MuseScore-engraved Riverlight PDF (47 notes, three rests, 32 seconds).
