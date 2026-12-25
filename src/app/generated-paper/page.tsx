"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { isAxiosError } from "axios";

import Sidebar from "@/components/layout/sidebar";
import DashboardHeader from "@/components/dashboard/dashboard-header";

import { api } from "@/lib/api";
import {
  applyEvent,
  applyFetched,
  initialState,
  isFinished,
  PaperUpdate,
  startJob,
} from "@/lib/paper-state";
import { socket } from "@/lib/socket";
import { useSlow, WAKING_MESSAGE } from "@/lib/use-slow";

// DIFFICULTY BADGE
const getDifficultyBadge = (difficulty: string) => {
  switch (difficulty.toLowerCase()) {
    case "easy":
      return {
        bg: "bg-[#e6f4ea]",
        text: "text-[#137333]",
        border: "border-[#ceead6]",
      };

    case "medium":
      return {
        bg: "bg-[#fef7e0]",
        text: "text-[#b06000]",
        border: "border-[#feebc8]",
      };

    case "hard":
      return {
        bg: "bg-[#fce8e6]",
        text: "text-[#c5221f]",
        border: "border-[#fad2cf]",
      };

    default:
      return {
        bg: "bg-[#f1f3f4]",
        text: "text-[#3c4043]",
        border: "border-[#dadce0]",
      };
  }
};

// useSearchParams needs a Suspense boundary when the page is prerendered.
export default function GeneratedPaperPage() {
  return (
    <Suspense>
      <PaperView />
    </Suspense>
  );
}

