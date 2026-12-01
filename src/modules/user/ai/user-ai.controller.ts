import type { Request, Response } from "express";
import { generateUserText } from "./user-ai.service";
import type { UserAiChatInput } from "./user-ai.validation";

export async function userAiChatController(req: Request, res: Response): Promise<void> {
  if (!req.user?.sub) {
    res.status(401).json({ success: false, message: "Authentication required." });
    return;
  }
  const result = await generateUserText(req.user.sub, req.body as UserAiChatInput);
  res.json({ success: true, ...result });
}
