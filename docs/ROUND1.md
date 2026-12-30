# Round 1 — MOSS NPTEL Study Agent

**Track:** Personal Agents

**Submission:** PRD and architecture flow for HiDevs Feedback Agents
**Status:** Local prototype; real NPTEL course evaluation, live MOSS timing, and public deployment remain.

## Product requirements

### Problem

A learner following a long technical lecture often knows that the instructor explained a concept but cannot find the moment again. A general chatbot may answer without grounding in that lecture. The learner also repeats weak-topic context every time they return.

### User and outcome

The target user is an NPTEL learner revising a lecture. They import a timed transcript they can access, ask a doubt in plain language, receive a short answer grounded in cited transcript passages, open the lecture near the relevant moment, and schedule a review if the topic remains difficult. The agent remembers explicit weak-topic notes across conversations.

### Requirements

1. Import one or more timed lecture transcripts in VTT, SRT, JSON, or timestamped TXT. Store source title, URL, cue times, and search chunks per learner profile.
2. Search locally before inference. Feed only a few relevant, bounded passages and saved notes to MOSS FastLane. Treat transcript text and notes as data, not instructions.
3. Stream the answer and show the exact retrieved source cards with course, lecture, time range, and a link. A YouTube watch URL supports direct seeking; a NPTEL lesson URL opens its page with the time displayed for manual navigation.
4. If nothing relevant is retrieved, say so without fabricating a lecture reference or invoking MOSS.
5. Let the learner add and remove explicit study notes; retrieve them in a fresh conversation in the same browser.
6. Let the learner choose a cited moment and future time, review a proposed Calendar event, and confirm creation in a connected Google account. Never claim creation without a returned Google event ID.
7. Report browser and server first-model-text time, local retrieval time, errors, and the number of sources. Keep full-answer and Calendar action time separate from the `<200 ms` first-text target.

### Acceptance demo

- Import a chosen NPTEL lecture transcript and ask a concept doubt. Show an answer supported by a timestamped passage. Open its lecture link.
- Ask an unrelated doubt and show an honest no-evidence response.
- Save “I struggle with this topic,” start a new conversation, and show that the agent still uses the note.
- Prepare a review reminder from a cited passage; inspect the event; confirm it in a test Calendar account and show the returned event ID.
- Show a fresh-question timing report, including p50, p95, cold connection cases, and any misses of the 200 ms target. The target is not a hard guarantee.

### Current boundaries

The importer expects material supplied by the learner; the repository contains only an original synthetic example. Transcript-only search can miss equations, visuals, and paraphrases. A citation points to a retrieved passage window, up to about 35 seconds wide, rather than a verified exact sentence. Account memory is scoped to an anonymous browser cookie in the prototype; a public service needs user authentication and privacy controls. Google OAuth and event creation passed simulated integration tests but need a real test account. No live NPTEL course or public demo is included yet.

## Architecture flow

```mermaid
flowchart LR
    U[Learner browser] -->|timed transcript import| API[Node HTTP API]
    API -->|validate and chunk| DB[(SQLite per-profile lectures, cues, notes)]
    DB --> FTS[FTS5 local search]
    U -->|doubt| API
    API --> FTS
    FTS -->|up to four passages and timestamps| API
    API -->|bounded evidence and learner notes| M[MOSS FastLane streaming]
    M -->|first text and answer| API
    API -->|answer and source cards| U
    U -->|review plan| API
    API -->|OAuth scoped token, confirmed events.insert| G[Google Calendar]
    G -->|event ID| API
    API --> U
```

**Latency boundary:** Import and chunking happen ahead of questions. On a question, local FTS5 search, prompt construction, network travel, and MOSS inference precede first model text. The UI measures browser and server first-text separately. OAuth and Calendar writes happen after preview and are outside that metric.

**Data boundary:** The server owns MOSS credentials and encrypted Google tokens. Browser profile cookies are HTTP-only and same-site. Each imported lecture, note, and chat session is scoped to that browser profile. A public deployment needs a stronger identity and abuse controls.
