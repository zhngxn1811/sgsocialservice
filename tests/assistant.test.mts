import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { readFile } from 'node:fs/promises';

const directory = JSON.parse(await readFile(new URL('../public/services.json', import.meta.url), 'utf8'));

class ProviderError extends Error {
  status = 529;
}
let replies: { text: string; stop: string; error?: Error; truncated?: boolean; stalls?: boolean }[] = [];
let calls: any[] = [];
let aborted = false;
mock.module('@anthropic-ai/sdk', {
  defaultExport: class {
    static APIError = ProviderError;
    messages = {
      stream(params: any, { signal }: { signal: AbortSignal }) {
        calls.push(structuredClone(params));
        const reply = replies.shift();
        assert.ok(reply, 'must stop requesting after the answer completes');
        return {
          async *[Symbol.asyncIterator]() {
            if (reply.text) yield { type: 'content_block_delta', delta: { type: 'text_delta', text: reply.text } };
            if (reply.stalls) await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
            if (reply.error) throw reply.error;
            if (!reply.truncated) yield { type: 'message_stop' };
          },
          async finalMessage() {
            return { stop_reason: reply.stop, content: [{ type: 'text', text: reply.text }] };
          },
          abort() { aborted = true; },
        };
      },
    };
  },
});
const { makeHandler } = await import('../netlify/functions/assistant.mjs');
const handler = makeHandler(async () => []);
const post = (withStatus = false, handle = handler) => handle(new Request('https://example.test/api/assistant', {
  method: 'POST', body: JSON.stringify({ caseText: 'An adult needs support with family conflict.' }),
  headers: withStatus ? { Accept: 'text/plain; sgss-status=1' } : undefined,
}));

test('adds published guides as optional reading without replacing the directory', async () => {
  replies = [{ text: 'Referral guidance.', stop: 'end_turn' }];
  calls = [];
  const withGuides = makeHandler(async () => [{ title: 'Working with an FSC', slug: 'working-with-an-fsc', summary: 'A referral guide.' }]);
  await (await post(false, withGuides)).text();
  assert.match(calls[0].system[0].text, /ComCare Hotline.*1800 222 0000/);
  assert.match(calls[0].system[1].text, /https:\/\/sgsocialservices\.app\/resources\/working-with-an-fsc/);
});

test('streams long answers and continues every token-limited chunk until completion', async () => {
  const first = 'Detailed referral guidance. '.repeat(2000);
  replies = [{ text: first, stop: 'max_tokens' }, { text: 'More guidance.', stop: 'max_tokens' }, { text: 'Finished.', stop: 'end_turn' }];
  calls = [];
  assert.equal(await (await post()).text(), first + 'More guidance.Finished.');
  assert.equal(calls.length, 3);
  assert.equal(calls[1].messages[1].content[0].text, first);
  assert.equal(calls[2].messages[3].content[0].text, 'More guidance.');
  assert.match(calls[0].system[0].text, /no word-count limit/);
  for (const call of calls) assert.deepEqual(call.system, calls[0].system);
});

test('does not continue an answer that ends normally', async () => {
  replies = [{ text: 'Complete answer.', stop: 'end_turn' }];
  calls = [];
  assert.equal(await (await post()).text(), 'Complete answer.');
  assert.equal(calls.length, 1);
});

test('tries the fallback model once if generation fails before writing text', async () => {
  replies = [{ text: '', stop: '', error: new ProviderError() }, { text: 'Fallback answer.', stop: 'end_turn' }];
  calls = [];
  assert.equal(await (await post()).text(), 'Fallback answer.');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].model, 'claude-haiku-4-5');
  assert.deepEqual(calls[1].messages, calls[0].messages);
});

test('streams the draft immediately and resumes from its exact text after a stall', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  replies = [{ text: 'Partial answer', stop: '', stalls: true }, { text: ' completed.', stop: 'end_turn' }];
  calls = [];
  const reader = (await post(true)).body!.getReader();
  const decoder = new TextDecoder();
  assert.equal(decoder.decode((await reader.read()).value), 'Partial answer');
  assert.equal(calls.length, 1);
  context.mock.timers.tick(24_000);
  assert.equal(decoder.decode((await reader.read()).value), ' completed.');
  assert.equal(decoder.decode((await reader.read()).value), '\n\n[SGSS reply complete]');
  assert.equal((await reader.read()).done, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].model, 'claude-haiku-4-5');
  assert.deepEqual(calls[1].messages[1], { role: 'assistant', content: [{ type: 'text', text: 'Partial answer' }] });
});

test('recovers on a premature upstream EOF even if it reported a stop reason', async () => {
  replies = [{ text: 'First part.', stop: 'end_turn', truncated: true }, { text: ' Second part.', stop: 'end_turn' }];
  calls = [];
  assert.equal(await (await post()).text(), 'First part. Second part.');
  assert.equal(calls.length, 2);
});

