"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { seasonCsvFilename } from "@/features/seasons/rules";
export function ExportButton({
  season,
  disabled = false,
}: {
  season: string;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function download() {
    if (busy || disabled) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/seasons/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ season }),
        cache: "no-store",
      });
      if (!response.ok)
        throw new Error(
          "CSV export requires a finalized season and teacher authorization.",
        );
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = seasonCsvFilename(season);
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setError(
        "CSV export unavailable. Verify the finalized season and your authorization.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <Button
        type="button"
        variant="outline"
        className="h-11"
        disabled={disabled || busy}
        onClick={() => void download()}
      >
        {busy ? "EXPORTING…" : "EXPORT CSV"}
      </Button>
      {error && (
        <p role="alert" className="mt-2 text-xs text-defeat">
          {error}
        </p>
      )}
    </div>
  );
}
