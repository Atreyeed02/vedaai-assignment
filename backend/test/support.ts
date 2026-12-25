import type { Paper, PaperRequest } from "../src/ai/paperSchema";

export const request: PaperRequest = {
  title: "Laws of motion",
  instructions: "Class 9 physics",
  questionTypes: [
    { type: "Multiple Choice", count: 2, marks: 1 },
    { type: "Short Answer", count: 1, marks: 3 },
  ],
};

export const goodPaper = (): Paper => ({
  sections: [
    {
      title: "Section A",
      difficulty: "Easy",
      instruction: "Choose one.",
      questions: [1, 2].map((n) => ({ question: `MCQ ${n}`, options: ["a", "b", "c", "d"], marks: 1 })),
    },
    {
      title: "Section B",
      difficulty: "Medium",
      instruction: "Answer briefly.",
      questions: [{ question: "State the first law.", options: [], marks: 3 }],
    },
  ],
});
