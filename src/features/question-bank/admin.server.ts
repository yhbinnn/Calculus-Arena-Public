import "server-only";
import { getSessionContext } from "@/features/auth/session";
import { BattleError } from "@/features/battle/request";
export async function requireQuestionAdmin() {
  const context = await getSessionContext();
  if (context.status !== "ready")
    throw new BattleError("Sign in required.", 401);
  if (context.profile.role !== "admin" || !context.profile.onboarding_completed)
    throw new BattleError("Administrator access required.", 403);
  return context;
}