test('preserves partial answers if recovery also fails, without logging provider text', async context => {
  const logged = context.mock.method(console, 'error', () => {});
  replies = [{ text: 'Partial answer.', stop: '', error: new ProviderError() }, { text: '', stop: '', error: new ProviderError('private provider details') }];
  calls = [];
  assert.match(await (await post()).text(), /^Partial answer\.\s+\[The assistant couldn't finish/);
  assert.equal(calls.length, 2);
  assert.deepEqual(logged.mock.calls[0].arguments[1], { assistant: 'referral', status: 529, partial: true });
});

test('opted-in browser streams return only the draft when the provider cannot recover', async context => {
  context.mock.method(console, 'error', () => {});
  replies = [{ text: 'Partial answer.', stop: '', error: new ProviderError() }, { text: '', stop: '', error: new ProviderError() }];
  calls = [];
  assert.equal(await (await post(true)).text(), 'Partial answer.');
  assert.equal(calls.length, 2);
});

test('cancelling the response aborts generation', async () => {
  replies = [{ text: 'Partial answer.', stop: 'max_tokens' }];
  calls = [];
  aborted = false;
  const reader = (await post()).body!.getReader();
  await reader.read();
  await reader.cancel();
  assert.equal(aborted, true);
  assert.equal(calls.length, 1);
});


test('cached system prompt includes the current directory with FSC contacts and locations', async () => {
  replies = [{ text: 'Complete answer.', stop: 'end_turn' }];
  calls = [];
  await (await post()).text();
  const blocks = calls[0].system;
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'text');
  assert.deepEqual(blocks[0].cache_control, { type: 'ephemeral' });
  const system = blocks[0].text;
  for (const category of directory.categories) {
    assert.ok(system.includes(`${category.id}: ${category.label}`), `missing category ${category.id}`);
  }
  assert.ok(system.includes(`Directory last updated: ${directory.updated}\nDIRECTORY:`));
  assert.match(system, /\[ambulance-wish-singapore\] Ambulance Wish Singapore.*illness-and-palliative-care/);
  assert.match(system, /Do not borrow its contact details or eligibility from another entry/);
  const lines = system.split('\nDIRECTORY:\n')[1].split(/\n(?=\[[\w-]+\] )/);
  assert.equal(lines.length, directory.services.length);
  for (const service of directory.services) {
    const line = lines.find((line: string) => line.startsWith(`[${service.id}] `));
    assert.ok(line, `missing service ${service.id}`);
    for (const value of [service.name, service.org, ...(service.desc ? [service.desc] : []), service.cats.join(', '),
      `phone: ${service.phone || 'n/a'}`, `website: ${service.web || 'n/a'}`]) {
      assert.ok(line.includes(value), `${service.id}: missing ${value}`);
    }
    if (service.h24) assert.ok(line.includes(' | 24h'));
    if (service.other) assert.ok(line.includes(` | contact: ${service.other}`));
    else assert.ok(!line.includes(' | contact:'));
    if (service.tags?.length) assert.ok(line.includes(` | tags: ${service.tags.join(', ')}`));
    else assert.ok(!line.includes(' | tags:'));
    if (service.address) assert.ok(line.includes(` | address: ${service.address}`));
    if (service.mapsUrl) assert.ok(line.includes(` | map: ${service.mapsUrl}`));
    for (const link of service.links || []) assert.ok(line.includes(` | ${link.label}: ${link.url}`));
  }
  const tamanJurong = lines.find((line: string) => line.startsWith('[fsc-fei-yue-sso-taman-jurong] '));
  assert.ok(tamanJurong.includes('contact: Email enquiry_FeiYueTJFST@fycs.org'));
  assert.ok(tamanJurong.includes('tags: FSC, Taman Jurong, Co-located with SSO'));
  assert.ok(system.includes("suggest the FSC(s) whose tags match that area first"));
  assert.ok(system.includes("SINDA FSC is only for Indian Singapore Citizens and PRs"));
  assert.ok(system.includes("Use only emails and numbers that appear in the directory, exactly as written."));
  assert.ok(system.includes("prefer that centre and say why."));
  assert.ok(system.includes('remote-only notices'));
  assert.ok(system.includes('not independent verification of every service'));
  const range = directory.services.filter((service: any) => service.org === 'RANGE Counselling Services');
  assert.equal(range.length, 4);
  for (const service of range) {
    const line = lines.find((line: string) => line.startsWith(`[${service.id}] `));
    assert.ok(line.includes('hello@rangecounsellingservices.com'));
    assert.ok(line.includes('Primz Bizhub, 21 Woodlands Close #02-24, Singapore 737854'));
    assert.ok(line.includes(service.other));
  }
});

test('accepts referral-letter requests with drafting instructions and factual safeguards', async () => {
  const caseText = 'Draft a referral letter from a case manager to a family service centre. Adult caregiver reports family conflict and needs support.';
  replies = [{ text: '## Draft referral letter\n\n[Date]\n\nDear [Receiving professional / service],', stop: 'end_turn' }];
  calls = [];
  const response = await handler(new Request('https://example.test/api/assistant', {
    method: 'POST', body: JSON.stringify({ caseText }),
  }));
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Draft referral letter/);
  assert.equal(calls[0].messages[0].content, caseText);
  const system = calls[0].system[0].text;
  assert.match(system, /social workers, case managers, counsellors, psychologists and psychiatrists/);
  assert.match(system, /produce an editable draft rather than only a list of services/);
  assert.match(system, /Use only case facts the user supplies/);
  assert.match(system, /An unmentioned risk is unknown/);
  assert.match(system, /complete identifiers locally/);
  assert.match(system, /verify accuracy, consent, recipient requirements and urgency/);
  assert.doesNotMatch(system, /this tool only helps match cases to services/);
});
