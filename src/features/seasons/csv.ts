import { displayRp } from "./rules";
import type { ExportSeasonBoard } from "./types";
/** Escape cells, including spreadsheet formulas hidden behind leading whitespace/control characters. */
export function csvCell(value: unknown): string {
  let text = String(value ?? "").replace(/\u0000/g, "");
  if (/^[\s\u0000-\u001f]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text))
    text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
export function seasonCsv(board: ExportSeasonBoard): string {
  const header = [
    "Season",
    "Rank",
    "Display name",
    "Student ID",
    "Real name",
    "RP",
    "Wins",
    "Losses",
    "Draws",
    "Ranked matches",
    "Distinct opponents",
    "Provisional eligibility",
    "Criteria approved",
    "Teacher decision",
  ];
  const rows = board.entries.map((e) => {
    const identity = board.verification.find((v) => v.user_id === e.user_id);
    return [
      board.season.id,
      e.rank,
      e.display_name,
      e.user_id,
      identity?.real_name,
      displayRp(e.rp),
      e.wins,
      e.losses,
      e.draws,
      e.matches,
      e.distinct_opponents,
      e.provisional_eligible,
      board.season.policy_approved,
      e.reward_status,
    ];
  });
  return (
    "\ufeff" +
    [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") +
    "\r\n"
  );
}
