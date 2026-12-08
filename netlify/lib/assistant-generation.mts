import Anthropic from "@anthropic-ai/sdk";

export const FALLBACK_MODEL = "claude-haiku-4-5";
const FAILURE = "\n\n[The assistant couldn't finish. Try again in a moment.]";

export function providerStatus(error: unknown): number | undefined {
  return Anthropic.APIError && error instanceof Anthropic.APIError ? error.status : undefined;
}

export function canRetryGeneration(error: unknown) {
  const status = providerStatus(error);
  const event = Anthropic.APIError && error instanceof Anthropic.APIError
    ? error.error as { error?: { type?: unknown } } | undefined : undefined;
  const type = event?.error?.type;
  return status === 404 || status === 408 || status === 429 || (status !== undefined && status >= 500)
    || type === "overloaded_error" || type === "rate_limit_error" || type === "api_error"
    || Boolean(Anthropic.APIConnectionError && error instanceof Anthropic.APIConnectionError);
}

export function streamAnswer(assistant: string, model: string, system: Anthropic.MessageCreateParams["system"], messages: Anthropic.MessageParam[], signal: AbortSignal) {
  const encoder = new TextEncoder();
  let stream: ReturnType<Anthropic["messages"]["stream"]> | undefined;
  let cancelled = false;
  let wroteText = false;
  let currentModel = model;

  const body = new ReadableStream({
    async start(controller) {
      try {
        const client = new Anthropic({ maxRetries: 0, timeout: 15_000, logLevel: "off" });
        for (let chunk = 0; !cancelled && !signal.aborted; chunk++) {
          try {
            stream = client.messages.stream({ model: currentModel, max_tokens: 4096, system, messages }, { signal });
            for await (const event of stream) {
              if (cancelled || signal.aborted) return;
              if (event.type === "content_block_delta" && event.delta.type === "text_delta" && event.delta.text) {
                controller.enqueue(encoder.encode(event.delta.text));
                wroteText ||= Boolean(event.delta.text.trim());
              }
            }
            const answer = await stream.finalMessage();
            if (cancelled || signal.aborted) return;
            if (answer.stop_reason !== "max_tokens") break;
            if (chunk >= 2) throw new Error("Assistant continuation limit reached");
            messages.push(
              { role: "assistant", content: answer.content },
              { role: "user", content: "Continue the previous response exactly where it stopped, including mid-sentence or mid-word. Do not repeat earlier text or add a continuation preamble." },
            );
          } catch (error) {
            if (cancelled || signal.aborted) return;
            if (chunk !== 0 || wroteText || currentModel === FALLBACK_MODEL || !canRetryGeneration(error)) throw error;
            currentModel = FALLBACK_MODEL;
            chunk--;
          }
        }
        if (!wroteText && !cancelled && !signal.aborted) throw new Error("Empty assistant answer");
      } catch (error) {
        if (!cancelled && !signal.aborted) {
          console.error("Assistant generation failed", { assistant, status: providerStatus(error), partial: wroteText });
          controller.enqueue(encoder.encode(FAILURE));
        }
      } finally {
        if (!cancelled) controller.close();
      }
    },
    cancel() {
      cancelled = true;
      stream?.abort();
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
