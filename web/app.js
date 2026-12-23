/* NAR Email Send Check — front end. Talks only to /api/check on the same origin. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const ITERABLE_PROFILE = 'https://app.iterable.com/users/profiles?email=';

  let lastResults = [];
  let selectedCampaign = null; // { id, name, startAt }
  let accessCode = sessionStorage.getItem('esc-code') || '';

  // ---------- tabs ----------
  const tabs = $$('.tab');
  tabs.forEach(t => t.addEventListener('click', () => {
    tabs.forEach(x => { x.setAttribute('aria-selected', x === t); $('#' + x.getAttribute('aria-controls')).hidden = x !== t; });
    (t.id === 'tab-single' ? $('#email') : $('#list')).focus();
  }));

  // ---------- single ----------
  $('#panel-single').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#email').value;
    if (!email.trim()) return;
    await run([email], 'single');
  });

  // ---------- list ----------
  const listEl = $('#list');
  const parseList = (text) => [...new Set(text.split(/[\s,;]+/).map(s => s.trim().toLowerCase()).filter(s => s.includes('@')))];
  const updateCount = () => {
    const n = parseList(listEl.value).length;
    $('#list-count').textContent = n + (n === 1 ? ' address' : ' addresses') + ' · duplicates and blank lines are dropped · up to 200 at a time';
    $('#list-submit').textContent = n ? 'Check ' + n + ' email' + (n === 1 ? '' : 's') : 'Check emails';
  };
  listEl.addEventListener('input', updateCount);
  $('#csv').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const text = await f.text();
    // pull anything that looks like an email from any column
    const found = text.match(/[^\s,;"']+@[^\s,;"']+\.[^\s,;"']+/g) || [];
    listEl.value = [...new Set(found.map(s => s.toLowerCase()))].join('\n');
    updateCount();
    e.target.value = '';
  });
  $('#panel-list').addEventListener('submit', async (e) => {
    e.preventDefault();
    const emails = parseList(listEl.value).slice(0, 200);
    if (!emails.length) return;
    await run(emails, 'batch');
  });

  // ---------- gate ----------
  const gate = $('#gate'), gateErr = $('#gate-err'), gateInput = $('#gate-code'), appMain = $('main');
  gate.addEventListener('cancel', e => e.preventDefault()); // Esc doesn't dismiss
  async function verify(code) {
    const r = await fetch('/api/verify', { headers: code ? { 'x-access-code': code } : {} });
    if (!r.ok) return false;
    const j = await r.json().catch(() => null);
    return Boolean(j && j.ok === true);
  }
  function askCode() {
    appMain.hidden = true;
    return new Promise(resolve => {
      gateErr.hidden = true; gateInput.value = '';
      if (!gate.open) gate.showModal();
      gateInput.focus();
      const form = $('#gate-form');
      const onSubmit = async (e) => {
        e.preventDefault();
        const code = gateInput.value.trim();
        if (!code) return;
        $('#gate-btn').disabled = true;
        const ok = await verify(code).catch(() => false);
        $('#gate-btn').disabled = false;
        if (!ok) { gateErr.hidden = false; gateInput.select(); return; }
        accessCode = code; sessionStorage.setItem('esc-code', code);
        form.removeEventListener('submit', onSubmit);
        gate.close(); appMain.hidden = false; $('#email').focus();
        resolve(code);
      };
      form.addEventListener('submit', onSubmit);
    });
  }

  // ---------- campaign picker ----------
  const campIn = $('#campaign'), campList = $('#campaign-list'), campClear = $('#campaign-clear');
  let campTimer = null, campItems = [], campIdx = -1;
  const fmtCamp = (c) => (c.startAt ? new Date(c.startAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'not scheduled') + (c.campaignState ? ' · ' + c.campaignState : '');
  function closeCamp() { campList.hidden = true; campIn.setAttribute('aria-expanded', 'false'); campIdx = -1; }
  function setCampaign(c) {
    selectedCampaign = c ? { id: c.id, name: c.name, startAt: c.startAt } : null;
    campIn.value = c ? c.name + '  (#' + c.id + ')' : '';
    campIn.classList.toggle('has-campaign', !!c);
    campClear.hidden = !c;
    closeCamp();
  }
  async function searchCamp(q) {
    try {
      const r = await fetch('/api/campaigns?q=' + encodeURIComponent(q), { headers: authHeaders() });
      if (r.status === 401) { await askCode(); return searchCamp(q); }
      const j = await r.json();
      campItems = j.campaigns || [];
      campList.innerHTML = campItems.length
        ? campItems.map((c, i) => '<li role="option" data-i="' + i + '" aria-selected="false"><span class="n">' + esc(c.name) + '</span><span class="m">' + esc(fmtCamp(c)) + ' · #' + c.id + '</span></li>').join('')
        : '<li class="empty">No campaigns match “' + esc(q) + '” in the 500 most recent</li>';
      campList.hidden = false; campIn.setAttribute('aria-expanded', 'true'); campIdx = -1;
    } catch (e) { campList.innerHTML = '<li class="empty">Couldn’t load campaigns: ' + esc(e.message) + '</li>'; campList.hidden = false; }
  }
  campIn.addEventListener('input', () => {
    if (selectedCampaign) { selectedCampaign = null; campIn.classList.remove('has-campaign'); campClear.hidden = true; }
    clearTimeout(campTimer);
    const q = campIn.value.trim();
    if (q.length < 2) { closeCamp(); return; }
    campTimer = setTimeout(() => searchCamp(q), 220);
  });
  campIn.addEventListener('focus', () => { if (!selectedCampaign && campIn.value.trim().length >= 2 && campItems.length) { campList.hidden = false; } });
  campIn.addEventListener('keydown', (e) => {
    if (campList.hidden) return;
    const opts = $$('li[role=option]', campList);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); campIdx = (campIdx + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length; opts.forEach((o, i) => o.setAttribute('aria-selected', i === campIdx)); opts[campIdx]?.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter' && campIdx >= 0) { e.preventDefault(); setCampaign(campItems[campIdx]); }
    else if (e.key === 'Escape') closeCamp();
  });
  campList.addEventListener('mousedown', (e) => { const li = e.target.closest('li[role=option]'); if (li) { e.preventDefault(); setCampaign(campItems[+li.dataset.i]); } });
  campClear.addEventListener('click', () => { setCampaign(null); campIn.focus(); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.picker')) closeCamp(); });

  // ---------- API ----------
  const authHeaders = () => accessCode ? { 'x-access-code': accessCode } : {};
  async function api(emails) {
    const res = await fetch('/api/check', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ emails, campaignId: selectedCampaign ? selectedCampaign.id : undefined }),
    });
    if (res.status === 401) { await askCode(); return api(emails); }
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || ('HTTP ' + res.status));
    return res.json();
  }

  async function run(emails, mode) {
    const status = $('#status'), results = $('#results');
    status.hidden = false; status.className = 'status';
    status.innerHTML = '<span class="spinner" aria-hidden="true"></span> Checking ' + emails.length + (emails.length === 1 ? ' email' : ' emails') + ' in Iterable…';
    results.hidden = true; results.innerHTML = '';
    $$('button[type=submit]').forEach(b => b.disabled = true);
    const t0 = performance.now();
    try {
      const data = await api(emails);
      lastResults = data.results;
      status.hidden = true;
      results.hidden = false;
      if (mode === 'single' && data.results.length === 1) results.appendChild(renderResult(data.results[0]));
      else results.appendChild(renderBatch(data.results, (performance.now() - t0) / 1000));
      results.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      status.className = 'status err';
      status.textContent = 'Couldn’t complete the check: ' + err.message;
    } finally {
      $$('button[type=submit]').forEach(b => b.disabled = false);
    }
  }

  // ---------- rendering ----------
  const fmtDate = (ms, withTime) => ms ? new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit' } : { timeZone: 'UTC' }) }) : '';
  const fmtShort = (ms) => ms ? new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const ICON_PASS = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#077A8A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Pass"><circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/></svg>';
  const ICON_FAIL = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#CF1F28" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Fail"><circle cx="12" cy="12" r="10"/><path d="M12 7v6"/><path d="M12 16.5h.01"/></svg>';
  const ICON_SOME = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#004282" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Partial"><circle cx="12" cy="12" r="10"/><path d="M8 12h8"/></svg>';

  function reasonLine(r) {
    if (r.campaign) return r.campaign.headline + (r.campaign.kind === 'skipped' || r.campaign.kind === 'optout' ? ' — ' + r.campaign.detail : '');
    if (r.status === 'Not in Iterable') return 'No profile for this address';
    if (r.status === 'Invalid email') return 'Address failed Iterable’s format check';
    if (r.status === 'Error') return r.error || 'Lookup failed';
    const bad = r.checks.filter(c => !c.pass && c.id !== 'skips');
    if (!bad.length) {
      const sk = r.checks.find(c => c.id === 'skips');
      return sk && !sk.pass ? sk.summary : 'No blockers found — check send and delivery events on the profile';
    }
    return bad.map(c => c.summary).join(' · ');
  }

  function renderResult(r, compact) {
    const node = $('#tpl-result').content.firstElementChild.cloneNode(true);
    if (compact) node.classList.add('compact');
    $('.email', node).textContent = r.email;
    $('.sub', node).textContent = (r.exists ? 'Profile exists' : r.status === 'Error' ? 'Lookup failed' : 'No profile') + ' · Checked ' + fmtDate(r.checkedAt, true) + (r.profile?.signupDate ? ' · Signed up ' + fmtDate(Date.parse(r.profile.signupDate)) : '');
    const chip = $('.chip', node); chip.textContent = r.status; chip.dataset.s = r.status;

    if (r.campaign) {
      const v = $('.verdict', node); v.hidden = false; v.dataset.kind = r.campaign.kind;
      $('.v-kind', v).textContent = ({ bounced: 'Bounced', delivered: 'Delivered', sent: 'Sent · no bounce', skipped: 'Skipped', optout: 'Opted out', suppressed: 'Suppressed', notsent: 'Not sent', future: 'Not yet sent', noprofile: 'No profile' })[r.campaign.kind] || r.campaign.kind;
      $('.v-head', v).textContent = r.campaign.headline;
      $('.v-detail', v).textContent = r.campaign.detail;
      const bits = ['<b>' + esc(r.campaign.name) + '</b> · #' + r.campaign.id];
      if (r.campaign.messageType) bits.push('message type <b>' + esc(r.campaign.messageType) + '</b>');
      if (r.campaign.channel) bits.push('channel <b>' + esc(r.campaign.channel) + '</b>' + (r.campaign.channelKind === 'transactional' ? ' (transactional)' : ''));
      if (r.campaign.startAt) bits.push('sent ' + esc(fmtDate(r.campaign.startAt, true)));
      $('.v-camp', v).innerHTML = bits.join(' · ');
    }

    const ul = $('.checks', node);
    if (!r.checks.length) {
      ul.innerHTML = '<li><span>' + ICON_FAIL + '</span><div><div class="name">' + esc(r.status) + '</div><div class="why">' + esc(reasonLine(r)) + '</div></div></li>';
    } else {
      ul.innerHTML = '<li class="pass"><span>' + ICON_PASS + '</span><div><div class="name">Profile in Iterable</div><div class="why">Found by email' + (r.profile?.signupDate ? ' · signed up ' + esc(fmtDate(Date.parse(r.profile.signupDate))) : '') + '</div></div></li>' +
        r.checks.map(c => {
          const cls = c.pass ? 'pass' : c.blocks === 'some' || c.id === 'skips' ? 'some' : 'fail';
          const icon = c.pass ? ICON_PASS : cls === 'some' ? ICON_SOME : ICON_FAIL;
          let extra = '';
          if (c.id === 'optouts' && !c.pass) {
            const d = c.detail, relC = r.campaign?.channelId, relT = r.campaign?.messageTypeId;
            const tx = (x) => (x.id === relC ? '<span class="hl">' : '') + esc(x.name) + (x.kind === 'transactional' ? ' <em>(transactional)</em>' : '') + (x.id === relC ? ' ← this campaign</span>' : '');
            const outList = d.channels.map(tx).join(', ');
            const inList = d.subscribedChannels.map(tx).join(', ');
            if (d.channels.length > d.totalChannels / 2) {
              const relIn = relC != null && d.channels.some(x => x.id === relC);
              extra = '<div class="keep"><b>Still subscribed to:</b> ' + (inList || '<em>nothing</em>') + '</div>' +
                      '<details class="more"' + (relIn ? ' open' : '') + '><summary>' + (relIn ? 'The ' : 'Show the ') + d.channels.length + ' opted-out channels' + (relIn ? ' (includes this campaign’s)' : '') + '</summary><div>' + outList + '</div></details>';
            } else {
              extra = '<div class="keep"><b>Opted out of:</b> ' + outList + '</div>';
            }
            if (d.messageTypes.length) {
              const mt = d.messageTypes.map(x => (x.id === relT ? '<span class="hl">' : '') + esc(x.name) + (x.channel ? ' <span class="dim">(' + esc(x.channel) + ')</span>' : '') + (x.id === relT ? ' ← this campaign</span>' : '')).join(', ');
              extra += d.messageTypes.length > 6
                ? '<details class="more"><summary>Show the ' + d.messageTypes.length + ' opted-out message types</summary><div>' + mt + '</div></details>'
                : '<div class="keep"><b>Message types opted out:</b> ' + mt + '</div>';
            }
          }
          if (c.id === 'skips' && !c.pass) {
            extra = '<div class="skips">' + c.detail.slice(0, 10).map(s => '<span>' + esc(fmtShort(s.when)) + '</span><span><b>' + esc(s.reason) + '</b>' + (s.campaignName ? ' · ' + esc(s.campaignName) : s.campaignId ? ' · campaign ' + esc(s.campaignId) : '') + '</span>').join('') + '</div>';
          }
          return '<li class="' + cls + '"><span>' + icon + '</span><div><div class="name">' + esc(c.label) + '</div><div class="why">' + esc(c.summary) + '</div>' + extra + '</div></li>';
        }).join('');
    }

    if (r.checks.length) {
      const help = document.createElement('li');
      help.className = 'help';
      help.innerHTML = '<span></span><details><summary>What these checks mean</summary><dl>' +
        '<dt>Suppression lists</dt><dd>A flag someone put on this person (Global Unsubscribes, fed by the M1 flag). Blocks all mail.</dd>' +
        '<dt>Bounces</dt><dd>The mailbox rejected us. A hard bounce means the address is dead; repeated soft bounces mean it probably is. Blocks all mail unless they’ve opened or clicked in the last 6 months.</dd>' +
        '<dt>Typo / fake domain</dt><dd>The address itself can’t deliver (gmial.com, test@…). Pattern-matched, nobody flagged it. Blocks all mail.</dd>' +
        '<dt>Opt-outs</dt><dd>What the member chose not to receive. Only blocks those channels or message types.</dd>' +
        '<dt>Skipped sends</dt><dd>Times Iterable decided not to send a specific message, with its reason — frequency cap, unsubscribed, bounce exclusion, duplicate.</dd>' +
        '</dl></details>';
      ul.appendChild(help);
    }

    const ol = $('.next ol', node);
    ol.innerHTML = (r.nextSteps || []).map(s => '<li>' + esc(s) + '</li>').join('');
    const open = $('.open', node);
    if (r.exists) open.href = ITERABLE_PROFILE + encodeURIComponent(r.email); else open.remove();

    const ev = $('.events', node);
    if (r.activity?.length) {
      ev.innerHTML = r.activity.map(a => {
        const label = { emailSend: 'Email send', emailBounce: 'Email bounce', emailOpen: 'Email open', emailClick: 'Email click', emailSendSkip: 'Send skipped', emailUnSubscribe: 'Unsubscribe', emailSubscribe: 'Subscribe', emailComplaint: 'Spam complaint' }[a.type] || a.type;
        const cls = a.type === 'emailBounce' || a.type === 'emailComplaint' ? 'bad' : a.type === 'emailSendSkip' ? 'skip' : '';
        return '<div><span class="' + cls + '">' + esc(label) + (a.reason && a.type !== 'emailBounce' ? ' · ' + esc(a.reason) : '') + (a.campaignName ? ' · ' + esc(a.campaignName) : '') + '</span><time>' + esc(fmtShort(a.when)) + '</time></div>';
      }).join('');
    } else {
      ev.innerHTML = '<div><span style="color:var(--g500)">No sends, bounces, opens or skips on record</span></div>';
    }
    const n = r.meta?.eventsFetched;
    if (typeof n === 'number') {
      const kinds = r.meta.eventKinds || {};
      const known = ['emailSend','emailBounce','emailOpen','emailClick','emailSendSkip','emailUnSubscribe','emailSubscribe','emailComplaint'];
      const other = Object.keys(kinds).filter(k => !known.includes(k));
      const src = r.meta.source || 'recent';
      $('.activity .foot', node).textContent = src === 'export'
        ? 'Full history pulled: ' + n + ' events'
        : n + ' most recent event' + (n === 1 ? '' : 's') + ' scanned' + (n >= 200 ? ' (list-sync events fill the window; full history is pulled automatically when needed)' : '');
    }

    $('.print-one', node).addEventListener('click', () => printOnly(node));
    $('.csv-one', node).addEventListener('click', () => downloadCsv([r]));
    return node;
  }

  function renderBatch(results, secs) {
    const wrap = document.createElement('section');
    const byCampaign = results.some(r => r.campaign);
    const KINDS = { bounced: ['Bounced', 'var(--apricot)'], skipped: ['Skipped by Iterable', 'var(--light-blue)'], optout: ['Opted out', 'var(--light-blue)'], suppressed: ['Suppressed', 'var(--apricot)'], sent: ['Sent, no bounce', '#F5D77A'], delivered: ['Delivered', '#9BD3C7'], notsent: ['Not in send', 'var(--g300)'], future: ['Not yet sent', 'var(--g300)'], noprofile: ['Not in Iterable', 'var(--canary)'] };
    const count = (s) => byCampaign ? results.filter(r => r.campaign?.kind === s).length : results.filter(r => r.status === s).length;
    const errored = results.filter(r => r.status === 'Invalid email' || r.status === 'Error').length;
    const when = fmtDate(Date.now(), true);
    wrap.innerHTML =
      '<div class="summary">' +
        '<div class="summary-head"><h2 data-when="' + esc(when) + '">Results · ' + results.length + ' checked in ' + secs.toFixed(1) + 's' + (selectedCampaign ? ' · ' + esc(selectedCampaign.name) : '') + '</h2>' +
        '<div class="pills" role="group" aria-label="Filter results"></div></div>' +
        '<div class="stats">' +
          (byCampaign
            ? Object.keys(KINDS).filter(k => count(k)).map(k => stat(KINDS[k][0], count(k), KINDS[k][1])).join('')
            : stat('Suppressed', count('Suppressed'), 'var(--apricot)') +
              stat('Partial opt-outs', count('Partial opt-outs'), 'var(--light-blue)') +
              stat('No suppression found', count('No suppression found'), 'var(--g300)') +
              stat('Not in Iterable', count('Not in Iterable'), 'var(--canary)')) +
          stat('Invalid or errored', errored, 'var(--midnight)') +
        '</div></div>' +
      '<div class="card"><div class="table-wrap"><table class="t"><thead><tr><th style="width:4%"></th><th style="width:30%">Email</th><th style="width:18%">Status</th><th>Reason</th></tr></thead><tbody></tbody></table></div>' +
      '<div class="batch-foot"><span class="hint">Click a row for every check. Results aren’t saved — they clear when you leave the page.</span><div class="row"><button class="ghost print-all" type="button">Print / PDF</button><button class="ghost csv-all" type="button">Download CSV</button></div></div></div>';

    const tbody = $('tbody', wrap);
    results.forEach((r, i) => {
      const tr = document.createElement('tr');
      const key = byCampaign ? (r.campaign?.kind || r.status) : r.status;
      const chipLabel = byCampaign && r.campaign ? (KINDS[r.campaign.kind]?.[0] || r.campaign.kind) : r.status;
      const chipKind = byCampaign && r.campaign ? ({ bounced: 'Suppressed', suppressed: 'Suppressed', skipped: 'Partial opt-outs', optout: 'Partial opt-outs', noprofile: 'Not in Iterable', delivered: 'Delivered', sent: 'Sent' })[r.campaign.kind] || '' : r.status;
      tr.className = 'rowbtn'; tr.dataset.status = key; tr.setAttribute('aria-expanded', 'false'); tr.tabIndex = 0;
      tr.innerHTML = '<td><svg class="caret" viewBox="0 0 24 24" fill="none" stroke="#3D4855" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></td><td style="font-weight:500">' + esc(r.email) + '</td><td><span class="chip" data-s="' + esc(chipKind) + '">' + esc(chipLabel) + '</span></td><td>' + esc(reasonLine(r)) + '</td>';
      const ex = document.createElement('tr'); ex.className = 'expand'; ex.hidden = true; ex.dataset.status = r.status;
      const td = document.createElement('td'); td.colSpan = 4; ex.appendChild(td);
      const toggle = () => { const open = tr.getAttribute('aria-expanded') === 'true'; tr.setAttribute('aria-expanded', !open); ex.hidden = open; if (!open && !td.children.length) td.appendChild(renderResult(r)); };
      tr.addEventListener('click', toggle);
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
      tbody.append(tr, ex);
      if (i === 0 && r.status !== 'No suppression found') toggle();
    });

    // filters
    const pills = $('.pills', wrap);
    const statuses = ['All', ...(byCampaign ? Object.keys(KINDS) : ['Suppressed', 'Partial opt-outs', 'No suppression found', 'Not in Iterable', 'Invalid email', 'Error']).filter(s => count(s))];
    statuses.forEach(s => {
      const b = document.createElement('button'); b.className = 'pill'; b.type = 'button'; b.setAttribute('aria-pressed', s === 'All');
      b.textContent = s === 'All' ? 'All ' + results.length : (byCampaign ? KINDS[s][0] : s) + ' ' + count(s);
      b.addEventListener('click', () => {
        $$('.pill', pills).forEach(p => p.setAttribute('aria-pressed', p === b));
        $$('tr.rowbtn', tbody).forEach(tr => { const show = s === 'All' || tr.dataset.status === s; tr.hidden = !show; if (!show) { tr.nextElementSibling.hidden = true; tr.setAttribute('aria-expanded', 'false'); } });
      });
      pills.appendChild(b);
    });

    $('.print-all', wrap).addEventListener('click', () => printBatch(results));
    $('.csv-all', wrap).addEventListener('click', () => downloadCsv(results));
    return wrap;
  }

  function stat(label, n, color) {
    return '<div class="stat" style="border-top-color:' + color + '"><b>' + n + '</b><span>' + esc(label) + '</span></div>';
  }

  // ---------- export ----------
  function csvRows(results) {
    const head = ['email', 'checked', 'exists', 'status', 'campaign', 'campaign_outcome', 'campaign_detail', 'reasons', 'opt_out_channels', 'opt_out_message_types', 'skipped_sends', 'next_steps'];
    const rows = results.map(r => {
      const oo = r.checks?.find(c => c.id === 'optouts');
      const sk = r.checks?.find(c => c.id === 'skips');
      return [
        r.email, new Date(r.checkedAt).toISOString(), r.exists === null ? '' : r.exists ? 'yes' : 'no', r.status,
        r.campaign ? r.campaign.name + ' (#' + r.campaign.id + ')' : '', r.campaign ? r.campaign.headline : '', r.campaign ? r.campaign.detail : '',
        r.checks?.length ? r.checks.filter(c => !c.pass && c.id !== 'skips' && c.id !== 'optouts').map(c => c.summary).join('; ') : reasonLine(r),
        oo ? oo.detail.channels.map(x => x.name).join('; ') : '',
        oo ? oo.detail.messageTypes.map(x => x.name).join('; ') : '',
        sk ? sk.detail.map(s => new Date(s.when).toISOString().slice(0, 10) + ' ' + s.reason + (s.campaignName ? ' (' + s.campaignName + ')' : '')).join('; ') : '',
        (r.nextSteps || []).join('; '),
      ];
    });
    return [head, ...rows];
  }
  function downloadCsv(results) {
    const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const csv = csvRows(results).map(r => r.map(q).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'email-send-check-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.csv';
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function printOnly(node) {
    const others = $$('#results > *').filter(x => !x.contains(node));
    others.forEach(x => x.style.display = 'none');
    const wasCompact = node.classList.contains('compact'); node.classList.remove('compact');
    window.print();
    others.forEach(x => x.style.display = '');
    if (wasCompact) node.classList.add('compact');
  }
  function printBatch(results) {
    // expand every row so the PDF has full detail, then restore
    const rows = $$('tr.rowbtn'); const state = rows.map(tr => tr.getAttribute('aria-expanded'));
    rows.forEach((tr, i) => { const ex = tr.nextElementSibling; if (!ex.firstElementChild.children.length) ex.firstElementChild.appendChild(renderResult(results[i])); });
    const sheet = document.createElement('style'); sheet.media = 'print'; sheet.textContent = '.t tr.expand{display:table-row !important}.t tr.expand[hidden]{display:table-row !important}';
    document.head.appendChild(sheet);
    window.print();
    sheet.remove();
  }

  // ---------- boot ----------
  (async () => {
    try {
      const h = await (await fetch('/api/health')).json();
      if (h.gated) {
        if (accessCode && await verify(accessCode)) { $('#email').focus(); return; }
        sessionStorage.removeItem('esc-code'); accessCode = '';
        askCode();
      } else $('#email').focus();
    } catch { $('#email').focus(); }
  })();
})();
