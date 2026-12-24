// Admin courses list: search, status filters and the "more actions" menu on each course.
(function () {
  const bar = document.querySelector('[data-course-filter]');
  const rows = [...document.querySelectorAll('.cl-row')];
  const empty = document.querySelector('[data-empty]');

  if (bar) {
    bar.hidden = false; // shown only when this script runs
    const input = bar.querySelector('[data-q]');
    let filter = 'all';
    const apply = () => {
      const q = input.value.trim().toLowerCase();
      let shown = 0;
      rows.forEach(r => {
        const match = (filter === 'all' || (filter === 'pub' && r.dataset.pub === '1') ||
          (filter === 'draft' && r.dataset.pub === '0') || (filter === 'feat' && r.dataset.feat === '1')) &&
          r.dataset.text.includes(q);
        r.hidden = !match;
        if (match) shown++;
      });
      if (empty) empty.hidden = shown > 0;
    };
    input.addEventListener('input', apply);
    bar.addEventListener('click', e => {
      const chip = e.target.closest('[data-f]');
      if (!chip) return;
      bar.querySelectorAll('[data-f]').forEach(c => {
        const on = c === chip;
        c.classList.toggle('on', on);
        c.setAttribute('aria-pressed', on);
      });
      filter = chip.dataset.f;
      apply();
    });
  }

  // "More actions" menus: one open at a time; closes on outside click or Escape.
  const closeAll = except => document.querySelectorAll('.cl-more.open').forEach(m => {
    if (m === except) return;
    m.classList.remove('open');
    m.querySelector('.cl-dots').setAttribute('aria-expanded', 'false');
  });
  document.addEventListener('click', e => {
    const btn = e.target.closest('.cl-dots');
    const box = btn && btn.parentElement;
    closeAll(box);
    if (!box) return;
    const open = box.classList.toggle('open');
    btn.setAttribute('aria-expanded', open);
    if (open) box.querySelector('[role=menuitem]')?.focus();
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const box = document.querySelector('.cl-more.open');
    if (box) { closeAll(); box.querySelector('.cl-dots').focus(); }
  });
})();
