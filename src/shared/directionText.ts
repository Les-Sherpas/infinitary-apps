import { z } from "zod";

/**
 * A standing direction's whole text, as it is saved and as a placement
 * quotes it. It lives apart from `knowledge.ts` so the phone bundles that
 * read placement waits do not carry every knowledge schema.
 */
export const directionChangeTextSchema = z.string().min(1).max(4000);
