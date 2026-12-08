(() => {
  const byId = id => document.getElementById(id);
  const key = byId('key');
  const editor = byId('editor');
  const load = byId('load');
  const fields = ['title', 'author', 'summary', 'body'];
  const workspace = byId('workspace');
  let posts = [];
  let selected = null;
  let activeKey = '';
  let busy = false;

  function announce(id, message, error = false) {
    const element = byId(id);
    element.textContent = message;
    element.toggleAttribute('data-error', error);
  }

  function setBusy(value) {
    busy = value;
    byId('fields').disabled = value;
    byId('new-post').disabled = value;
    load.querySelector('button').disabled = value;
  }

  function formChanged() {
    return fields.some(field => byId(field).value !== (selected?.[field] || ''));
  }

  function renderList() {
    const filter = byId('filter').value;
    const list = byId('posts');
    list.replaceChildren();
    for (const post of posts) {
      if (filter && filter !== post.status) continue;
      const item = document.createElement('li');
      const button = document.createElement('button');
      const label = document.createElement('strong');
      const status = document.createElement('small');
      button.type = 'button';
      if (selected?.slug === post.slug) button.setAttribute('aria-current', 'true');
      label.textContent = post.title;
      status.textContent = post.status;
      button.append(label, status);
      button.addEventListener('click', () => choose(post));
      item.append(button);
      list.append(item);
    }
    if (!list.childElementCount) {
      const empty = document.createElement('li');
      empty.textContent = filter ? 'No posts match this status.' : 'No posts yet. Create the first one.';
      list.append(empty);
    }
  }

  function fill(post) {
    selected = post;
    for (const field of fields) byId(field).value = post?.[field] || '';
    byId('editor-heading').textContent = post ? `Edit post · ${post.status}` : 'New post';
    byId('save').textContent = post ? 'Save changes' : 'Save draft';
    byId('publish').textContent = post?.status === 'archived' ? 'Republish' : 'Publish';
    byId('publish').hidden = post?.status === 'published';
    byId('archive').hidden = !post || post.status === 'archived';
    byId('remove').hidden = !post;
    const publicLink = byId('public-post');
    publicLink.hidden = post?.status !== 'published';
    if (publicLink.hidden) publicLink.removeAttribute('href');
    else publicLink.href = `/resources/${encodeURIComponent(post.slug)}`;
    renderList();
  }

  function choose(post) {
    if (busy || (post?.slug === selected?.slug && post)) return;
    if (formChanged() && !window.confirm('Discard unsaved changes?')) return;
    fill(post);
    announce('editor-status', '');
    byId('editor-heading').focus();
  }

  async function request(adminKey, body) {
    const headers = { 'x-admin-key': adminKey };
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch('/api/admin/resources', {
      method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store',
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Couldn’t connect to the resource manager.');
    return data;
  }

  async function loadPosts() {
    if (busy || !key.value || (formChanged() && !window.confirm('Discard unsaved changes and reload posts?'))) return;
    setBusy(true);
    announce('status', 'Loading posts…');
    try {
      const adminKey = key.value;
      ({ posts } = await request(adminKey));
      activeKey = adminKey;
      try { sessionStorage.setItem('ssk', adminKey); } catch {}
      fill(posts.find(post => post.slug === selected?.slug) || null);
      workspace.hidden = false;
      announce('status', `${posts.length} ${posts.length === 1 ? 'post' : 'posts'} loaded.`);
      announce('editor-status', '');
    } catch (error) {
      announce('status', error.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function changePost(action) {
    if (busy) return;
    const slug = selected?.slug;
    const details = Object.fromEntries(fields.map(field => [field, byId(field).value.trim()]));
    if (action !== 'delete' && Object.values(details).some(value => !value)) {
      announce('editor-status', 'Complete all four fields before saving.', true);
      return;
    }
    setBusy(true);
    announce('editor-status', 'Saving…');
    try {
      const result = await request(activeKey, { action, slug, ...details });
      if (action === 'delete') {
        posts = posts.filter(post => post.slug !== result.slug);
        fill(null);
      } else {
        const post = { ...selected, ...details, slug: result.slug,
          status: action === 'publish' ? 'published' : action === 'archive' ? 'archived' : selected?.status || 'draft' };
        posts = [post, ...posts.filter(item => item.slug !== post.slug)];
        if (byId('filter').value && byId('filter').value !== post.status) byId('filter').value = '';
        fill(post);
      }
      announce('status', `${posts.length} ${posts.length === 1 ? 'post' : 'posts'} loaded.`);
      announce('editor-status', { save: 'Changes saved.', publish: 'Post published.', archive: 'Post archived and removed from public view.', delete: 'Post permanently deleted.' }[action]);
    } catch (error) {
      announce('editor-status', error.message, true);
    } finally {
      setBusy(false);
    }
  }

  load.addEventListener('submit', event => { event.preventDefault(); loadPosts(); });
  editor.addEventListener('submit', event => { event.preventDefault(); changePost(event.submitter?.value || 'save'); });
  byId('new-post').addEventListener('click', () => choose(null));
  byId('filter').addEventListener('change', renderList);
  byId('remove').addEventListener('click', () => {
    if (selected && window.confirm(`Permanently delete “${selected.title}”? This cannot be undone.`)) changePost('delete');
  });
  try { key.value = sessionStorage.getItem('ssk') || ''; } catch {}
  if (key.value) loadPosts();
})();
