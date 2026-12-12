import { z } from "zod";

// Keep the same emoji input for chat messages and payment cards. Empty removes the reaction.
export const reactionBody = z.object({
  emoji: z.string().max(16).refine((e) => e === "" || (/\p{Extended_Pictographic}/u.test(e) && !/[\p{L}\p{N}<>]/u.test(e))),
}).strict();
