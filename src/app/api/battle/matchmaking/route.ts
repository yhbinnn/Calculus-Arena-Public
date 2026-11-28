import { handleBattle } from "@/features/battle/api.server";
export const runtime = "nodejs";
export function POST(request: Request) {
  return handleBattle(request, "matchmake");
}
