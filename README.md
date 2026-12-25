# VedaAI

Generates exam papers with Google Gemini. A teacher picks question types, counts and
marks; a background worker asks the model for the paper, checks it against the
request, and the browser updates live.

[Live demo](https://vedaai-assignment-39qj.onrender.com)

## How it works

1. `POST /api/assignments` validates the request with Zod, saves it in MongoDB,
   queues a BullMQ job and returns at once.
2. A worker calls Gemini and checks the answer: first its shape (Zod), then
   that the sections, question counts, marks and options match the request, and
   that no question or option is repeated word for word.
3. Each status change is saved, then published on Redis. Every server is
   subscribed and forwards it over Socket.IO to the browser watching that job.
4. The page's URL holds the assignment id. It loads the paper from MongoDB, so
   a refresh works at any time, and follows the current job for live updates.

`POST /api/assignments/:id/regenerate` starts a new job, or answers 409 if one
is already running. The old paper stays until the new one is saved, and only
the newest job may save.

### When generation fails

| Failure | What happens |
|---|---|
| Malformed, cut-off or mismatched paper | Retried; it is never saved |
| Timeout or outage at Google | Retried after 2s, then 4s |
| Per-minute limit | Retried after the wait Google asks for, or 60s if it gives none |
| Daily limit, ours or Google's | Failed at once: "Today's free limit is reached, try again tomorrow" |
| Bad API key, invalid request or blocked content | Failed at once, since a retry can't help |
| Third failed attempt | Marked `failed`; the page shows a Try again button |
| Live update can't be published | Logged only; the saved paper is kept |
| Job can't be queued | Marked `failed`, and the request returns an error |

The Gemini SDK's own retries and automatic continuation are off, so a job
normally makes at most three calls. If a worker crashes mid-job, BullMQ reruns
that job once without counting it as an attempt, so the limit is then four. A
second crash marks the paper `failed`.

A paper that has had no update for 10 minutes can be regenerated.

### Limits

- A paper can have up to 60 questions, in up to 10 rows of question types, each
  with 1 to 50 questions of 1 to 100 marks.
- Each client, told apart by IP address, can request 10 papers an hour,
  Regenerate included. Refused forms don't count. The count is in Redis, so a
  restart doesn't clear it and several servers share it.
- All visitors share one free Gemini quota, so `GEMINI_DAILY_LIMIT` (default 15)
  caps calls for the whole site. Every call counts, including retries. Set it
  below your project's requests per day, shown at
  <https://aistudio.google.com/rate-limit>. Both reset at midnight Pacific time.

## Stack

Next.js, TypeScript, Tailwind, Zustand · Express, BullMQ, Redis, MongoDB,
Socket.IO, Zod, Gemini API · Docker, GitHub Actions

## Run it

Needs Node 22 or newer and a [Gemini API key](https://aistudio.google.com/apikey).

```bash
cp backend/.env.example backend/.env     # add GEMINI_API_KEY
docker compose up --build                # API, worker, MongoDB, Redis

npm install
NEXT_PUBLIC_API_URL=http://localhost:5000 npm run dev
```

`docker compose stop` keeps the papers and the limit counts;
`docker compose down` deletes them.

If the dev server says "Next.js package not found" and buttons do nothing, its
cache is damaged: stop it, delete `.next/dev` and start it again.

The API runs the worker in its own process unless `RUN_WORKER=false`, as in
`docker-compose.yml`, where the two are separate.

## Tests

```bash
docker run --rm -d -p 6379:6379 redis:7
docker run --rm -d -p 27017:27017 mongo:8

cd backend && npm install
REDIS_URL=redis://localhost:6379 TEST_MONGO_URI=mongodb://localhost:27017 npm test

cd .. && npm test   # the page's update rules; needs Node 22.18 or newer
```

The backend tests use a real queue, Redis pub/sub, Socket.IO and MongoDB, in a
new database that is dropped afterwards. Only Gemini is faked. Tests whose
variables are not set are skipped. `MONGO_URI` is never used.

## Limitations

- The AI makes mistakes, so a teacher must check every question. The code checks
  a paper's structure, not whether its answers are right. In our tests some
  maths Multiple Choice questions had more than one correct option, although the
  prompt forbids it. With the current prompt, one test paper had 1 such question
  out of 15.
- No login. Assignment ids are random, but anyone with a paper's link can open
  and regenerate it.
- The home page shows sample data, and most of the sidebar links have no page yet.
- On the free tier, Google may use what is typed into the form, and the papers,
  to improve its products, and people may review them. Don't enter personal
  information.
- Google's terms don't allow the Gemini API in apps aimed at, or likely to be
  used by, under-18s. This one is for teachers, not students.
- If MongoDB fails just as a finished paper is saved, the job retries and uses
  another call.
