(() => {
  const form = document.querySelector('#homeAssistant');
  const prompt = document.querySelector('#homePrompt');
  const submit = document.querySelector('#homeAsk');
  const status = document.querySelector('#homeAssistantStatus');
  const results = document.querySelector('#homeResults');
  const heading = document.querySelector('#homeResultsTitle');
  const matches = document.querySelector('#homeMatches');
  const paths = document.querySelector('#homePaths');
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

  function render(data) {
    document.querySelector('#homeAnswer').textContent = data.answer;
    matches.replaceChildren();
    for (const match of data.matches) {
      const item = document.createElement('li');
      const title = document.createElement('h3');
      if (!addLink(title, match.href, match.title)) continue;
      const detail = document.createElement('p');
      detail.className = 'note';
      detail.textContent = [match.type, match.detail].filter(Boolean).join(' · ');
      item.append(detail, title);
      if (match.reason) {
        const reason = document.createElement('p');
        reason.textContent = match.reason;
        item.append(reason);
      }
      matches.append(item);
    }
    paths.replaceChildren();
    for (const route of data.links) {
      const item = document.createElement('li');
      if (addLink(item, route.href, route.label)) paths.append(item);
    }
    matches.hidden = !matches.children.length;
    paths.hidden = !paths.children.length;
    results.hidden = false;
  }

  form.querySelectorAll('[data-prompt]').forEach(button => {
    button.hidden = false;
    button.addEventListener('click', () => {
      if (busy) return;
      prompt.value = button.dataset.prompt;
      prompt.focus();
    });
  });
  submit.disabled = false;

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const question = prompt.value.trim();
    if (question.length < 3) {
      status.hidden = false;
      status.textContent = 'Add a little more about what you’re looking for.';
      prompt.focus();
      return;
    }
    busy = true;
    submit.disabled = true;
    submit.textContent = 'Looking for matches…';
    results.hidden = true;
    status.hidden = false;
    status.textContent = 'Checking the directories for relevant resources.';
    try {
      const response = await fetch('/api/home-assistant', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: question }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) {
        status.textContent = data?.error || 'The assistant is unavailable. Try again or browse the directories below.';
        return;
      }
      render(data);
      status.textContent = '';
      status.hidden = true;
      if (document.activeElement === submit || document.activeElement === prompt || document.activeElement === document.body) heading.focus();
    } catch {
      status.textContent = 'Couldn’t load suggestions. Try again or browse the directories below.';
    } finally {
      busy = false;
      submit.disabled = false;
      submit.textContent = 'Find resources';
    }
  });
})();
