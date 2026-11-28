export function getPublicSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (
    !url ||
    !key ||
    !key.startsWith("sb_publishable_") ||
    key.includes("replace_me")
  )
    return null;
  try {
    const parsed = new URL(url);
    const local = ["localhost", "127.0.0.1"].includes(parsed.hostname);
    if (
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      parsed.pathname !== "/"
    )
      return null;
    if (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:"))
      return null;
    return { url: parsed.origin, key };
  } catch {
    return null;
  }
}
