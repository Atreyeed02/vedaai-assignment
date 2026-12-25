import { z } from "zod";

// What a teacher may ask for. Checked before a job is queued, because every
// job uses up some of the free daily quota.
export const MAX_QUESTIONS = 60;

export const questionTypeSchema = z.object({
  type: z.enum([
    "Multiple Choice",
    "Short Answer",
    "True/False",
    "Essay",
    "Fill in the Blanks",
  ]),
  count: z.number().int().min(1).max(50),
  marks: z.number().int().min(1).max(100),
});

export const assignmentInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  instructions: z.string().trim().min(1).max(4000),
  dueDate: z.coerce.date(),
  questionTypes: z
    .array(questionTypeSchema)
    .min(1)
    .max(10)
    .refine(
      (rows) => rows.reduce((sum, row) => sum + row.count, 0) <= MAX_QUESTIONS,
      `A paper can have at most ${MAX_QUESTIONS} questions`
    ),
});

export type PaperRequest = Pick<
  z.infer<typeof assignmentInputSchema>,
  "title" | "instructions" | "questionTypes"
>;

// What the model must return.
export const paperSchema = z.object({
  sections: z.array(
    z.object({
      title: z.string().min(1),
      difficulty: z.enum(["Easy", "Medium", "Hard"]),
      instruction: z.string(),
      questions: z.array(
        z.object({
          question: z.string().min(1),
          options: z.array(z.string().min(1)),
          marks: z.number(),
        })
      ),
    })
  ),
});

export type Paper = z.infer<typeof paperSchema>;

const tidy = (text: string) => text.trim().replace(/\s+/g, " ");

/**
 * The schema proves the shape; this proves the paper is the one requested.
 * Returns one message per problem, so an empty array means it is correct.
 */
export function findMismatches(paper: Paper, request: PaperRequest): string[] {
  const rows = request.questionTypes;
  if (paper.sections.length !== rows.length) {
    return [`expected ${rows.length} sections, got ${paper.sections.length}`];
  }

  const problems: string[] = [];
  rows.forEach((row, i) => {
    const { questions } = paper.sections[i];
    const where = `section ${i + 1} (${row.type})`;
    if (questions.length !== row.count) {
      problems.push(`${where}: expected ${row.count} questions, got ${questions.length}`);
    }
    if (questions.some((q) => q.marks !== row.marks)) {
      problems.push(`${where}: every question must carry ${row.marks} marks`);
    }
    const wantedOptions = row.type === "Multiple Choice" ? 4 : 0;
    if (questions.some((q) => q.options.length !== wantedOptions)) {
      problems.push(`${where}: every question must have ${wantedOptions} options`);
    }
    if (questions.some((q) => new Set(q.options.map(tidy)).size !== q.options.length)) {
      problems.push(`${where}: a question repeats an option`);
    }
  });

  // Word for word only. Code can't tell a rewording, or whether an answer is right.
  const all = paper.sections.flatMap((section) => section.questions);
  const distinct = new Set(
    all.map((q) => JSON.stringify([tidy(q.question).toLowerCase(), q.options.map(tidy).sort()]))
  );
  if (distinct.size !== all.length) problems.push("the paper repeats a question");
  return problems;
}
