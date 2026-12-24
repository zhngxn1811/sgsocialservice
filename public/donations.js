(() => {
  const panel = document.createElement('section');
  panel.id = 'support-sg-social-services';
  panel.className = 'donation-panel';
  panel.setAttribute('aria-labelledby', 'donation-title');
  panel.innerHTML = `
    <h2 id="donation-title">Make sure SG Social Services remains free for all in 2027</h2>
    <p>Your donations ensure that our site infrastructure and AI Assistants can keep running effortlessly, and so that we can continue developing additional features on this platform!</p>
    <a class="donation-button" href="https://buymeacoffee.com/sgsocialservices">Donate on Buy Me a Coffee <span aria-hidden="true">↗</span></a>`;

  const footer = document.querySelector('body > footer');
  if (footer) footer.before(panel);
  else document.body.append(panel);
})();
