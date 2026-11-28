"use client";

import { useActionState } from "react";
import {
  completeOnboarding,
  updateNickname,
} from "@/features/profiles/actions";

export function ProfileForm({
  onboarding,
  realName,
  nickname,
}: {
  onboarding: boolean;
  realName: string | null;
  nickname: string | null;
}) {
  const [state, action, pending] = useActionState(
    onboarding ? completeOnboarding : updateNickname,
    { error: null, success: false },
  );
  return (
    <form
      action={action}
      className="rounded-xl border border-line bg-surface p-6"
    >
      <h2 className="text-lg font-medium">
        {onboarding ? "Introduce yourself" : "Edit your nickname"}
      </h2>
      {onboarding && (
        <div className="mt-5">
          <label className="field-label" htmlFor="real_name">
            Real name
          </label>
          <input
            className="text-field"
            id="real_name"
            name="real_name"
            defaultValue={realName ?? ""}
            minLength={2}
            maxLength={80}
            required
            autoComplete="name"
            aria-describedby="real-name-help"
          />
          <p id="real-name-help" className="field-help">
            Your real name is visible to you and authorized administrators.
            Other players see your nickname. Contact a school administrator if
            your name needs correcting after setup.
          </p>
        </div>
      )}
      <div className="mt-5">
        <label className="field-label" htmlFor="nickname">
          Nickname
        </label>
        <input
          className="text-field"
          id="nickname"
          name="nickname"
          defaultValue={nickname ?? ""}
          minLength={3}
          maxLength={24}
          required
          autoComplete="nickname"
          aria-describedby="nickname-help"
        />
        <p id="nickname-help" className="field-help">
          3–24 letters (English or Korean), numbers, or underscores.
        </p>
      </div>
      {state.error && (
        <p role="alert" className="mt-5 text-sm text-red-300">
          {state.error}
        </p>
      )}
      {state.success && (
        <p role="status" className="mt-5 text-sm text-accent">
          Nickname saved.
        </p>
      )}
      <button
        disabled={pending}
        className="button-link button-primary mt-6"
        type="submit"
      >
        {pending ? "Saving…" : onboarding ? "Finish setup" : "Save nickname"}
      </button>
    </form>
  );
}
