import type { IncomingMessage, ServerResponse } from "node:http";
import { finished } from "node:stream/promises";

/** A control request's small JSON body, or "" when it sent none. */
export async function controlBody(request: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of request) {
    body += chunk.toString();
    if (body.length > 1024) throw new Error("A control request is too large");
  }
  return body;
}

/**
 * Answers a control request once its body has arrived, read by the control or not. A journey sends the head and the
 * body as two writes and asks to close, and Node closes the connection right after such an answer: a body it has not
 * read yet then makes the system reset the connection, and the emulator's network drops an answer it has not
 * delivered when the reset comes (INF-17321).
 */
export async function answerControl(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  body?: unknown,
): Promise<void> {
  const said = body === undefined ? undefined : JSON.stringify(body);
  request.resume();
  try {
    await finished(request, { writable: false });
  } catch {
    // The asker left before it had sent its body, so nobody waits for the answer.
    return;
  }
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(said);
}
