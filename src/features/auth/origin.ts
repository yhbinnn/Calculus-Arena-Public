import "server-only";

export function getSiteOrigin(): string | null {
  try {
    const url = new URL(process.env.SITE_URL ?? "");
    const local = ["localhost", "127.0.0.1"].includes(url.hostname);
    if (
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      return null;
    if (url.protocol !== "https:" && !(local && url.protocol === "http:"))
      return null;
    return url.origin;
  } catch {
    return null;
  }
}
