import { handleBattle } from "@/features/battle/api.server";
export const runtime = "nodejs";
export function GET(request: Request) {
  return handleBattle(request, "restore");
}
