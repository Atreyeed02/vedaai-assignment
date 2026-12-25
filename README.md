# VedaAI

Generates exam papers with Claude. A teacher picks question types, counts and
marks; a background worker asks the model for the paper, checks it against the
request, and the browser updates live.

[Live demo](https://vedaai-assignment-39qj.onrender.com)

## How it works

1. `POST /api/assignments` validates the request with Zod, saves it in MongoDB,
   queues a BullMQ job and returns at once.
2. A worker calls Claude and checks the answer: first its shape (Zod), then
   that the sections, question counts, marks and options match the request.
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
| Rate limit, timeout or provider outage | Retried |
| Bad API key, invalid request or refusal | Failed at once, since a retry can't help |
| Third failed attempt | Marked `failed`; the teacher can regenerate |
| Live update can't be published | Logged only; the saved paper is kept |
| Job can't be queued | Marked `failed`, and the request returns an error |

Retries wait 2s, then 4s. The Anthropic SDK's own retries are off, so a job
normally makes at most three calls. If a worker crashes mid-job, BullMQ reruns
that job once without counting it as an attempt, so the limit is then four. A
second crash marks the paper `failed`.

A paper that has had no update for 10 minutes can be regenerated.

## Stack

Next.js, TypeScript, Tailwind, Zustand · Express, BullMQ, Redis, MongoDB,
Socket.IO, Zod, Claude API · Docker, GitHub Actions

## Run it

```bash
cp backend/.env.example backend/.env     # add ANTHROPIC_API_KEY
docker compose up --build                # API, worker, MongoDB, Redis

npm install
NEXT_PUBLIC_API_URL=http://localhost:5000 npm run dev
```

The API runs the worker in its own process unless `RUN_WORKER=false`, as in
`docker-compose.yml`, where the two are separate.

## Tests

```bash
cd backend && npm install
REDIS_URL=redis://localhost:6379 TEST_MONGO_URI=mongodb://localhost:27017 npm test

cd .. && npm test   # the page's update rules; needs Node 22.18 or newer
```

The backend tests use a real queue, Redis pub/sub, Socket.IO and MongoDB, in a
new database that is dropped afterwards. Only Claude is faked. Tests whose
variables are not set are skipped. `MONGO_URI` is never used.

## Limitations

- No login. Assignment ids are random, but anyone with a paper's link can open
  and regenerate it. Generation is limited to 10 papers an hour per client,
  counted in memory.
- If MongoDB fails just as a finished paper is saved, the job retries and pays
  for another one.
- Files added in the form are not uploaded or used yet.
