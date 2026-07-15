(function () {
  var API = '/api';
  var state = { entries: [], filter: 'all', editingId: null, isNewDraft: false, currentReceipts: [] };

  function fmt(n) { return '₹' + Math.round(n || 0).toLocaleString('en-IN'); }
  function slug(s) { return String(s).replace(/\s+/g, '_'); }
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  async function api(method, url, body, isForm) {
    var opts = { method: method };
    if (body !== undefined) {
      if (isForm) {
        opts.body = body;
      } else {
        opts.headers = { 'Content-Type': 'application/json' };
        opts.body = JSON.stringify(body);
      }
    }
    var res = await fetch(API + url, opts);
    if (!res.ok) {
      var errBody = await res.json().catch(function () { return {}; });
      throw new Error(errBody.error || ('Request failed: ' + res.status));
    }
    if (res.status === 204) return null;
    return res.json();
  }

  async function loadEntries() {
    try {
      state.entries = await api('GET', '/entries');
      var banner = '';
      try {
        var config = await api('GET', '/config');
        if (config.missingPersistence) {
          banner = '<div class="fallback-banner"><span><strong>Setup incomplete:</strong> this deployment doesn\'t have a database connected yet, ' +
            'so nothing you add will be saved. Add <code>TURSO_DATABASE_URL</code> and <code>TURSO_AUTH_TOKEN</code> in your Vercel project\'s ' +
            'Environment Variables, then redeploy. See the README for setup steps.</span></div>';
        } else if (config.ephemeralWarning) {
          banner = '<div class="fallback-banner"><span><strong>Heads up:</strong> this is running on free hosting without persistent storage. ' +
            'If the app has been idle for a while, entries can reset the next time it wakes up. ' +
            'Use the <strong>Download backup</strong> button often, and re-import isn\'t automatic — keep the file somewhere safe.</span></div>';
        }
      } catch (e) {}
      document.getElementById('fallbackBanner').innerHTML = banner;
    } catch (err) {
      document.getElementById('fallbackBanner').innerHTML =
        '<div class="fallback-banner"><span>Could not reach the server at <code>/api/entries</code>. Make sure the backend is running (<code>npm start</code>) and refresh this page.</span></div>';
      state.entries = [];
    }
    render();
  }

  function computeStats() {
    var total = 0, paid = 0, pending = 0, loan = 0, personal = 0;
    state.entries.forEach(function (e) {
      var p = clamp(e.paidAmount || 0, 0, e.amount);
      total += e.amount;
      paid += p;
      pending += (e.amount - p);
      if (e.source === 'Home loan') loan += p; else personal += p;
    });
    return { total: total, paid: paid, pending: pending, loan: loan, personal: personal };
  }

  function renderStats() {
    var s = computeStats();
    document.getElementById('stats').innerHTML =
      '<div class="stat"><p class="label">Total committed</p><p class="value mono">' + fmt(s.total) + '</p></div>' +
      '<div class="stat paid"><p class="label">Paid so far</p><p class="value mono">' + fmt(s.paid) + '</p></div>' +
      '<div class="stat pending"><p class="label">Still pending</p><p class="value mono">' + fmt(s.pending) + '</p></div>' +
      '<div class="stat accent"><p class="label">Paid via home loan</p><p class="value mono">' + fmt(s.loan) + '</p></div>' +
      '<div class="stat"><p class="label">Paid via personal funds</p><p class="value mono">' + fmt(s.personal) + '</p></div>';
  }

  function renderList() {
    var wrap = document.getElementById('listWrap');
    // hide abandoned empty drafts defensively, even if the server hasn't swept them yet
    var visible = state.entries.filter(function (e) {
      return !(e.title === '' && e.amount === 0 && e.paidAmount === 0 && (!e.receipts || e.receipts.length === 0));
    });
    var items = visible.slice().sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
    if (state.filter !== 'all') {
      items = items.filter(function (e) { return e.status === state.filter; });
    }
    if (items.length === 0) {
      wrap.innerHTML = '<div class="empty"><h3>No entries yet</h3><p>Add your first flat-related expense to start tracking it.</p></div>';
      return;
    }
    var html = '<div class="list">';
    items.forEach(function (e) {
      var paid = clamp(e.paidAmount || 0, 0, e.amount);
      var pct = e.amount > 0 ? clamp((paid / e.amount) * 100, 0, 100) : 0;
      var dateStr = e.date ? new Date(e.date + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
      var categoryLabel = (e.category === 'Other' && e.categoryOther) ? e.categoryOther : e.category;
      html += '<div class="row src-' + slug(e.source) + '" data-id="' + e.id + '">' +
        '<div class="bar"></div>' +
        '<div class="body">' +
        ((e.receipts && e.receipts.length) ? '<div class="receipts-count" data-receipts="' + e.id + '"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 3h12l4 4v14H4z"/><path d="M16 3v4h4"/></svg>' + e.receipts.length + '</div>' : '') +
        '<div class="main">' +
        '<p class="title">' + escapeHtml(e.title) + '</p>' +
        '<p class="sub">' + escapeHtml(categoryLabel) + (e.paidTo ? ' <span class="dot">·</span> ' + escapeHtml(e.paidTo) : '') + (dateStr ? ' <span class="dot">·</span> ' + dateStr : '') + '</p>' +
        '<div class="progress"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
        '</div>' +
        '<div class="amt-block">' +
        '<div class="amount">' + fmt(e.amount) + '</div>' +
        (e.status === 'Partial' ? '<div class="paid-sub">' + fmt(paid) + ' paid</div>' : '') +
        '<div class="src-tag ' + slug(e.source) + '">' + e.source + '</div>' +
        '</div>' +
        '<div class="stamp ' + e.status + '">' + e.status + '</div>' +
        '<div class="actions">' +
        '<button class="icon-btn" data-edit="' + e.id + '" aria-label="Edit"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>' +
        '<button class="icon-btn" data-del="' + e.id + '" aria-label="Delete"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>' +
        '</div>' +
        '</div>' +
        '</div>';
    });
    html += '</div>';
    wrap.innerHTML = html;
  }

  function render() { renderStats(); renderList(); }

  document.getElementById('tabs').addEventListener('click', function (e) {
    var btn = e.target.closest('.tab');
    if (!btn) return;
    document.querySelectorAll('.tab').forEach(function (t) { t.classList.remove('active'); });
    btn.classList.add('active');
    state.filter = btn.dataset.filter;
    renderList();
  });

  document.getElementById('listWrap').addEventListener('click', function (e) {
    var receiptsBadge = e.target.closest('[data-receipts]');
    var edit = e.target.closest('[data-edit]');
    var del = e.target.closest('[data-del]');
    if (receiptsBadge) {
      openReceiptsViewer(receiptsBadge.dataset.receipts);
    } else if (edit) {
      openModal(edit.dataset.edit);
    } else if (del) {
      if (confirm("Delete this entry? This can't be undone.")) {
        api('DELETE', '/entries/' + del.dataset.del).then(function () {
          state.entries = state.entries.filter(function (x) { return x.id !== del.dataset.del; });
          render();
        }).catch(function (err) { alert('Could not delete: ' + err.message); });
      }
    }
  });

  function openLightbox(receipt) {
    var img = document.getElementById('lbImg');
    var pdf = document.getElementById('lbPdf');
    if (receipt.fileType === 'pdf') {
      img.style.display = 'none'; img.src = '';
      pdf.style.display = 'block'; pdf.src = receipt.url;
    } else {
      pdf.style.display = 'none'; pdf.src = '';
      img.style.display = 'block'; img.src = receipt.url;
    }
    document.getElementById('lightbox').classList.add('open');
  }
  document.getElementById('lbClose').addEventListener('click', function () {
    document.getElementById('lightbox').classList.remove('open');
    document.getElementById('lbPdf').src = '';
  });
  document.getElementById('lightbox').addEventListener('click', function (e) {
    if (e.target.id === 'lightbox') { e.currentTarget.classList.remove('open'); document.getElementById('lbPdf').src = ''; }
  });

  var rvOverlay = document.getElementById('rvOverlay');
  function openReceiptsViewer(entryId) {
    var e = state.entries.find(function (x) { return x.id === entryId; });
    if (!e) return;
    var list = document.getElementById('rvList');
    list.innerHTML = '';
    e.receipts.forEach(function (r) {
      var row = document.createElement('div');
      row.className = 'rv-item';
      row.innerHTML =
        (r.fileType === 'pdf' ? '<div class="rc-pdf">PDF</div>' : '<img src="' + r.url + '" />') +
        '<div class="rv-meta">' +
        '<p class="rv-amount">' + (r.amount ? fmt(r.amount) : 'Amount not set') + '</p>' +
        '<p class="rv-txn">' + (r.txnId ? 'Txn ID: ' + escapeHtml(r.txnId) : 'No transaction ID') + '</p>' +
        '</div>';
      row.addEventListener('click', function () { openLightbox(r); });
      list.appendChild(row);
    });
    rvOverlay.classList.add('open');
  }
  document.getElementById('rvClose').addEventListener('click', function () { rvOverlay.classList.remove('open'); });
  rvOverlay.addEventListener('click', function (e) { if (e.target === rvOverlay) rvOverlay.classList.remove('open'); });

  var overlay = document.getElementById('overlay');
  var categorySelect = document.getElementById('f_category');
  var categoryOtherField = document.getElementById('categoryOtherField');
  categorySelect.addEventListener('change', function () {
    categoryOtherField.style.display = categorySelect.value === 'Other' ? 'block' : 'none';
  });

  var amountInput = document.getElementById('f_amount');
  var paidAmountInput = document.getElementById('f_paidAmount');
  var statusPreview = document.getElementById('statusPreview');
  function updateStatusPreview() {
    var amount = parseFloat(amountInput.value) || 0;
    var paid = parseFloat(paidAmountInput.value) || 0;
    if (paid <= 0) statusPreview.textContent = 'Not paid yet';
    else if (paid >= amount && amount > 0) statusPreview.textContent = 'Fully paid';
    else statusPreview.textContent = fmt(paid) + ' of ' + fmt(amount) + ' paid';
  }
  amountInput.addEventListener('input', updateStatusPreview);
  paidAmountInput.addEventListener('input', updateStatusPreview);

  document.getElementById('useReceiptsTotalBtn').addEventListener('click', function () {
    var sum = state.currentReceipts.reduce(function (s, r) { return s + (r.amount || 0); }, 0);
    paidAmountInput.value = sum;
    updateStatusPreview();
  });

  function resetFormFields() {
    document.getElementById('entryForm').reset();
    document.getElementById('f_date').value = new Date().toISOString().slice(0, 10);
    categoryOtherField.style.display = 'none';
    document.getElementById('f_categoryOther').value = '';
    updateStatusPreview();
  }

  function renderReceiptsEditor() {
    var list = document.getElementById('receiptsList');
    list.innerHTML = '';
    document.getElementById('useReceiptsTotalBtn').style.display = state.currentReceipts.length ? 'inline' : 'none';
    state.currentReceipts.forEach(function (r) {
      var chip = document.createElement('div');
      chip.className = 'receipt-chip';
      var thumbHtml = r.fileType === 'pdf' ? '<div class="rc-pdf">PDF</div>' : '<img class="rc-thumb" src="' + (r.url || '') + '" />';
      chip.innerHTML =
        thumbHtml +
        '<div class="rc-fields">' +
        (r.uploading ? '<div class="rc-detecting"><span class="rc-spinner"></span>Uploading & reading with AI…</div>' :
          '<input class="mono rc-amount" type="number" placeholder="Amount paid" value="' + (r.amount != null ? r.amount : '') + '" />' +
          '<input class="mono rc-txn" type="text" placeholder="Transaction ID" value="' + escapeHtml(r.txnId || '') + '" />'
        ) +
        '</div>' +
        '<button type="button" class="rc-remove" aria-label="Remove receipt"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>';

      chip.querySelector('.rc-remove').addEventListener('click', function () {
        if (r.id) {
          api('DELETE', '/receipts/' + r.id).catch(function (err) { console.error(err); });
        }
        state.currentReceipts = state.currentReceipts.filter(function (x) { return x !== r; });
        renderReceiptsEditor();
      });

      if (!r.uploading) {
        var amountField = chip.querySelector('.rc-amount');
        var txnField = chip.querySelector('.rc-txn');
        function patchReceipt() {
          if (!r.id) return;
          api('PATCH', '/receipts/' + r.id, { amount: amountField.value ? parseFloat(amountField.value) : null, txnId: txnField.value })
            .catch(function (err) { console.error('Could not save receipt edit', err); });
        }
        amountField.addEventListener('input', function (ev) { r.amount = ev.target.value ? parseFloat(ev.target.value) : null; });
        amountField.addEventListener('change', patchReceipt);
        txnField.addEventListener('input', function (ev) { r.txnId = ev.target.value; });
        txnField.addEventListener('change', patchReceipt);
      }
      list.appendChild(chip);
    });
  }

  document.getElementById('btnAdd').addEventListener('click', function () { openModal(null); });
  document.getElementById('btnCancel').addEventListener('click', function () {
    if (state.isNewDraft && state.editingId) {
      api('DELETE', '/entries/' + state.editingId).catch(function () {});
    }
    closeModal();
  });
  overlay.addEventListener('click', function (e) { if (e.target === overlay) document.getElementById('btnCancel').click(); });
  function closeModal() { overlay.classList.remove('open'); }

  async function openModal(id) {
    resetFormFields();
    state.currentReceipts = [];
    renderReceiptsEditor();

    if (id) {
      var e = state.entries.find(function (x) { return x.id === id; });
      if (!e) return;
      state.editingId = id;
      state.isNewDraft = false;
      document.getElementById('modalTitle').textContent = 'Edit entry';
      document.getElementById('f_title').value = e.title;
      document.getElementById('f_category').value = e.category;
      if (e.category === 'Other') {
        categoryOtherField.style.display = 'block';
        document.getElementById('f_categoryOther').value = e.categoryOther || '';
      }
      document.getElementById('f_paidTo').value = e.paidTo || '';
      document.getElementById('f_amount').value = e.amount;
      document.getElementById('f_paidAmount').value = e.paidAmount || 0;
      document.getElementById('f_date').value = e.date || '';
      document.getElementById('f_source').value = e.source;
      document.getElementById('f_notes').value = e.notes || '';
      state.currentReceipts = (e.receipts || []).map(function (r) { return Object.assign({}, r); });
      renderReceiptsEditor();
      updateStatusPreview();
      overlay.classList.add('open');
    } else {
      document.getElementById('modalTitle').textContent = 'New entry';
      overlay.classList.add('open');
      try {
        var draft = await api('POST', '/entries', { title: '', category: 'Booking amount', amount: 0, paidAmount: 0, source: 'Home loan', date: new Date().toISOString().slice(0, 10) });
        state.editingId = draft.id;
        state.isNewDraft = true;
      } catch (err) {
        alert('Could not start a new entry: ' + err.message);
        closeModal();
      }
    }
  }

  document.getElementById('addReceiptBtn').addEventListener('click', function () {
    document.getElementById('f_bill').click();
  });

  document.getElementById('f_bill').addEventListener('change', function (e) {
    var files = Array.from(e.target.files || []);
    if (!state.editingId) { e.target.value = ''; return; }

    var placeholders = files.map(function (file) {
      return { uploading: true, fileType: file.type === 'application/pdf' ? 'pdf' : 'image', fileName: file.name };
    });
    state.currentReceipts = state.currentReceipts.concat(placeholders);
    renderReceiptsEditor();

    var form = new FormData();
    files.forEach(function (f) { form.append('files', f); });

    api('POST', '/entries/' + state.editingId + '/receipts', form, true).then(function (created) {
      // swap placeholders for real records, in order
      var pIdx = 0;
      state.currentReceipts = state.currentReceipts.map(function (r) {
        if (r.uploading && pIdx < created.length) {
          return created[pIdx++];
        }
        return r;
      });
      renderReceiptsEditor();
    }).catch(function (err) {
      alert('Could not upload receipt(s): ' + err.message);
      state.currentReceipts = state.currentReceipts.filter(function (r) { return !r.uploading; });
      renderReceiptsEditor();
    });

    e.target.value = '';
  });

  document.getElementById('entryForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var title = document.getElementById('f_title').value.trim();
    var amount = parseFloat(document.getElementById('f_amount').value);
    var paidAmount = parseFloat(document.getElementById('f_paidAmount').value) || 0;
    if (!title || isNaN(amount) || amount < 0) return;
    if (paidAmount > amount) paidAmount = amount;

    var payload = {
      title: title,
      category: document.getElementById('f_category').value,
      categoryOther: document.getElementById('f_categoryOther').value.trim(),
      paidTo: document.getElementById('f_paidTo').value.trim(),
      amount: amount,
      paidAmount: paidAmount,
      date: document.getElementById('f_date').value,
      source: document.getElementById('f_source').value,
      notes: document.getElementById('f_notes').value.trim()
    };

    var btnSave = document.getElementById('btnSave');
    btnSave.disabled = true;
    btnSave.textContent = 'Saving…';
    try {
      var saved = await api('PUT', '/entries/' + state.editingId, payload);
      var idx = state.entries.findIndex(function (x) { return x.id === saved.id; });
      if (idx > -1) state.entries[idx] = saved; else state.entries.push(saved);
      state.isNewDraft = false;
      render();
      closeModal();
    } catch (err) {
      alert('Could not save this entry: ' + err.message);
    } finally {
      btnSave.disabled = false;
      btnSave.textContent = 'Save entry';
    }
  });

  document.getElementById('btnBackup').addEventListener('click', function () {
    window.location.href = API + '/export';
  });

  loadEntries();
})();
