import { handleBattle } from "@/features/battle/api.server";
export async function POST(request: Request) {
  return handleBattle(request, "rematch");
}
