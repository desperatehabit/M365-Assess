// Turns a failed worker's stderr tail into the one-line reason an operator sees (T-0961).
//
// PowerShell 7's default error view (ConciseView) writes a terminating error as:
//
//   <Cmdlet>: C:\...\Get-SharePointSites.ps1:237:21                  <- location
//   Line |
//    237 |  … $response = <Cmdlet> ...                                  <- code echo
//        |                ~~~~~~~~                                     <- carets
//        | GET https://graph.microsoft.com/... HTTP/2.0 400 Bad        <- message, wrapped at
//        | Request ... {"error":{"code":"BadRequest","message":"..."}}    spaces across lines
//
// The BFF used to show only the first line, the location. This reads the message lines, rejoins
// the wrapping, and for a Microsoft Graph failure reports the status, Graph's code and message,
// and the request, as Format-GraphErrorMessage does for the assessment (T-0948). The stderr tail
// is at most 2 KiB and may start mid-message, so nothing depends on the location or caret lines.
// Workers scrub secrets from stderr before it gets here.

const ANSI = /\x1b\[[0-9;]*m/g;
const MAX_SUMMARY = 600;

const REASON_PHRASES: Readonly<Record<number, string>> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  409: "Conflict",
  412: "Precondition Failed",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

/** Normalises a code or phrase for comparison: "Bad Request" and "BadRequest" are the same. */
function squash(value: string): string {
  return value.replace(/[\s_-]/g, "").toLowerCase();
}

/** Parses the Graph error body starting at `start`, trimming trailing text until it parses. */
function parseGraphError(text: string, start: number): { code: string; message: string } | null {
  let end = text.lastIndexOf("}");
  while (end > start) {
    try {
      const body = JSON.parse(text.slice(start, end + 1)) as { error?: { code?: unknown; message?: unknown } };
      if (body.error) {
        return {
          code: typeof body.error.code === "string" ? body.error.code : "",
          message: typeof body.error.message === "string" ? body.error.message : "",
        };
      }
      return null;
    } catch {
      end = text.lastIndexOf("}", end - 1);
    }
  }
  return null;
}

/** The short "File.ps1:line" a ConciseView location line points at, if the tail still has it. */
function locationOf(lines: readonly string[]): string | null {
  const first = lines.find((line) => line.trim().length > 0) ?? "";
  const match = /^\S[^:]*:\s+(?:.*[\\/])?([^\\/:]+\.ps1):(\d+)/.exec(first.trim());
  return match ? `${match[1]}:${match[2]}` : null;
}

/** The one-line reason for a worker failure, or "" when the tail is empty. */
export function summarizeWorkerDiagnostics(diagnostics: string): string {
  const lines = diagnostics.replace(ANSI, "").replace(/\r/g, "").split("\n");
  // Message lines are indented "| ..." lines; code-echo lines start with a line number, and the
  // caret line holds only tildes.
  const messageLines = lines
    .map((line) => /^\s+\|(?: (.*))?$/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => (match[1] ?? "").trim())
    .filter((text) => text.length > 0 && !/^~+$/.test(text));

  if (messageLines.length === 0) {
    // Not ConciseView (a worker's own stderr line, or another error view): keep the first line.
    return (lines.find((line) => line.trim().length > 0) ?? "").trim().slice(0, MAX_SUMMARY);
  }

  const joined = messageLines.join(" ").replace(/\s+/g, " ").trim();
  let summary = joined;

  const bodyStart = joined.indexOf('{"error"');
  const statusMatch = /HTTP\/\d(?:\.\d)?\s+(\d{3})\b/.exec(joined);
  if (bodyStart >= 0 || statusMatch) {
    const graph = bodyStart >= 0 ? parseGraphError(joined, bodyStart) : null;
    const status = statusMatch ? Number(statusMatch[1]) : 0;
    const reason = REASON_PHRASES[status] ?? "";
    const parts: string[] = [];
    if (status) parts.push(reason ? `${status} ${reason}` : String(status));
    if (graph?.code && squash(graph.code) !== squash(reason) && !graph.message.startsWith(graph.code)) parts.push(graph.code);
    if (graph?.message) parts.push(graph.message.replace(/\s+/g, " ").trim());
    if (parts.length > 0) {
      summary = parts.join(": ");
      const request = /\b(GET|POST|PUT|PATCH|DELETE)\s+(https?:\/\/\S+)/.exec(joined);
      if (request) summary += ` [${request[1]} ${request[2]}]`;
    }
  }

  if (summary.length > MAX_SUMMARY) summary = `${summary.slice(0, MAX_SUMMARY - 1)}…`;
  const location = locationOf(lines);
  return location ? `${summary} (at ${location})` : summary;
}
