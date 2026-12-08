(() => {
  const form = document.querySelector('#homeAssistant');
  const prompt = document.querySelector('#homePrompt');
  const submit = document.querySelector('#homeAsk');
  const reset = document.querySelector('#homeChatReset');
  const status = document.querySelector('#homeAssistantStatus');
  const chat = document.querySelector('#homeChat');
  const welcome = chat.firstElementChild;
  const examples = form.querySelector('.home-example-prompts');
  const fallbackLinks = [
    { href: '/service-directory', label: 'Service directory' },
    { href: '/jobs/', label: 'Jobs board' },
    { href: '/training/', label: 'Training course directory' },
  ];
  let history = [];
  let busy = false;

  function addLink(parent, href, label) {
    if (typeof href !== 'string' || !href.startsWith('/')) return false;
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin) return false;
    const link = document.createElement('a');
    link.href = url.href;
    link.textContent = label;
    parent.append(link);
    return true;
  }

  function message(role, content) {
    const item = document.createElement('article');
    item.className = `home-message home-message-${role}`;
    const heading = document.createElement('h3');
    heading.textContent = role === 'user' ? 'You' : 'Directory assistant';
    const text = document.createElement('p');
    text.textContent = content;
    item.append(heading, text);
    return item;
  }

  function appendMessage(item, follow = true) {
    chat.append(item);
    if (follow) chat.scrollTop += item.getBoundingClientRect().top - chat.getBoundingClientRect().top - 12;
  }

  function render(content, resources = [], links = [], reference, nextSteps = []) {
    const reply = message('assistant', content);
    const matches = document.createElement('ul');
    matches.className = 'home-matches';
    for (const match of resources) {
      const item = document.createElement('li');
      const detail = document.createElement('p');
      detail.className = 'note';
      detail.textContent = [match.type, match.detail].filter(Boolean).join(' · ');
      item.append(detail);
      if (!addLink(item, match.href, match.title)) continue;
      if (match.reason) {
        const reason = document.createElement('p');
        reason.textContent = match.reason;
        item.append(reason);
      }
      matches.append(item);
    }
    const paths = document.createElement('ul');
    paths.className = 'home-paths';
    paths.setAttribute('aria-label', 'Related directories');
    for (const route of links) {
      const item = document.createElement('li');
      if (addLink(item, route.href, route.label)) paths.append(item);
    }
    if (matches.children.length) reply.append(matches);
    if (nextSteps.length) {
      const heading = document.createElement('h4');
      heading.textContent = 'Next steps';
      const steps = document.createElement('ol');
      steps.className = 'home-next-steps';
      for (const step of nextSteps) {
        const item = document.createElement('li');
        item.textContent = step;
        steps.append(item);
      }
      reply.append(heading, steps);
    }
    if (paths.children.length) reply.append(paths);
    if (reference || matches.children.length) {
      const note = document.createElement('p');
      note.className = 'note';
      note.textContent = reference ? `Support reference: ${reference}` : 'Verify details with the listing or provider.';
      reply.append(note);
    }
    const follow = !chat.contains(document.activeElement) && chat.scrollHeight - chat.scrollTop - chat.clientHeight < 48;
    appendMessage(reply, follow);
  }

  function setStatus(text) {
    status.hidden = !text;
    status.textContent = text;
  }

  reset.addEventListener('click', () => {
    history = [];
    chat.replaceChildren(welcome);
    examples.hidden = false;
    reset.hidden = true;
    prompt.value = '';
    setStatus('');
    prompt.focus();
  });

  examples.querySelectorAll('[data-prompt]').forEach(button => {
    button.hidden = false;
    button.addEventListener('click', () => {
      prompt.value = button.dataset.prompt;
      prompt.focus();
    });
  });
  submit.disabled = false;

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const question = prompt.value.trim();
    if (question.length < 2) {
      setStatus('Add a little more about what you’re looking for.');
      prompt.focus();
      return;
    }
    busy = true;
    reset.hidden = false;
    reset.disabled = true;
    prompt.value = '';
    prompt.focus({ preventScroll: true });
    submit.disabled = true;
    examples.hidden = true;
    appendMessage(message('user', question));
    chat.scrollTop = chat.scrollHeight;
    setStatus('Checking the directories…');
    const waiting = setTimeout(() => setStatus('Still working on your answer…'), 8_000);
    try {
      const response = await fetch('/api/home-assistant', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: question, history }),
        signal: AbortSignal.timeout(58_000),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || typeof data?.answer !== 'string') {
        const fallback = response.status === 404 ? 'The assistant isn’t available on this version of the site.'
          : response.status === 429 ? 'Too many requests right now. Wait a moment and try again.'
          : 'No reply came through. You can resend your question or browse the directories.';
        render(typeof data?.error === 'string' ? data.error : fallback, [], fallbackLinks, data?.reference);
        if (!prompt.value) prompt.value = question;
        return;
      }
      const nextSteps = data.nextSteps ?? [];
      render(data.answer, data.matches, data.links, undefined, nextSteps);
      const titles = data.matches.map(match => match.title).join('\n');
      const answer = [data.answer, titles && `Listings shown, in order:\n${titles}`,
        nextSteps.length && `Next steps:\n${nextSteps.map((step, index) => `${index + 1}. ${step}`).join('\n')}`,
      ].filter(Boolean).join('\n').slice(0, 3000);
      history = [...history, { question, answer }].slice(-2);
    } catch {
      render('No reply came through. You can resend your question or browse the directories.', [], fallbackLinks);
      if (!prompt.value) prompt.value = question;
    } finally {
      clearTimeout(waiting);
      setStatus('');
      busy = false;
      reset.disabled = false;
      submit.disabled = false;
    }
  });
})();
