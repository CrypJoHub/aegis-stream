// Aegis motion v3 — ceiling, live-safe: no counters/tickers overwriting chain figures
(() => {
const $$ = s => [...document.querySelectorAll(s)];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const io = new IntersectionObserver(es => es.forEach((e, i) => {
  if (e.isIntersecting) { e.target.style.transitionDelay = (i % 3 * 90) + 'ms'; e.target.classList.add('in'); io.unobserve(e.target); }
}), { threshold: .1 });
$$('.card,.inner,.eco-panel,.navcard').forEach(el => { el.classList.add('reveal'); io.observe(el); });
if (!reduced && matchMedia('(pointer:fine)').matches) {
  const panel = document.querySelector('.hero-panel');
  if (panel) {
    panel.addEventListener('pointermove', e => { const r = panel.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
      panel.style.transform = `perspective(900px) rotateY(${x * 7}deg) rotateX(${-y * 7}deg) translateY(-3px)`; });
    panel.addEventListener('pointerleave', () => panel.style.transform = '');
  }
  $$('.btn,.navlink').forEach(b => {
    b.addEventListener('pointermove', e => { const r = b.getBoundingClientRect();
      b.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * .06}px,${(e.clientY - r.top - r.height / 2) * .12 - 1}px)`; });
    b.addEventListener('pointerleave', () => b.style.transform = '');
  });
  $$('.inner,.eco-panel').forEach(c => c.addEventListener('pointermove', e => { const r = c.getBoundingClientRect();
    c.style.setProperty('--mx', ((e.clientX - r.left) / r.width * 100) + '%');
    c.style.setProperty('--my', ((e.clientY - r.top) / r.height * 100) + '%'); }));
}
const fan = document.querySelector('.fan');
if (fan) fan.addEventListener('click', () => fan.appendChild(fan.firstElementChild));
})();
