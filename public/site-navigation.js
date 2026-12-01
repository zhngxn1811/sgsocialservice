(() => {
  const header = document.querySelector('.platform-header');
  const toggle = header?.querySelector('.platform-menu-toggle');
  if (!toggle) return;

  const compact = window.matchMedia('(max-width:1024px), (max-width:1366px) and (hover:none) and (pointer:coarse)');
  const nav = header.querySelector('.platform-nav');
  const theme = header.querySelector('.theme-toggle');
  const isOpen = () => toggle.getAttribute('aria-expanded') === 'true';
  const setOpen = open => toggle.setAttribute('aria-expanded', String(open));

  toggle.addEventListener('click', () => setOpen(!isOpen()));
  header.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !compact.matches || !isOpen()) return;
    event.preventDefault();
    setOpen(false);
    toggle.focus();
  });
  compact.addEventListener('change', () => {
    const focused = document.activeElement;
    setOpen(false);
    if (compact.matches && (nav.contains(focused) || focused === theme)) toggle.focus();
    if (!compact.matches && focused === toggle) nav.querySelector('a').focus();
  });

  toggle.hidden = false;
})();
