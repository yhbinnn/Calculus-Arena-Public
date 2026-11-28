"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { UserRound } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

function Photo({
  src,
  name,
  size,
}: {
  src: string | null;
  name: string;
  size: number;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <Avatar
      className="rounded-full border border-line bg-background-secondary text-muted"
      style={{ width: size, height: size }}
    >
      {src && !failed ? (
        <Image
          src={src}
          alt={`${name}’s profile photo`}
          width={size}
          height={size}
          unoptimized
          onError={() => setFailed(true)}
          className="size-full object-cover"
        />
      ) : (
        <AvatarFallback className="rounded-full" aria-label="No profile photo">
          <UserRound size={size * 0.42} aria-hidden="true" />
        </AvatarFallback>
      )}
    </Avatar>
  );
}

export function ProfilePhoto({
  id,
  hasPhoto,
  name,
  version = "",
  size = 88,
}: {
  id: string;
  hasPhoto: boolean;
  name: string;
  version?: string;
  size?: number;
}) {
  const [uploadedRevision, setUploadedRevision] = useState("");
  useEffect(() => {
    const refreshPhoto = (event: Event) => {
      const detail: unknown = (event as CustomEvent).detail;
      if (typeof detail === "object" && detail !== null && "id" in detail && detail.id === id && "revision" in detail && typeof detail.revision === "string") setUploadedRevision(detail.revision);
    };
    window.addEventListener("arena:profile-photo-updated", refreshPhoto);
    return () => window.removeEventListener("arena:profile-photo-updated", refreshPhoto);
  }, [id]);
  const src = hasPhoto || uploadedRevision
    ? `/api/profile/photo/${id}?v=${encodeURIComponent(uploadedRevision || version)}`
    : null;
  return <Photo key={src} src={src} name={name} size={size} />;
}
