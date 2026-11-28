"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { LoaderCircle, LogOut } from "lucide-react";
import { signInWithGoogle, signOut } from "@/features/auth/actions";

function GoogleButton() {
  const { pending } = useFormStatus();
  return (
    <button
      className="button-link button-primary w-full"
      type="submit"
      disabled={pending}
    >
      {pending ? (
        <LoaderCircle className="animate-spin" size={18} aria-hidden="true" />
      ) : (
        <span aria-hidden="true" className="text-lg font-bold">
          G
        </span>
      )}
      {pending ? "Connecting to Google…" : "Continue with Google"}
    </button>
  );
}

export function GoogleLogin() {
  return (
    <form action={signInWithGoogle}>
      <GoogleButton />
    </form>
  );
}

export function LogoutButton() {
  const [state, action, pending] = useActionState(signOut, { error: null });
  return (
    <form action={action}>
      <button className="button-link button-secondary" disabled={pending}>
        <LogOut size={15} aria-hidden="true" />
        {pending ? "Signing out…" : "Sign out"}
      </button>
      {state.error && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {state.error}
        </p>
      )}
    </form>
  );
}
