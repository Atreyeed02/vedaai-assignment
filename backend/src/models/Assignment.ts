import { randomUUID } from "crypto";
import mongoose from "mongoose";

const QuestionTypeSchema = new mongoose.Schema({
  type: {
    type: String,
    required: true,
  },

  count: {
    type: Number,
    required: true,
  },

  marks: {
    type: Number,
    required: true,
  },
});

const AssignmentSchema = new mongoose.Schema(
  {
    // Random, because there is no login: knowing the id is what lets someone
    // open a paper, and MongoDB's own ids can be guessed from one another.
    _id: { type: String, default: () => randomUUID() },

    title: {
      type: String,
      required: true,
    },

    instructions: {
      type: String,
      required: true,
    },

    dueDate: {
      type: Date,
      required: true,
    },

    questionTypes: [QuestionTypeSchema],

    // Without these two, Mongoose drops the fields from every update.
    status: {
      type: String,
      enum: ["queued", "generating", "retrying", "completed", "failed"],
      default: "queued",
    },

    // The newest job. Older ones may still be running, but can't save.
    currentJobId: String,

    // Shown on the page, so only set when there is something useful to say.
    failureReason: String,

    generatedPaper: {
      type: mongoose.Schema.Types.Mixed,
    },
  },
  {
    timestamps: true,
  }
);

export default mongoose.model(
  "Assignment",
  AssignmentSchema
);