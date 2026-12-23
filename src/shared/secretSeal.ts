import { z } from "zod";

export const sealStateSchema = z.enum([
  "user",
  "device",
  "recover",
  "no-copy",
  "unavailable",
  "libraries",
  "access",
]);

export type SealState = z.infer<typeof sealStateSchema>;