function PaperView() {
  // The URL holds the assignment, which never changes. Its current job does,
  // on every Regenerate, so that comes from the server.
  const assignmentId = useSearchParams().get("assignmentId");

  const [state, setState] = useState(initialState);
  const { jobId, status, paper, failureReason } = state;
  const finished = isFinished(status);
  const showPaper = finished && paper !== null;

  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [connection, setConnection] = useState<"ok" | "reconnecting" | "missing">("ok");
  // status is null until the server's first answer.
  const waking = useSlow(assignmentId !== null && status === null && connection !== "missing");
  const working = assignmentId !== null && !finished && connection !== "missing";

  // LIVE STATUS
  // Runs first with no job, to ask the server which one is current, and again
  // for each job. Nothing is left to follow once a job has finished.
  useEffect(() => {
    if (!assignmentId || finished) return;

    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;

    // Losing the connection says nothing about the job, so never call it failed.
    const reconnect = () => {
      setConnection("reconnecting");
      clearTimeout(retry);
      retry = setTimeout(sync, 3000);
    };

    const onStatus = (event: PaperUpdate) => setState((s) => applyEvent(s, event));

    // Join first, then fetch. The worker saves before it publishes, so an
    // update sent before we joined is already in the answer.
    const sync = async () => {
      try {
        if (jobId) await socket.timeout(5000).emitWithAck("watch-job", jobId);
        const { data } = await api.get(`/assignments/${assignmentId}`, { timeout: 10_000 });
        if (!active) return;
        clearTimeout(retry);
        setConnection("ok");
        setState((s) => applyFetched(s, data.data, jobId));
      } catch (error) {
        if (!active) return;
        if (isAxiosError(error) && error.response?.status === 404) setConnection("missing");
        else reconnect();
      }
    };

    socket.on("paper-status", onStatus);
    socket.on("connect", sync); // also after a dropped connection
    socket.on("disconnect", reconnect);
    if (!socket.connected) socket.connect();
    sync();

    return () => {
      active = false;
      clearTimeout(retry);
      socket.off("disconnect", reconnect);
      socket.off("paper-status", onStatus);
      socket.off("connect", sync);
    };
  }, [assignmentId, jobId, finished]);

  // REGENERATE
  const regeneratePaper = async () => {
    setLoading(true);
    setNotice("");
    try {
      const { data } = await api.post(`/assignments/${assignmentId}/regenerate`);
      setState((s) => startJob(s, data.jobId));
    } catch (error) {
      const response = isAxiosError(error) ? error.response : undefined;
      if (response?.status === 409) {
        // Already running, perhaps from another tab: follow that job instead.
        setState((s) => startJob(s, response.data.jobId));
      } else {
        setNotice(response?.data?.message ?? "Could not reach the server. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="dark flex h-screen bg-black overflow-hidden text-white print:block print:h-auto print:overflow-visible print:bg-white">
      <div className="contents print:hidden">
        <Sidebar />
      </div>

      <div className="flex-1 flex flex-col overflow-hidden print:block print:overflow-visible">
        <div className="contents print:hidden">
          <DashboardHeader
            darkMode={true}
            setDarkMode={() => {}}
            onMenuClick={() => {}}
          />
        </div>

        <main className="flex-1 overflow-y-auto p-6 bg-black print:overflow-visible print:p-0 print:bg-white">
          {/* HERO */}
          <div className="relative bg-black p-8 mb-8 border border-zinc-800 print:hidden">
            <div className="relative z-10">
              <div className="flex items-center gap-3 mb-4">
                <div className="h-3 w-3 rounded-full bg-emerald-400 animate-pulse"></div>

                <span className="text-xs uppercase tracking-[0.35em] text-zinc-500 font-semibold">
                  AI GENERATED
                </span>
              </div>

              <h1 className="text-5xl font-black tracking-tight leading-tight">
                Customized Question Paper{status === "completed" && " Ready"}
              </h1>

              <p className="text-zinc-400 mt-5 text-[15px] leading-7 max-w-3xl">
                {status === "completed" && "Your AI generated paper is ready."}
              </p>

              <div className="flex items-center gap-4 mt-7">
                <button
                  onClick={() => window.print()} // the "print:" classes leave only the paper
                  disabled={!showPaper}
                  className="bg-orange-500 px-6 py-3 rounded-2xl text-sm font-semibold text-white hover:bg-orange-600 transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Download PDF
                </button>

                <button
                  onClick={regeneratePaper}
                  disabled={!showPaper || loading}
                  className="bg-zinc-900 border border-zinc-700 px-6 py-3 rounded-2xl text-sm font-medium hover:bg-zinc-800 transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading
                    ? "Regenerating..."
                    : "Regenerate"}
                </button>
              </div>
            </div>
          </div>

          {/* PAPER */}
          <div className="mb-4 print:hidden">
  <p className="text-lg font-semibold text-white">
    Status: {connection === "missing"
      ? "paper not found"
      : status ?? (assignmentId ? "loading" : "no paper selected")}
  </p>
  {status === "failed" && (
    <div className="mt-2">
      <p className="text-red-400">
        {failureReason ? `${failureReason}.` : "We couldn't generate your paper."}{" "}
        {paper && "Your previous paper is shown below."}
      </p>
      <button
        onClick={regeneratePaper}
        disabled={loading}
        className="mt-4 bg-orange-500 px-6 py-3 rounded-2xl text-sm font-semibold text-white hover:bg-orange-600 transition disabled:opacity-50"
      >
        {loading ? "Trying again..." : "Try again"}
      </button>
    </div>
  )}
  {waking && (
    <p role="status" className="mt-2 text-amber-400">{WAKING_MESSAGE}</p>
  )}
  {connection === "reconnecting" && !finished && !waking && (
    <p className="mt-2 text-amber-400">Reconnecting...</p>
  )}
  {notice && <p className="mt-2 text-red-400">{notice}</p>}
</div>
          {/* On screen only: never printed. */}
          {showPaper && (
            <p className="print:hidden max-w-4xl mx-auto mb-4 border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
              AI-generated. Check every question before using it.
            </p>
          )}
          {(working || showPaper) && (
          <div
            id="paper"
            className="max-w-4xl mx-auto bg-white text-black p-10 shadow-2xl print:max-w-none print:p-0 print:shadow-none print:font-[Arial,sans-serif]"
          >
            {working ? (
              <div className="flex flex-col items-center justify-center py-20">
                <div className="h-12 w-12 rounded-full border-4 border-orange-500 border-t-transparent animate-spin"></div>

                <h3 className="mt-6 text-xl font-bold">
                  Generating Paper...
                </h3>
              </div>
            ) : (
              <>
                {/* HEADER */}
                <div className="text-center border-b-2 border-black pb-6 mb-8">
                  <h1 className="text-xl font-bold">
                    School: ______________________________
                  </h1>

                  <p className="mt-2 text-sm uppercase tracking-widest">
                    AI Assessment Paper
                  </p>
                </div>

                {/* STUDENT INFO */}
                <div className="border border-black p-4 mb-8 text-sm">
                  <div className="grid grid-cols-2 gap-6">
                    <div>
                      Name:
                      ___________________
                    </div>

                    <div>
                      Roll Number:
                      ___________________
                    </div>

                    <div>
                      Section:
                      ___________________
                    </div>

                    <div>
                      Date:
                      ___________________
                    </div>
                  </div>
                </div>

                {/* SECTIONS */}
                <div className="space-y-10">
                  {paper?.sections.map(
                    (section, sectionIndex) => {
                      const badge =
                        getDifficultyBadge(
                          section.difficulty
                        );

                      return (
                        <div key={sectionIndex}>
                          {/* Never the last thing on a page, away from its questions. */}
                          <div className="flex items-center justify-between border-b pb-2 mb-4 break-after-avoid">
                            <div className="flex items-center gap-3">
                              <h2 className="text-xl font-bold uppercase">
                                {section.title}
                              </h2>

                              <span
                                className={`px-2 py-1 rounded-full text-xs border ${badge.bg} ${badge.text} ${badge.border}`}
                              >
                                {section.difficulty}
                              </span>
                            </div>
                          </div>

                          <p className="italic text-gray-600 mb-6 break-after-avoid">
                            {section.instruction}
                          </p>

                          <div className="space-y-6">
                            {section.questions?.map(
                              (q, index) => (
                                <div
                                  key={index}
                                  className="flex justify-between gap-4 break-inside-avoid"
                                >
                                  <div>
                                    <span className="font-bold mr-2">
                                      {index + 1}.
                                    </span>

                                    {q.question}

                                    {q.options && q.options.length > 0 && (
                                      <ol className="mt-2 ml-8 list-[upper-alpha] space-y-1">
                                        {q.options.map((option, i) => (
                                          <li key={i}>{option}</li>
                                        ))}
                                      </ol>
                                    )}
                                  </div>

                                  <div className="font-bold whitespace-nowrap">
                                    [{q.marks} {q.marks === 1 ? "Mark" : "Marks"}]
                                  </div>
                                </div>
                              )
                            )}
                          </div>
                        </div>
                      );
                    }
                  )}
                </div>
              </>
            )}
          </div>
          )}
        </main>
      </div>
    </div>
  );
}