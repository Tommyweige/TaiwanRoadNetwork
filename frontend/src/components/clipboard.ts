/** Copies text with the async Clipboard API, falling back to a hidden textarea + execCommand on insecure origins. */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (e.g. denied permission or non-HTTPS origin).
    }
  }
  if (typeof document === "undefined") return false;
  let area: HTMLTextAreaElement | null = null;
  try {
    area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    return Boolean(document.execCommand("copy"));
  } catch {
    return false;
  } finally {
    area?.remove();
  }
}
