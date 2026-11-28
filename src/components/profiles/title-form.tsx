"use client";
import { useActionState } from "react";
import { equipTitle } from "@/features/profiles/actions";
import {
  achievementDefinitions,
  type AchievementId,
} from "@/features/progression/rules";

export function TitleForm({
  unlocked,
  equipped,
}: {
  unlocked: AchievementId[];
  equipped: AchievementId | null;
}) {
  const [state, action, pending] = useActionState(equipTitle, {
    error: null,
    success: false,
  });
  return (
    <form action={action} className="mt-6 border-t border-line pt-5">
      <label htmlFor="title_id" className="field-label">
        Equipped profile title
      </label>
      <select
        className="text-field"
        id="title_id"
        name="title_id"
        defaultValue={equipped ?? "none"}
        disabled={pending}
      >
        <option value="none">No title</option>
        {achievementDefinitions
          .filter((badge) => badge.title !== null && unlocked.includes(badge.id))
          .map((badge) => (
            <option key={badge.id} value={badge.id}>
              {badge.title}
            </option>
          ))}
      </select>
      <button
        type="submit"
        className="button-link button-secondary mt-4"
        disabled={pending}
      >
        {pending ? "Saving…" : "EQUIP"}
      </button>
      {state.error && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {state.error}
        </p>
      )}
      {state.success && (
        <p role="status" className="mt-3 text-sm text-accent">
          Title saved.
        </p>
      )}
    </form>
  );
}
