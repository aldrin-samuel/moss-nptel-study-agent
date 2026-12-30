# MOSS NPTEL Study Agent

A focused **Personal Agents** hackathon prototype: import a timed lecture transcript, ask a doubt, inspect the cited passage and timestamp, remember weak topics across conversations, and prepare a study review in Google Calendar. [The event describes Personal Agents as assistants with cross-session memory and actions across apps](https://moss-inference-hackathon-blb.devpost.com/).

The app uses **MOSS FastLane** for streaming answers and SQLite FTS5 for local transcript search. No NPTEL lecture text is bundled or scraped. `sample/example.vtt` is an original synthetic example for testing. NPTEL lesson pages display timestamped transcripts; import a transcript you are authorized to use from your chosen lecture. [NPTEL lecture example](https://nptel.ac.in/courses/109102156/lesson/304106) · [NPTEL terms](https://onlinecourses-archive.nptel.ac.in/modules/nptel/assets/html/terms.html)

## What works

- Import `.vtt`, `.srt`, `.json`, or timestamped `.txt` transcripts of up to 2 MB and 5,000 cues. The importer groups short cues into searchable chunks while retaining start and end times.
- Ask a question across all imported lectures or within one lecture. The server retrieves up to four matching chunks before one streaming MOSS call. It supplies those chunks as untrusted data and tells the model to cite `[S1]`, `[S2]`, and so on. The UI always shows the actual retrieved passages. If there is no matching passage, it says so without calling MOSS.
- Open a cited YouTube video at the precise second when you provided its video URL. A NPTEL lesson link opens the lesson page and displays the timestamp to find there; the app does not claim that the NPTEL page supports deep seeking.
- Save learner notes such as “I struggle with recursion.” Notes persist across conversations in the same browser and are supplied as data to MOSS. Imported lectures are isolated by browser profile.
- Prepare a Calendar study reminder from a cited passage. With Google OAuth configured, confirm the preview to create one event. The app shows the Google-returned event ID. It cannot send email.
- Show browser first-text, server first-text, local retrieval time, and source count. The `<200 ms` goal applies to first model text, not the complete answer or Calendar action; it is a measured target, not a guarantee.

## Run locally

Requires Node.js 24+. No package install is needed.

```powershell
Copy-Item .env.example .env
# Fill MOSS_PROJECT_ID and MOSS_PROJECT_KEY in .env
npm test
npm start
```

Open <http://127.0.0.1:8788>. Click **Load synthetic example** to test the UI, then import a real timed transcript for NPTEL questions. Use **New conversation** to check that learner notes and lectures remain available. The example has no video link because it is not a real lecture.

For an independent live check, run `npm run smoke` after configuring MOSS. It warms the MOSS connection, asks one new question about the synthetic transcript, and reports first-text timings. This makes live model calls and uses credits.

### Transcript formats

The `.txt` form accepts one timestamped line per cue:

```text
0:10 First concept explained here.
0:22 A second concept follows.
```

JSON accepts an array or `{ "segments": [...] }` with `start`, optional `end`, and `text`. Start and end can be seconds or strings such as `12:34` or `01:12:34.500`. VTT and SRT cues use their standard `-->` time ranges.

For exact video seek links, supply the lecture's YouTube watch URL in **YouTube video link**. The optional NPTEL lesson URL is shown as a source link when no YouTube URL is supplied. Uploading a transcript is a manual user action; the app does not download or republish NPTEL course content.

## Google Calendar connection

In Google Cloud, enable the Calendar API, configure an OAuth consent screen, add your account as a test user, and create a Web application OAuth client. Register `http://127.0.0.1:8788/api/google/callback` as an authorized redirect URI. Add these values to the ignored `.env`:

```text
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=http://127.0.0.1:8788/api/google/callback
GOOGLE_TOKEN_KEY=...
```

Generate `GOOGLE_TOKEN_KEY` with `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"`. Keep this key and the OAuth client secret out of Git. The app requests `calendar.events` plus account identification, encrypts tokens in SQLite with AES-256-GCM, validates expiring OAuth state, and makes an at-most-once event creation attempt after explicit confirmation. A real Google account connection has **not** yet been tested in this repo; the OAuth path is covered by simulated integration tests. [Google OAuth guide](https://developers.google.com/identity/protocols/oauth2/web-server) · [Calendar event API](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert)

## Architecture and limits

```mermaid
flowchart LR
    B[Browser] --> API[Node API]
    API --> DB[(SQLite notes, transcripts, FTS5)]
    API -->|retrieved chunks + learner notes| M[MOSS FastLane]
    M -->|streamed answer| API
    API -->|timestamped source cards| B
    B -->|review + confirm| API
    API -->|events.insert after OAuth| C[Google Calendar]
```

The local app identifies a learner through an HTTP-only browser cookie. This is suitable for a single-user prototype, but a public deployment needs stronger account authentication, abuse limits, backups, privacy controls, and a real-account Google test. The transcript search is lexical FTS5; it can miss paraphrases, diagrams, formulas, or concepts absent from the transcript. Source cards point to passage windows of up to about 35 seconds, not a verified exact sentence. The answer quality and citation support still need human evaluation on a chosen real NPTEL course. A public HTTPS demo or screen recording and broader latency measurements remain for the final hackathon submission. The [Round 1 PRD and architecture](docs/ROUND1.md) describe the focused submission.

Verification so far: `npm test` passes all four importer, HTTP, memory, and simulated Calendar integration tests. The local browser check imported the synthetic lecture, retained a note across conversations, and abstained on a question absent from the transcript. A live MOSS smoke attempt in this environment hit `UNABLE_TO_VERIFY_LEAF_SIGNATURE`; the existing Personal Agent project hit the same TLS error at the same time. No sub-200 ms claim is made for this new app until live measurements succeed with trusted TLS.
