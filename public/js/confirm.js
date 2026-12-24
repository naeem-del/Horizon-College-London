// Styled confirmation pop-up, used instead of the browser's plain confirm() box.
//   <form data-confirm="Delete this?">            asks before the form is sent
//   <button data-confirm="Delete this?">           asks only when that button submits the form
//   data-confirm-ok="Remove learner"               optional label for the confirm button
//   window.hclConfirm(message, { ok }) -> Promise<boolean>   for pages with their own logic
(function () {
  let dlg, msgEl, okBtn, titleEl, iconEl, pending = null;

  // Close the pop-up and hand the answer back to whoever asked.
  function finish(yes) {
    if (dlg.open) dlg.close();
    const done = pending; pending = null;
    if (done) done(yes);
  }
  const DANGER = /^(delete|remove|revoke|clear|take|withdraw)\b/i;

  function build() {
    dlg = document.createElement('dialog');
    dlg.className = 'hcl-confirm';
    dlg.setAttribute('aria-labelledby', 'hcl-confirm-title');
    dlg.setAttribute('aria-describedby', 'hcl-confirm-msg');
    dlg.innerHTML =
      '<div class="hcl-confirm-body">' +
      '<div class="hcl-confirm-icon" aria-hidden="true"></div>' +
      '<h2 id="hcl-confirm-title"></h2>' +
      '<p id="hcl-confirm-msg"></p>' +
      '<div class="hcl-confirm-actions">' +
      '<button type="button" class="btn btn-line btn-sm" data-cancel>Cancel</button>' +
      '<button type="button" class="btn btn-sm" data-ok></button>' +
      '</div></div>';
    document.body.appendChild(dlg);
    msgEl = dlg.querySelector('p');
    titleEl = dlg.querySelector('h2');
    iconEl = dlg.querySelector('.hcl-confirm-icon');
    okBtn = dlg.querySelector('[data-ok]');
    okBtn.addEventListener('click', () => finish(true));
    dlg.querySelector('[data-cancel]').addEventListener('click', () => finish(false));
    // Escape key, or a click on the dimmed backdrop = cancel
    dlg.addEventListener('cancel', e => { e.preventDefault(); finish(false); });
    dlg.addEventListener('click', e => { if (e.target === dlg) finish(false); });
  }

  // Pick a short button label and a heading from the question itself.
  function labels(message, ok) {
    const verb = (String(message).match(/^\s*(\w+)/) || [])[1] || '';
    const danger = DANGER.test(message.trim());
    const v = verb.charAt(0).toUpperCase() + verb.slice(1).toLowerCase();
    const known = /^(delete|remove|revoke|clear|issue|reissue|save|take)$/i.test(verb);
    return {
      danger,
      ok: ok || (v === 'Take' ? 'Yes, take them out' : known ? v : 'Continue'),
      title: danger ? 'Are you sure?' : 'Please confirm',
    };
  }

  window.hclConfirm = function (message, opts = {}) {
    if (typeof HTMLDialogElement === 'undefined') return Promise.resolve(window.confirm(message));
    if (!dlg) build();
    const l = labels(message, opts.ok);
    msgEl.textContent = message;
    titleEl.textContent = opts.title || l.title;
    okBtn.textContent = l.ok;
    okBtn.className = 'btn btn-sm ' + (l.danger ? 'btn-danger-solid' : 'btn-navy');
    dlg.classList.toggle('danger', l.danger);
    iconEl.textContent = l.danger ? '!' : '?';
    if (pending) finish(false); // a newer question replaces an unanswered one
    dlg.showModal();
    (l.danger ? dlg.querySelector('[data-cancel]') : okBtn).focus();
    return new Promise(resolve => { pending = resolve; });
  };

  // Forms and submit buttons with data-confirm
  document.addEventListener('submit', e => {
    const form = e.target;
    const btn = e.submitter;
    const source = btn && btn.dataset.confirm ? btn : form.dataset.confirm ? form : null;
    if (!source) return;
    if (form.dataset.confirmed) { delete form.dataset.confirmed; return; }
    e.preventDefault();
    hclConfirm(source.dataset.confirm, { ok: source.dataset.confirmOk }).then(yes => {
      if (!yes) return;
      form.dataset.confirmed = '1';
      if (form.requestSubmit) form.requestSubmit(btn && form.contains(btn) ? btn : undefined);
      else form.submit();
    });
  }, true);
})();
