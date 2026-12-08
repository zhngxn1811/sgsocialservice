import Anthropic from "@anthropic-ai/sdk";

export const FALLBACK_MODEL = "claude-haiku-4-5";
export const GENERATION_BUDGET_MS = 48_000;
export const PROVIDER_WAIT_MS = 24_000;
const FAILURE = "\n\n[The assistant couldn't finish. Try again in a moment.]";
const COMPLETE = "\n\n[SGSS reply complete]";
const CONTINUE = "Continue the previous response exactly where it stopped, including mid-sentence or mid-word. Do not repeat earlier text or add a continuation preamble.";

export function providerStatus(error: unknown): number | undefined {
  return Anthropic.APIError && error instanceof Anthropic.APIError ? error.status : undefined;
}

export function canRetryGeneration(error: unknown) {
  const status = providerStatus(error);
  const event = Anthropic.APIError && error instanceof Anthropic.APIError
    ? error.error as { error?: { type?: unknown } } | undefined : undefined;
  const type = event?.error?.type;
  return status === 404 || status === 408 || status === 409 || status === 429 || (status !== undefined && status >= 500)
    || type === "overloaded_error" || type === "rate_limit_error" || type === "api_error" || type === "timeout_error"
    || (status === undefined && (error instanceof TypeError || (error instanceof Error && error.cause instanceof TypeError)))
    || Boolean(Anthropic.APIConnectionError && error instanceof Anthropic.APIConnectionError);
}

export function streamAnswer(assistant: string, model: string, system: Anthropic.MessageCreateParams["system"], messages: Anthropic.MessageParam[], request: Request) {
  const encoder = new TextEncoder();
  const { signal } = request;
  const wantsStatus = request.headers.get("accept") === "text/plain; sgss-status=1";
  const deadline = AbortSignal.timeout(GENERATION_BUDGET_MS);
  let stream: ReturnType<Anthropic["messages"]["stream"]> | undefined;
  let cancelled = false;
  let wroteText = false;
  let currentModel = model;
  let recovered = false;
  let continuations = 0;
  const resume = (content: Anthropic.MessageParam["content"]) => {
    messages = [...messages, { role: "assistant", content }, { role: "user", content: CONTINUE }];
  };

  const body = new ReadableStream({
    async start(controller) {
      try {
        const client = new Anthropic({ maxRetries: 0, logLevel: "off" });
        while (!cancelled && !signal.aborted) {
          deadline.throwIfAborted();
          const idle = new AbortController();
          const attemptSignal = AbortSignal.any([signal, deadline, idle.signal]);
          let watchdog = setTimeout(() => idle.abort(), PROVIDER_WAIT_MS);
          let fragment = "";
          let finished = false;
          let incomplete = false;
          let answer: Anthropic.Message;
          try {
            stream = client.messages.stream({ model: currentModel, max_tokens: 4096, system, messages }, { signal: attemptSignal });
            for await (const event of stream) {
              if (cancelled || signal.aborted) return;
              attemptSignal.throwIfAborted();
              if (event.type === "message_stop") finished = true;
              if (event.type === "content_block_delta" && event.delta.type === "text_delta" && event.delta.text) {
                clearTimeout(watchdog);
                watchdog = setTimeout(() => idle.abort(), PROVIDER_WAIT_MS);
                controller.enqueue(encoder.encode(event.delta.text));
                fragment += event.delta.text;
                wroteText ||= Boolean(event.delta.text.trim());
              }
            }
            incomplete = !finished || !fragment.trim();
            if (incomplete) throw new Error("Empty or unfinished assistant response");
            answer = await stream.finalMessage();
            if (cancelled || signal.aborted) return;
            attemptSignal.throwIfAborted();
          } catch (error) {
            if (cancelled || signal.aborted) return;
            if (deadline.aborted || recovered || !(idle.signal.aborted || incomplete || canRetryGeneration(error))) throw error;
            if (fragment.trim()) resume([{ type: "text", text: fragment }]);
            recovered = true;
            currentModel = FALLBACK_MODEL;
            continue;
          } finally {
            clearTimeout(watchdog);
          }
          if (answer.stop_reason === "max_tokens") {
            if (continuations++ >= 2) throw new Error("Assistant continuation limit reached");
            resume(answer.content);
            continue;
          }
          if (answer.stop_reason !== "end_turn" && answer.stop_reason !== "stop_sequence" && answer.stop_reason !== "refusal") {
            throw new Error("Unexpected assistant stop reason");
          }
          if (wantsStatus) controller.enqueue(encoder.encode(COMPLETE));
          return;
        }
      } catch (error) {
        if (!cancelled && !signal.aborted) {
          console.error("Assistant generation failed", { assistant, status: providerStatus(error), partial: wroteText });
          if (!wantsStatus) controller.enqueue(encoder.encode(FAILURE));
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
