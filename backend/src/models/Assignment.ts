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