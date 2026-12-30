import { z } from "zod";
import type { CreateProjectBody, StartRunBody } from "../types";

const text = z.string().trim().min(1).max(8000);

export const createProjectSchema: z.ZodType<CreateProjectBody> = z.strictObject({
  prompt: text,
  stack: z.strictObject({
    dataStore: z.enum(["sqlite", "json"]),
    charts: z.boolean(),
    darkMode: z.boolean(),
  }),
  builderModel: z.enum(["sonnet", "opus"]),
});

export const startRunSchema: z.ZodType<StartRunBody> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("rebuild") }),
  z.strictObject({ kind: z.literal("iterate"), request: text }),
]);
