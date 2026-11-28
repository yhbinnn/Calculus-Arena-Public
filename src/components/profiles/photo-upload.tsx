"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import {
  ACCEPTED_PHOTO_TYPES,
  MAX_PHOTO_BYTES,
} from "@/features/profiles/validation";
import { ProfilePhoto } from "./profile-photo";

export function PhotoUpload({
  id,
  hasPhoto,
  name,
  version,
}: {
  id: string;
  hasPhoto: boolean;
  name: string;
  version: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    error: boolean;
  } | null>(null);
  const [revision, setRevision] = useState(version);
  const [uploaded, setUploaded] = useState(hasPhoto);
  const router = useRouter();
  async function upload() {
    const file = input.current?.files?.[0];
    if (!file) {
      setFeedback({ message: "Choose an image first.", error: true });
      return;
    }
    if (
      file.size > MAX_PHOTO_BYTES ||
      !ACCEPTED_PHOTO_TYPES.some((type) => type === file.type)
    ) {
      setFeedback({
        message: "Choose a JPEG, PNG, or WebP image smaller than 2 MB.",
        error: true,
      });
      return;
    }
    setPending(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/profile/photo", {
        method: "POST",
        body: file,
        headers: { "Content-Type": file.type },
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const message =
          typeof result === "object" &&
          result !== null &&
          "error" in result &&
          typeof result.error === "string"
            ? result.error
            : "Your photo couldn’t be uploaded. Please try again.";
        setFeedback({ message, error: true });
        return;
      }
      setUploaded(true);
      const uploadedRevision = String(Date.now());
      setRevision(uploadedRevision);
      window.dispatchEvent(new CustomEvent("arena:profile-photo-updated", { detail: { id, revision: uploadedRevision } }));
      if (input.current) input.current.value = "";
      setFeedback({ message: "Profile photo saved.", error: false });
      router.refresh();
    } catch {
      setFeedback({
        message:
          "The upload didn’t finish. Check your connection and try again.",
        error: true,
      });
    } finally {
      setPending(false);
    }
  }
  return (
    <section
      aria-labelledby="photo-heading"
      className="rounded-xl border border-line bg-surface p-6"
    >
      <h2 id="photo-heading" className="text-lg font-medium">
        Profile photo{" "}
        <span className="ml-2 text-xs font-normal text-muted">Optional</span>
      </h2>
      <div className="mt-5 flex flex-wrap items-start gap-5">
        <ProfilePhoto
          id={id}
          name={name}
          hasPhoto={uploaded}
          version={revision}
        />
        <div className="min-w-0 flex-1 basis-52">
          <label htmlFor="profile-photo" className="text-sm">
            Choose a photo
          </label>
          <input
            ref={input}
            id="profile-photo"
            type="file"
            accept={ACCEPTED_PHOTO_TYPES.join(",")}
            disabled={pending}
            className="mt-2 block w-full text-xs text-muted file:mr-3 file:rounded file:border-0 file:bg-background file:p-2 file:text-foreground"
            aria-describedby="photo-help"
          />
          <p id="photo-help" className="mt-3 text-xs leading-5 text-muted">
            JPEG, PNG, or WebP. Up to 2 MB and 16 megapixels. Photos are cropped
            to a square, displayed in a circle across the arena, and saved separately from your name.
          </p>
          <button
            onClick={upload}
            disabled={pending}
            type="button"
            className="button-link button-secondary mt-4 !min-h-10 !text-xs"
          >
            <Upload size={14} aria-hidden="true" />
            {pending ? "Uploading…" : "Save photo"}
          </button>
        </div>
      </div>
      {feedback && (
        <p
          role={feedback.error ? "alert" : "status"}
          className={`mt-4 text-sm ${feedback.error ? "text-red-300" : "text-accent"}`}
        >
          {feedback.message}
        </p>
      )}
    </section>
  );
}
