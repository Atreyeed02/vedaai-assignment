export type Question = { question: string; options?: string[]; marks: number };

export type Section = {
  title: string;
  difficulty: string;
  instruction: string;
  questions: Question[];
};

export type Paper = { sections: Section[] };

export type PaperStatus = "queued" | "generating" | "retrying" | "completed" | "failed";

export type PaperState = {
  jobId: string | null;
  status: PaperStatus | null; // null until the first answer from the server
  paper: Paper | null;
  failureReason?: string;
};

/** A live event, or the answer to GET /assignments/:id. */
export type PaperUpdate = {
  jobId: string;
  status: PaperStatus;
  paper?: Paper;
  failureReason?: string;
};

export const initialState: PaperState = { jobId: null, status: null, paper: null };

export const isFinished = (status: PaperStatus | null) =>
  status === "completed" || status === "failed";

export function startJob(state: PaperState, jobId: string): PaperState {
  if (state.jobId === jobId) return state; // already following it
  return { jobId, status: "queued", paper: state.paper };
}

/** Ignores other jobs, and never takes a finished job back to "generating". */
export function applyEvent(state: PaperState, event: PaperUpdate): PaperState {
  if (event.jobId !== state.jobId) return state;
  if (isFinished(state.status) && !isFinished(event.status)) return state;
  const next: PaperState = { ...state, status: event.status, paper: event.paper ?? state.paper };
  if (event.failureReason) next.failureReason = event.failureReason;
  return next;
}

/**
 * askedAbout is the job being followed when the request was sent. If that has
 * changed since, the answer is out of date and is ignored.
 */
export function applyFetched(
  state: PaperState,
  fetched: PaperUpdate,
  askedAbout: string | null
): PaperState {
  if (state.jobId !== askedAbout) return state;
  return applyEvent(startJob(state, fetched.jobId), fetched);
}
