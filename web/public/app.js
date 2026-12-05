// What If Studio — Slack-inspired frontend. Zero framework, zero build step.

const S = {
  authenticated: false,
  authRequired: true,
  theme: document.documentElement.dataset.theme || 'dark',
  search: '',
  showArchivedProjects: false,
  showArchivedThreads: false,
  deliverablesCollapsed: false,
  deliverablesCount: 0,
  presets: {},
  modelsByProvider: {},
  settings: null,
  projects: [],
  project: null,
  threads: [],
  thread: null,
  running: false,
  startedAt: null,
  elapsedMs: 0,
  timerInterval: null,
  es: null,
  lastSeq: 0,
  bootId: null,
  selectGen: 0,
  delivGen: 0,
  live: null,
  lastMsgRole: null,
  lastMsgTs: 0,
};

const $ = (sel) => document.querySelector(sel);

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function normSearch(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function fmtClock(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function fmtDuration(ms) {
  if (!ms || ms < 500) return '';
  const totalSec = Math.max(1, Math.round(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function fmtTime(iso) {
  if (!iso) {
    const now = new Date();
    return now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  const sameDay =
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate();
  const hhmm = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return hhmm;
  return `${d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })} ${hhmm}`;
}

/** Lightweight safe Markdown renderer for Slack-style messages. */
function md(src) {
  const out = [];
  const parts = String(src ?? '').split(/```/);
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      const body = part.replace(/^[a-zA-Z0-9_-]*\n/, '');
      out.push(`<pre>${esc(body.trimEnd())}</pre>`);
      return;
    }
    let html = esc(part);
    html = html.replace(/`([^`\n]+)`/g, (_, c) => `<code>${c}</code>`);
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/^(#{1,3}) (.*)$/gm, (_, _h, t) => `<h3>${t}</h3>`);
    html = html.replace(/(https?:\/\/[^\s<)]+)/g, '<a href="$1" target="_blank" rel="noreferrer">$1</a>');
    out.push(html);
  });
  return out.join('');
}

// ------------------------------------------------------------------ theme
function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  S.theme = next;
  document.documentElement.dataset.theme = next;
  localStorage.setItem('whatif.theme', next);
  const icon = $('#theme-icon');
  const label = $('#theme-label');
  const btn = $('#theme-toggle');
  if (next === 'light') {
    if (icon) icon.textContent = '🌙';
    if (label) label.textContent = 'Sombre';
    if (btn) btn.title = 'Passer au mode sombre';
  } else {
    if (icon) icon.textContent = '☀️';
    if (label) label.textContent = 'Clair';
    if (btn) btn.title = 'Passer au mode clair';
  }
  const sel = $('#s-theme');
  if (sel && sel.value !== next) sel.value = next;
}

applyTheme(S.theme);

$('#theme-toggle')?.addEventListener('click', () => {
  applyTheme(S.theme === 'dark' ? 'light' : 'dark');
});

// ------------------------------------------------------------------ mobile drawer
function closeMobileSidebar() {
  $('#sidebar')?.classList.remove('open');
  const bd = $('#sidebar-backdrop');
  if (bd) bd.hidden = true;
}

$('#mobile-menu-btn')?.addEventListener('click', () => {
  const sb = $('#sidebar');
  const bd = $('#sidebar-backdrop');
  const willOpen = !sb.classList.contains('open');
  sb.classList.toggle('open', willOpen);
  if (bd) bd.hidden = !willOpen;
});
$('#sidebar-backdrop')?.addEventListener('click', closeMobileSidebar);

// ------------------------------------------------------------------ lightbox
function openLightbox(src, caption = '') {
  const dlg = $('#lightbox');
  if (!dlg) return;
  $('#lightbox-img').src = src;
  $('#lightbox-img').alt = caption;
  $('#lightbox-caption').textContent = caption;
  $('#lightbox-open').href = src;
  dlg.showModal();
}

$('#lightbox-close')?.addEventListener('click', () => $('#lightbox')?.close());
$('#lightbox')?.addEventListener('click', (e) => {
  if (e.target.id === 'lightbox' || e.target.classList.contains('lightbox-stage')) {
    $('#lightbox').close();
  }
});

// ------------------------------------------------------------------ API
async function api(path, opts = {}) {
  const url = new URL(path, location.origin);
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...opts,
    headers: {
      'content-type': 'application/json',
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body.error) msg = body.error;
    } catch {}
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

function fileUrl(rel) {
  const url = new URL('/api/file', location.origin);
  url.searchParams.set('project', S.project?.id ?? '');
  url.searchParams.set('path', rel);
  return url.toString();
}

// ------------------------------------------------------------------ messages & tools
const messagesBox = () => $('#messages');

function scrollDown() {
  const box = messagesBox();
  box.scrollTop = box.scrollHeight;
}

function resetFeedGrouping() {
  S.lastMsgRole = null;
  S.lastMsgTs = 0;
}

function messageRow(role, text, createdAt) {
  const ts = createdAt ? Date.parse(createdAt) || Date.now() : Date.now();
  const timeStr = fmtTime(createdAt);
  const compact = S.lastMsgRole === role && ts - S.lastMsgTs < 5 * 60 * 1000;
  S.lastMsgRole = role;
  S.lastMsgTs = ts;

  const isUser = role === 'user';
  if (compact) {
    return el(
      'div',
      { class: `msg-row ${role} compact` },
      el('div', { class: 'msg-gutter', text: timeStr.slice(-5) }),
      el('div', { class: 'msg-main' }, el('div', { class: 'msg-body bubble', html: md(text) })),
    );
  }

  return el(
    'div',
    { class: `msg-row ${role}` },
    el('div', { class: 'msg-avatar', text: isUser ? 'VO' : 'WI' }),
    el(
      'div',
      { class: 'msg-main' },
      el(
        'div',
        { class: 'msg-header' },
        el('span', { class: 'msg-author', text: isUser ? 'Vous' : 'What If Studio' }),
        !isUser ? el('span', { class: 'msg-role-badge', text: 'Agent' }) : null,
        el('span', { class: 'msg-time', text: timeStr }),
      ),
      el('div', { class: 'msg-body bubble', html: md(text) }),
    ),
  );
}

function artifactsRow(artifacts) {
  if (!artifacts?.length) return null;
  const row = el('div', { class: 'artifacts' });
  for (const a of artifacts) {
    const url = fileUrl(a.path);
    if (a.kind === 'image') {
      row.append(
        el('img', {
          src: url,
          alt: a.path,
          title: `${a.path} (cliquer pour agrandir)`,
          onclick: (e) => {
            e.preventDefault();
            openLightbox(url, a.path);
          },
        }),
      );
    } else if (a.kind === 'video') {
      row.append(el('video', { src: url, controls: true, preload: 'metadata' }));
    } else {
      row.append(el('a', { class: 'artifact-file', href: url, target: '_blank', text: `📄 ${a.path}` }));
    }
  }
  return row;
}

function prettyToolName(rawName, input) {
  const step = input?.step ? ` · ${input.step}` : '';
  const target = input?.path ? ` · ${input.path}` : input?.episode ? ` · ${input.episode}` : '';
  if (rawName.startsWith('whatif_run')) return rawName.includes('(') ? rawName : `pipeline${step || target}`;
  if (rawName === 'whatif_new') return `scaffold${target}`;
  if (rawName === 'view_image') return `inspection visuelle${target}`;
  if (rawName === 'write_file') return `écriture${target}`;
  if (rawName === 'edit_file') return `édition${target}`;
  if (rawName === 'read_file') return `lecture${target}`;
  if (rawName === 'repo_map' || rawName === 'list_files') return `exploration${target}`;
  return `${rawName}${step || target}`;
}

function toolCard({ name, ok, summary, artifacts, credits, durationMs, input, pending }) {
  const state = pending ? 'running' : ok ? 'ok' : 'fail';
  const iconChar = pending ? '●' : ok ? '✓' : '✕';
  const statusLabel = pending ? 'en cours…' : ok ? 'terminé' : 'échec';
  const card = el('details', { class: `tool ${state}`, dataset: { tool: name } });
  const head = el(
    'summary',
    {},
    el('span', { class: 'tool-icon', text: iconChar }),
    el('span', { class: 'name', text: prettyToolName(name, input) }),
    el('span', { class: 'status', text: statusLabel }),
    el(
      'span',
      { class: 'meta' },
      credits ? el('span', { text: `${credits} cr` }) : null,
      durationMs ? el('span', { text: `${(durationMs / 1000).toFixed(1)}s` }) : null,
      el('span', { class: 'expand-hint', text: '▸' }),
    ),
  );
  card.append(head);
  if (input !== undefined) card.append(el('pre', { text: `args: ${JSON.stringify(input, null, 2)}` }));
  if (summary) card.append(el('pre', { text: summary }));
  const arts = artifactsRow(artifacts);
  if (arts) card.append(arts);
  return el('div', { class: 'tool-wrap' }, card);
}

function renderMessage(m) {
  const box = messagesBox();
  const payload = m.payload || null;
  if (m.role === 'tool') {
    box.append(
      toolCard({
        name: payload?.name ?? 'tool',
        input: payload?.input,
        ok: payload?.ok !== false,
        summary: String(m.content ?? '').replace(/^(ok|ERROR)\n/, ''),
        artifacts: payload?.artifacts ?? [],
        credits: payload?.credits ?? 0,
        durationMs: payload?.durationMs,
      }),
    );
    return;
  }
  if (m.role === 'assistant') {
    if (m.content && m.content.trim()) {
      box.append(messageRow('assistant', m.content, m.created_at));
    } else {
      // Ensure subsequent assistant replies keep their header if this turn was tool-only
      S.lastMsgRole = 'assistant';
      S.lastMsgTs = Date.now();
    }
    return;
  }
  box.append(messageRow('user', m.content, m.created_at));
}

function fillPrompt(text, autoSubmit = false) {
  const input = $('#input');
  if (!input) return;
  input.value = text;
  autoResizeInput();
  input.focus();
  if (autoSubmit && S.thread && !S.running) {
    $('#composer').requestSubmit();
  }
}

function renderChannelIntro(hasMessages) {
  if (!S.project) return;
  const box = messagesBox();
  const threadTitle = S.thread ? S.thread.title || 'Nouvelle conversation' : 'Aucune conversation active';
  const intro = el(
    'div',
    { class: 'channel-intro' },
    el('h2', {}, el('span', { class: 'muted', text: '#' }), S.project.name),
    el(
      'p',
      {
        text: S.thread
          ? `Conversation « ${threadTitle} » · Dossier ${S.project.id}`
          : `Aucune conversation active dans ce projet. Crée une nouvelle conversation avec « ＋ » à gauche.`,
      },
    ),
  );

  if (S.thread && !hasMessages) {
    intro.append(
      el(
        'div',
        { class: 'quick-prompts' },
        ...[
          ['🎬 Nouvel épisode (ID vidéo)', 'Importer une voix :8005 et écrire son script de tournage.', null],
          ['📊 Où en est le projet', 'Les étapes faites, à refaire, et la suivante.', "Fais le point avec film_status : étapes faites, à refaire, et ce qu'il reste à faire."],
          ['🎞 Lire le découpage', 'Les plans, leur durée, ce qu’on voit et ce qu’on entend.', 'Résume le découpage de tournage.json plan par plan : durée, cadre, mouvement, qui fait quoi, sons.'],
          ['🧍 La distribution', 'Tailles, corpulences, tenues de chaque personnage.', 'Présente la distribution de tournage.json : âge, taille, corpulence et allure de chaque personnage, et dis-moi si un corps te semble peu crédible.'],
        ].map(([title, sub, prompt]) =>
          el('button', { type: 'button', class: 'prompt-card', onclick: () => (prompt ? fillPrompt(prompt) : openNewProject()) }, el('strong', { text: title }), el('span', { text: sub })),
        ),
      ),
    );
  }
  box.append(intro);
}

function renderEmptyWorkspace() {
  const box = messagesBox();
  box.replaceChildren();
  resetFeedGrouping();
  if (!S.project) {
    box.append(
      el(
        'div',
        { class: 'empty-state' },
        el('h3', { text: 'Bienvenue dans What If Studio 3D' }),
        el('p', { text: 'Crée ton premier projet avec le bouton « ＋ Nouveau » en haut à gauche pour démarrer un épisode.' }),
        el(
          'p',
          {},
          el('button', { type: 'button', class: 'primary', text: '＋ Créer un projet', onclick: openNewProject }),
        ),
      ),
    );
    return;
  }
  renderChannelIntro(false);
}

// ------------------------------------------------------------------ header & archive banners
function syncChannelHeader() {
  renderFilmStages();
  const projName = $('#ch-project-name');
  const sep = $('#ch-sep');
  const threadName = $('#ch-thread-name');
  const prefix = $('#ch-prefix');
  const badge = $('#ch-archived-badge');
  const archProjBtn = $('#archive-project-btn');
  const archThreadBtn = $('#archive-thread-btn');
  const projModelBtn = $('#project-model-btn');
  const projModelLabel = $('#project-model-label');
  const banner = $('#archived-banner');
  const bannerText = $('#archived-banner-text');
  const bannerRestore = $('#archived-banner-restore');
  const input = $('#input');

  if (!S.project) {
    projName.textContent = 'Aucun projet';
    sep.hidden = true;
    threadName.hidden = true;
    badge.hidden = true;
    archProjBtn.hidden = true;
    archThreadBtn.hidden = true;
    if (projModelBtn) projModelBtn.hidden = true;
    banner.hidden = true;
    if (input) input.placeholder = 'Crée ou sélectionne un projet…';
    return;
  }

  const projArchived = Boolean(S.project.archived_at);
  const threadArchived = Boolean(S.thread?.archived_at);
  prefix.textContent = projArchived ? '📦' : '#';
  projName.textContent = S.project.name;

  if (projModelBtn && projModelLabel) {
    const eff = S.project.effectiveModel || {
      provider: S.project.provider || S.settings?.provider || 'codex',
      model: S.project.model || S.settings?.model || '',
      reviewModel: S.project.review_model || S.settings?.reviewer?.model || '',
    };
    const hasCustom = Boolean(S.project.provider || S.project.model || S.project.review_provider || S.project.review_model);
    const shortModel = (m) => String(m || '').replace(/^gemini-(?:4-)?/, '').replace(/^gpt-6\.1-/, '');
    const revPart = eff.reviewModel ? ` · rev:${shortModel(eff.reviewModel)}` : '';
    projModelBtn.hidden = false;
    projModelBtn.classList.toggle('custom', hasCustom);
    projModelLabel.textContent = `${eff.provider}:${shortModel(eff.model)}${revPart}`;
    projModelBtn.title = hasCustom
      ? `Modèles dédiés à ce projet : Agent ${eff.provider}/${eff.model}${eff.reviewModel ? ` · Reviewer ${eff.reviewProvider || eff.provider}/${eff.reviewModel}` : ''} (cliquer pour modifier)`
      : `Défaut du Studio : Agent ${eff.provider}/${eff.model}${eff.reviewModel ? ` · Reviewer ${eff.reviewModel}` : ''} (cliquer pour personnaliser ce projet)`;
  }

  if (S.thread) {
    sep.hidden = false;
    threadName.hidden = false;
    threadName.textContent = S.thread.title || 'Nouvelle conversation';
  } else {
    sep.hidden = true;
    threadName.hidden = true;
  }

  badge.hidden = !(projArchived || threadArchived);
  if (input) {
    input.placeholder = S.thread
      ? `Envoyer un message dans #${S.project.name}…`
      : `Crée une conversation dans #${S.project.name} pour discuter…`;
  }

  // Header archive buttons
  archProjBtn.hidden = false;
  archProjBtn.textContent = projArchived ? '↩ Restaurer projet' : '📦 Archiver projet';
  archProjBtn.title = projArchived
    ? `Désarchiver le projet « ${S.project.name} »`
    : `Archiver le projet « ${S.project.name} » pour alléger la liste`;
  archProjBtn.onclick = () => toggleProjectArchive(S.project);

  if (S.thread) {
    archThreadBtn.hidden = false;
    archThreadBtn.textContent = threadArchived ? '↩ Restaurer fil' : '📦 Archiver fil';
    archThreadBtn.title = threadArchived
      ? 'Désarchiver cette conversation'
      : 'Archiver cette conversation';
    archThreadBtn.onclick = () => toggleThreadArchive(S.thread);
  } else {
    archThreadBtn.hidden = true;
  }

  // Contextual archived banner
  if (projArchived) {
    banner.hidden = false;
    bannerText.textContent = `Le projet « ${S.project.name} » est archivé. Il est masqué de la liste principale.`;
    bannerRestore.onclick = () => toggleProjectArchive(S.project);
  } else if (threadArchived && S.thread) {
    banner.hidden = false;
    bannerText.textContent = `Cette conversation (« ${S.thread.title || 'sans titre'} ») est archivée.`;
    bannerRestore.onclick = () => toggleThreadArchive(S.thread);
  } else {
    banner.hidden = true;
  }
}

// ------------------------------------------------------------------ sidebar & archiving
function sortedProjects(list) {
  return [...list].sort((a, b) => {
    if (Boolean(a.running) !== Boolean(b.running)) return b.running ? 1 : -1;
    const ta = Date.parse(a.lastActivityAt || a.created_at || '') || 0;
    const tb = Date.parse(b.lastActivityAt || b.created_at || '') || 0;
    return tb - ta;
  });
}

async function toggleProjectArchive(project, ev) {
  if (ev) ev.stopPropagation();
  const nextArchived = !project.archived_at;
  try {
    const updated = await api(`/api/projects/${encodeURIComponent(project.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ archived: nextArchived }),
    });
    S.projects = S.projects.map((p) => (p.id === updated.id ? updated : p));
    if (S.project?.id === updated.id) {
      S.project = updated;
      if (nextArchived) {
        // Jump cleanly to the next active project if available
        const nextActive = sortedProjects(S.projects).find((p) => !p.archived_at && p.id !== updated.id);
        if (nextActive) {
          await selectProject(nextActive);
          return;
        }
      }
    }
    renderSidebar();
    syncChannelHeader();
  } catch (err) {
    alert(String(err));
  }
}

async function toggleThreadArchive(thread, ev) {
  if (ev) ev.stopPropagation();
  const nextArchived = !thread.archived_at;
  try {
    const updated = await api(`/api/threads/${encodeURIComponent(thread.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ archived: nextArchived }),
    });
    S.threads = S.threads.map((t) => (t.id === updated.id ? updated : t));
    if (S.thread?.id === updated.id) {
      S.thread = updated;
      if (nextArchived) {
        const nextActive = S.threads.find((t) => !t.archived_at && t.id !== updated.id);
        if (nextActive) {
          await selectThread(nextActive);
          return;
        }
        detach();
        S.thread = null;
        renderEmptyWorkspace();
      }
    }
    renderSidebar();
    syncChannelHeader();
  } catch (err) {
    alert(String(err));
  }
}

function buildProjectItem(p) {
  const isArchived = Boolean(p.archived_at);
  const durLabel = p.running
    ? `⏱ ${fmtClock(Date.now() - (p.startedAt || Date.now()))}`
    : p.elapsedMs > 0
      ? fmtDuration(p.elapsedMs)
      : '';
  const metaParts = [];
  if (p.id !== slugify(p.name)) metaParts.push(p.id);
  if (p.provider || p.model) metaParts.push(`${p.provider || S.settings?.provider || ''}${p.model ? `:${p.model.replace(/^gemini-(?:4-)?|^gpt-6\.1-/, '')}` : ''}`);
  if (durLabel) metaParts.push(durLabel);

  return el(
    'li',
    {
      class: S.project?.id === p.id ? 'active' : '',
      onclick: () => {
        closeMobileSidebar();
        selectProject(p);
      },
      title: `${p.name} (${p.root})`,
    },
    el('span', {
      class: `item-prefix ${p.running ? 'running-dot' : ''}`,
      text: p.running ? '●' : isArchived ? '📦' : '#',
    }),
    el(
      'div',
      { class: 'item-body' },
      el('span', { class: 'item-title', text: p.name }),
      stagePips(p.film),
      metaParts.length ? el('span', { class: 'item-meta', text: metaParts.join(' · ') }) : null,
    ),
    el('button', {
      type: 'button',
      class: 'item-action',
      title: isArchived ? 'Restaurer ce projet' : 'Archiver ce projet',
      text: isArchived ? '↩' : '📦',
      onclick: (e) => toggleProjectArchive(p, e),
    }),
  );
}

function buildThreadItem(t) {
  const isArchived = Boolean(t.archived_at);
  const isRun = t.running || (S.thread?.id === t.id && S.running);
  const label = t.title || 'Nouvelle conversation';
  return el(
    'li',
    {
      class: S.thread?.id === t.id ? 'active' : '',
      onclick: () => {
        closeMobileSidebar();
        selectThread(t);
      },
      title: label,
    },
    el('span', {
      class: `item-prefix ${isRun ? 'running-dot' : ''}`,
      text: isRun ? '●' : isArchived ? '📦' : '💬',
    }),
    el('div', { class: 'item-body' }, el('span', { class: 'item-title', text: label })),
    el('button', {
      type: 'button',
      class: 'item-action',
      title: isArchived ? 'Restaurer cette conversation' : 'Archiver cette conversation',
      text: isArchived ? '↩' : '📦',
      onclick: (e) => toggleThreadArchive(t, e),
    }),
  );
}

function renderSidebar() {
  const q = normSearch(S.search.trim());
  const ordered = sortedProjects(S.projects);
  const filteredProjects = q
    ? ordered.filter((p) => normSearch(`${p.name} ${p.id}`).includes(q))
    : ordered;

  const activeProjects = filteredProjects.filter((p) => !p.archived_at);
  const archivedProjects = filteredProjects.filter((p) => Boolean(p.archived_at));

  $('#projects-count').textContent = String(activeProjects.length);

  const projectsUl = $('#projects');
  projectsUl.replaceChildren();
  if (activeProjects.length === 0) {
    projectsUl.append(
      el('div', {
        class: 'sidebar-empty',
        text: q ? 'Aucun projet actif trouvé.' : 'Aucun projet actif.',
      }),
    );
  } else {
    for (const p of activeProjects) projectsUl.append(buildProjectItem(p));
  }

  const projToggle = $('#toggle-archived-projects');
  const archProjUl = $('#archived-projects');
  archProjUl.replaceChildren();
  if (archivedProjects.length > 0) {
    projToggle.hidden = false;
    $('#archived-projects-label').textContent = `Projets archivés (${archivedProjects.length})`;
    const showArch = S.showArchivedProjects || Boolean(q) || Boolean(S.project?.archived_at);
    projToggle.classList.toggle('open', showArch);
    archProjUl.hidden = !showArch;
    for (const p of archivedProjects) archProjUl.append(buildProjectItem(p));
  } else {
    projToggle.hidden = true;
    archProjUl.hidden = true;
  }

  // Threads of active project
  const projectMatchesSearch = S.project && q && normSearch(`${S.project.name} ${S.project.id}`).includes(q);
  const filteredThreads =
    q && !projectMatchesSearch
      ? S.threads.filter((t) => normSearch(t.title || 'nouvelle conversation').includes(q))
      : S.threads;

  const activeThreads = filteredThreads.filter((t) => !t.archived_at);
  const archivedThreads = filteredThreads.filter((t) => Boolean(t.archived_at));

  $('#threads-count').textContent = String(activeThreads.length);

  const threadsUl = $('#threads');
  threadsUl.replaceChildren();
  if (!S.project) {
    threadsUl.append(el('div', { class: 'sidebar-empty', text: 'Sélectionne un projet.' }));
  } else if (activeThreads.length === 0) {
    threadsUl.append(
      el('div', {
        class: 'sidebar-empty',
        text: q ? 'Aucune conversation trouvée.' : 'Aucune conversation active.',
      }),
    );
  } else {
    for (const t of activeThreads) threadsUl.append(buildThreadItem(t));
  }

  const threadToggle = $('#toggle-archived-threads');
  const archThreadUl = $('#archived-threads');
  archThreadUl.replaceChildren();
  if (S.project && archivedThreads.length > 0) {
    threadToggle.hidden = false;
    $('#archived-threads-label').textContent = `Conversations archivées (${archivedThreads.length})`;
    const showArchT = S.showArchivedThreads || (Boolean(q) && !projectMatchesSearch) || Boolean(S.thread?.archived_at);
    threadToggle.classList.toggle('open', showArchT);
    archThreadUl.hidden = !showArchT;
    for (const t of archivedThreads) archThreadUl.append(buildThreadItem(t));
  } else {
    threadToggle.hidden = true;
    archThreadUl.hidden = true;
  }
}

$('#toggle-archived-projects')?.addEventListener('click', () => {
  S.showArchivedProjects = !S.showArchivedProjects;
  renderSidebar();
});

$('#toggle-archived-threads')?.addEventListener('click', () => {
  S.showArchivedThreads = !S.showArchivedThreads;
  renderSidebar();
});

$('#sidebar-search')?.addEventListener('input', (e) => {
  S.search = e.target.value;
  renderSidebar();
});

$('#sidebar-search')?.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.target.value = '';
    S.search = '';
    renderSidebar();
    e.target.blur();
  }
});

document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  const inEditable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    $('#sidebar-search')?.focus();
    $('#sidebar-search')?.select();
  } else if (e.key === '/' && !inEditable && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    $('#sidebar-search')?.focus();
  }
});

// ------------------------------------------------------------------ loading projects & deliverables
async function loadProjects() {
  S.projects = await api('/api/projects');
  if (S.project) {
    const updated = S.projects.find((p) => p.id === S.project.id);
    if (updated) {
      S.project = updated;
      if (!S.running && updated.elapsedMs) S.elapsedMs = updated.elapsedMs;
    }
  }
  renderSidebar();
  syncChannelHeader();
}

async function selectProject(project) {
  S.project = project;
  localStorage.setItem('whatif.lastProject', project.id);
  S.elapsedMs = project.elapsedMs || 0;
  S.startedAt = project.startedAt || null;
  S.threads = await api(`/api/threads?projectId=${encodeURIComponent(project.id)}`);
  S.thread = null;
  detach();
  messagesBox().replaceChildren();
  resetFeedGrouping();
  renderSidebar();
  syncChannelHeader();
  loadDeliverables();
  $('#credits').textContent = `${project.credits ?? 0} cr`;
  updateRunningUI();
  const preferredThread = S.threads.find((t) => !t.archived_at) || S.threads[0] || null;
  if (preferredThread) await selectThread(preferredThread);
  else renderEmptyWorkspace();
}

function syncDeliverablesVisibility() {
  const box = $('#deliverables');
  const btn = $('#deliverables-toggle');
  if (!box || !btn) return;
  if (S.deliverablesCount === 0) {
    box.hidden = true;
    btn.hidden = true;
    return;
  }
  btn.hidden = false;
  $('#deliverables-count').textContent = `${S.deliverablesCount} livrable${S.deliverablesCount > 1 ? 's' : ''}`;
  btn.classList.toggle('active', !S.deliverablesCollapsed);
  box.hidden = S.deliverablesCollapsed;
}

$('#deliverables-toggle')?.addEventListener('click', () => {
  S.deliverablesCollapsed = !S.deliverablesCollapsed;
  syncDeliverablesVisibility();
});

async function loadDeliverables() {
  const box = $('#deliverables');
  if (!S.project || !box) return;
  const gen = ++S.delivGen;
  const projId = S.project.id;
  box.replaceChildren();
  S.deliverablesCount = 0;
  syncDeliverablesVisibility();

  let files = [];
  try {
    ({ files } = await api(`/api/projects/${encodeURIComponent(projId)}/artifacts`));
  } catch {
    return;
  }
  if (gen !== S.delivGen || S.project?.id !== projId) return;
  const artifactUrl = (p) => {
    const u = new URL(`/api/file?project=${encodeURIComponent(projId)}&path=${encodeURIComponent(p)}`, location.origin);
    return u;
  };
  const finals = files.filter((f) => /-final\.mp4$/.test(f.name)).slice(0, 2);
  const videos = finals.length ? finals : files.filter((f) => f.name.endsWith('.mp4')).slice(0, 1);
  const boards = files.filter((f) => /(storyboard|sheets\/|board\/S\d+|stills)/i.test(f.path) && /\.(jpg|jpeg|png)$/i.test(f.name)).slice(0, 3);
  const report = files.find((f) => f.name === 'report.json');

  for (const v of videos) {
    const urlStr = artifactUrl(v.path).toString();
    box.append(
      el(
        'div',
        { class: 'deliverable' },
        el('video', { src: urlStr, controls: true, preload: 'metadata' }),
        el('a', { href: urlStr, target: '_blank', text: `🎬 ${v.name} · ${(v.size / 1048576).toFixed(1)} Mo` }),
      ),
    );
  }
  if (finals.length && S.thread) {
    const fbInput = el('textarea', {
      class: 'feedback-input',
      rows: 2,
      placeholder: 'Colle ton avis, des timecodes (0:00-0:15, 3:30-4:30) ou des modifs audio/visuelles…',
    });
    const sendFeedback = () => {
      const val = fbInput.value.trim();
      if (!val) return;
      fbInput.value = '';
      fillPrompt(`Applique ces retours d’amélioration sur la vidéo finale :\n\n${val}`, true);
    };
    fbInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        sendFeedback();
      }
    });
    box.append(
      el(
        'div',
        { class: 'deliverable feedback-card' },
        el('span', { class: 'feedback-title', text: '✏️ Améliorer cette vidéo' }),
        fbInput,
        el(
          'div',
          { class: 'feedback-actions' },
          el('button', {
            type: 'button',
            class: 'primary small',
            text: 'Envoyer les retours',
            onclick: sendFeedback,
          }),
          el('button', {
            type: 'button',
            class: 'ghost small',
            title: 'Remixer uniquement l’audio en ~45 s sans relancer Modal',
            text: '🔊 Remix audio (~1 min)',
            onclick: () =>
              fillPrompt(
                'Baisse légèrement le volume des SFX pour garder la voix 100 % claire dès les 4 premières secondes, puis lance sfx et master --remix-audio (remux audio rapide sans refaire le rendu vidéo).',
              ),
          }),
        ),
      ),
    );
  }
  for (const b of boards) {
    const urlStr = artifactUrl(b.path).toString();
    box.append(
      el(
        'div',
        { class: 'deliverable' },
        el('img', {
          src: urlStr,
          alt: b.name,
          title: `${b.path} (cliquer pour agrandir)`,
          onclick: () => openLightbox(urlStr, b.path),
        }),
        el('span', { class: 'tag', text: `🖼 ${b.name}` }),
      ),
    );
  }
  if (report) {
    const url = artifactUrl(report.path);
    api(`/api/file?project=${encodeURIComponent(projId)}&path=${encodeURIComponent(report.path)}`)
      .then((r) => {
        if (gen !== S.delivGen || S.project?.id !== projId) return;
        const agentSec = r.agent_total_seconds || r.agent_elapsed_seconds || (S.elapsedMs ? S.elapsedMs / 1000 : 0);
        const agentTxt = agentSec ? ` · ⏱ ${fmtDuration(agentSec * 1000)}` : '';
        const txt = `−${Math.abs(r.lufs ?? 0).toFixed(1)} LUFS · ${(r.true_peak_dbtp ?? 0).toFixed(1)} dBTP · ${(r.seconds ?? 0).toFixed(1)}s${agentTxt}`;
        box.append(
          el(
            'div',
            { class: 'deliverable master-card' },
            el('span', { class: 'master-title', text: '✓ Audio Master' }),
            el('span', { class: 'tag', text: txt }),
            el('a', { href: url.toString(), target: '_blank', text: 'report.json ↗' }),
          ),
        );
        S.deliverablesCount = box.children.length;
        syncDeliverablesVisibility();
      })
      .catch(() => {});
  }
  S.deliverablesCount = box.children.length;
  syncDeliverablesVisibility();
}

// ------------------------------------------------------------------ threads & SSE
function detach() {
  if (S.es) {
    S.es.close();
    S.es = null;
  }
  S.lastSeq = 0;
}

async function selectThread(thread) {
  const gen = ++S.selectGen;
  S.thread = thread;
  renderSidebar();
  syncChannelHeader();
  try {
    const pending = await api(`/api/approvals?thread=${encodeURIComponent(thread.id)}`);
    if (gen !== S.selectGen) return;
    $('#approvals').replaceChildren();
    for (const a of pending) showApproval(a);
  } catch {
    /* older server */
  }
  if (gen !== S.selectGen) return;
  detach();
  messagesBox().replaceChildren();
  resetFeedGrouping();
  const data = await api(`/api/threads/${thread.id}/messages`);
  if (gen !== S.selectGen) return;
  if (data.bootId) S.bootId = data.bootId;
  if (data.thread) {
    S.thread = { ...thread, ...data.thread };
    syncChannelHeader();
  }
  renderChannelIntro(data.messages.length > 0);
  for (const m of data.messages) renderMessage(m);
  S.running = data.running;
  S.startedAt = data.startedAt || (data.running ? Date.now() : null);
  if (typeof data.elapsedMs === 'number' && data.elapsedMs > 0) S.elapsedMs = data.elapsedMs;
  updateRunningUI();
  for (const a of data.pending ?? []) showApproval({ id: a.id, tool: a.tool, input: JSON.parse(a.input) });
  scrollDown();
  S.lastSeq = typeof data.maxSeq === 'number' ? data.maxSeq : 0;
  connect(thread.id, S.lastSeq);
}

function connect(threadId, sinceSeq = 0) {
  const url = new URL(`/api/threads/${threadId}/events`, location.origin);
  if (sinceSeq > 0) url.searchParams.set('since', String(sinceSeq));
  const es = new EventSource(url, { withCredentials: true });
  S.es = es;
  const on = (type, fn) =>
    es.addEventListener(type, (e) => {
      if (type === 'error' && (!e.data || typeof e.data !== 'string')) return;
      let data = {};
      try {
        data = JSON.parse(e.data);
      } catch {}
      if (e.lastEventId) {
        const seq = Number(e.lastEventId);
        if (seq && seq <= S.lastSeq && type !== 'hello') return;
        if (seq > S.lastSeq) S.lastSeq = seq;
      }
      fn(data);
    });

  on('user_message', (d) => {
    // Remove quick prompts once conversation starts
    messagesBox().querySelector('.quick-prompts')?.remove();
    messagesBox().append(messageRow('user', d.text));
    if (S.thread && !S.thread.title) {
      S.thread.title = String(d.text || '').slice(0, 80);
      renderSidebar();
      syncChannelHeader();
    }
    scrollDown();
  });

  on('assistant_delta', (d) => {
    if (!S.live) {
      S.live = messageRow('assistant', '');
      messagesBox().append(S.live);
    }
    const bodyBox = S.live.querySelector('.bubble');
    bodyBox.textContent += d.text;
    scrollDown();
  });

  on('assistant_message', (d) => {
    if (S.live) {
      if (d.text && d.text.trim()) {
        S.live.querySelector('.bubble').innerHTML = md(d.text);
      } else {
        S.live.remove();
      }
      S.live = null;
    } else if (d.text && d.text.trim()) {
      renderMessage({ role: 'assistant', content: d.text, payload: { toolCalls: d.toolCalls } });
    }
    scrollDown();
  });

  on('tool_call', (d) => {
    if (S.live) S.live = null;
    const stepLabel = d.input?.step ? ` (${d.input.step})` : d.input?.path ? ` (${d.input.path})` : '';
    const wrap = toolCard({ name: `${d.name}${stepLabel}`, pending: true, input: d.input });
    const card = wrap.querySelector('details.tool');
    wrap.id = `tool-${d.id}`;
    if (card) {
      card.open = d.name === 'whatif_run';
      card.append(el('pre', { class: 'live-log muted small', text: 'démarrage…' }));
    }
    messagesBox().append(wrap);
    scrollDown();
  });

  on('log', (d) => {
    const runningCards = messagesBox().querySelectorAll('details.tool.running');
    const last = runningCards[runningCards.length - 1];
    if (!last || !d?.line) return;
    let liveLog = last.querySelector('.live-log');
    if (!liveLog) {
      liveLog = el('pre', { class: 'live-log muted small' });
      last.append(liveLog);
    }
    const prev = liveLog.textContent === 'démarrage…' ? [] : liveLog.textContent.split('\n').filter(Boolean);
    prev.push(String(d.line));
    liveLog.textContent = prev.slice(-14).join('\n');
    const statusSpan = last.querySelector('summary .status');
    if (statusSpan) statusSpan.textContent = `en cours · ${String(d.line).slice(0, 56)}`;
    scrollDown();
  });

  on('tool_result', (d) => {
    const old = document.getElementById(`tool-${d.id}`);
    const stepLabel = d.input?.step ? ` (${d.input.step})` : '';
    const wrap = toolCard({ ...d, name: `${d.name}${stepLabel}`, pending: false });
    const card = wrap.querySelector('details.tool');
    if (card) card.open = !d.ok || Boolean(d.artifacts?.length);
    if (old) old.replaceWith(wrap);
    else messagesBox().append(wrap);
    if (d.artifacts?.length) loadDeliverables();
    scrollDown();
  });

  on('approval_request', (d) => showApproval(d));
  on('approval_decided', (d) => {
    document.querySelectorAll(`[data-approval="${d.id}"]`).forEach((n) => {
      n.querySelector('.status-text').textContent = d.decision === 'approved' ? ' · approuvé' : ' · refusé';
      n.querySelectorAll('button').forEach((b) => (b.disabled = true));
    });
  });

  on('error', (d) => {
    if (d && typeof d.message === 'string' && d.message.trim()) {
      messagesBox().append(el('div', { class: 'think-row', text: `⚠ Erreur : ${d.message}` }));
    }
  });

  on('turn_start', (d) => {
    S.running = true;
    S.startedAt = d.startedAt || Date.now();
    updateRunningUI();
    loadProjects();
    $('#model').textContent = `${d.model}`;
  });

  on('turn_end', (d) => {
    const runDur = d?.elapsedMs || (S.startedAt ? Date.now() - S.startedAt : 0);
    S.running = false;
    S.startedAt = null;
    S.live = null;
    if (d?.totalProjectMs) S.elapsedMs = d.totalProjectMs;
    else if (runDur > 0) S.elapsedMs = (S.elapsedMs || 0) + runDur;
    updateRunningUI();
    loadDeliverables();
    loadProjects();
    scrollDown();
  });

  on('hello', (d) => {
    if (d.bootId) {
      if (S.bootId && S.bootId !== d.bootId) S.lastSeq = 0;
      S.bootId = d.bootId;
    }
    S.running = Boolean(d.running);
    if (d.running) S.startedAt = d.startedAt || Date.now();
    else S.startedAt = null;
    if (typeof d.elapsedMs === 'number' && d.elapsedMs > 0) S.elapsedMs = d.elapsedMs;
    updateRunningUI();
  });
}

// ------------------------------------------------------------------ approvals
function showApproval({ id, tool, input }) {
  const box = $('#approvals');
  if (box.querySelector(`[data-approval="${id}"]`)) return;
  const node = el(
    'div',
    { class: 'approval', dataset: { approval: id } },
    el('div', {}, el('b', { text: `Autoriser ${tool} ?` }), el('span', { class: 'status-text muted', text: ' · en attente' })),
    el('pre', { class: 'muted small', text: JSON.stringify(input, null, 2) }),
    el(
      'div',
      { class: 'row' },
      el('button', {
        class: 'primary',
        text: 'Autoriser',
        onclick: () => decide(id, true),
      }),
      el('button', { class: 'danger-btn', text: 'Refuser', onclick: () => decide(id, false) }),
    ),
  );
  box.append(node);
}

async function decide(id, approve) {
  try {
    await api(`/api/approvals/${id}`, { method: 'POST', body: JSON.stringify({ approve }) });
  } catch (e) {
    alert(String(e));
  }
}

// ------------------------------------------------------------------ timer & composer
function renderTimerChip() {
  const chip = $('#timer');
  if (!chip) return;
  if (S.running) {
    const liveMs = (S.elapsedMs || 0) + Math.max(0, Date.now() - (S.startedAt || Date.now()));
    chip.hidden = false;
    chip.className = 'chip timer-running';
    chip.textContent = `⏱ ${fmtClock(liveMs)}`;
    chip.title = 'Temps écoulé sur ce projet (en cours)';
  } else if (S.elapsedMs > 0) {
    chip.hidden = false;
    chip.className = 'chip timer-done';
    chip.textContent = `✓ ${fmtDuration(S.elapsedMs)}`;
    chip.title = `Temps total pris par l'agent sur le projet ${S.project?.name || ''}`;
  } else {
    chip.hidden = true;
  }
}

function updateRunningUI() {
  $('#stop').hidden = !S.running;
  $('#send').disabled = S.running;
  const hint = $('#composer-hint');
  if (hint) {
    if (S.running) {
      hint.className = 'composer-hint running';
      hint.textContent = '● L’agent travaille sur cet épisode…';
    } else {
      hint.className = 'composer-hint';
      hint.innerHTML = '<kbd>Entrée</kbd> envoyer · <kbd>Maj+Entrée</kbd> nouvelle ligne';
    }
  }
  if (S.running) {
    if (!S.startedAt) S.startedAt = Date.now();
    if (!S.timerInterval) {
      S.timerInterval = setInterval(() => {
        renderTimerChip();
        renderSidebar();
      }, 1000);
    }
  } else if (S.timerInterval) {
    clearInterval(S.timerInterval);
    S.timerInterval = null;
  }
  renderTimerChip();
  const perProj = S.project ? ` · #${S.project.name}` : '';
  document.title = `${S.running ? '● ' : ''}What If Studio${perProj}`;
}

function autoResizeInput() {
  const input = $('#input');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = `${Math.min(200, Math.max(46, input.scrollHeight))}px`;
}

$('#input').addEventListener('input', autoResizeInput);

$('#composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!S.project) {
    openNewProject();
    return;
  }
  if (!S.thread) {
    const thread = await api('/api/threads', { method: 'POST', body: JSON.stringify({ projectId: S.project.id }) });
    S.threads = [thread, ...S.threads];
    await selectThread(thread);
  }
  const input = $('#input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  autoResizeInput();
  try {
    const res = await api(`/api/threads/${S.thread.id}/messages`, { method: 'POST', body: JSON.stringify({ text }) });
    S.running = true;
    S.startedAt = res?.startedAt || Date.now();
    updateRunningUI();
  } catch (err) {
    alert(String(err));
  }
});

$('#input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $('#composer').requestSubmit();
  }
});

$('#stop').addEventListener('click', async () => {
  if (!S.thread) return;
  await api(`/api/threads/${S.thread.id}/stop`, { method: 'POST', body: '{}' }).catch(() => {});
});

// ------------------------------------------------------------------ new project & kickoff
const slugify = (s) =>
  String(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

function kickoffMessage({ video, aspect }) {
  if (!video) return null;
  const fmt = aspect === '16:9' ? '16:9 paysage' : '9:16 vertical';
  return [
    `Nouvel épisode en ${fmt} à partir de la vidéo ${video} du serveur :8005 (la source est déjà importée : film_status, puis film_words si tu as besoin de la feuille de mots).`,
    `Écris le script de tournage tournage.json selon le guide du réalisateur, vérifie-le avec film_check_script et corrige jusqu'à OK, sans me demander de validation.`,
    `Puis résume-moi le découpage : les lieux, la distribution (tailles, corpulences), le rythme, et les moments forts.`,
  ].join('\n');
}

// ------------------------------------------------------------------ the film's stages
const STAGE_LABELS = {
  source: 'Source', script: 'Script', cozy: 'CozyClay', motion: 'Mouvements', cast: 'Distribution',
  dress: 'Décors', camera: 'Caméra', face: 'Visages', sound: 'Son', render: 'Rendu',
};

function stageState(film, s) {
  if (film.stale.includes(s)) return 'stale';
  if (film.done.includes(s)) return 'done';
  if (film.next === s) return 'next';
  return film.ready.includes(s) ? 'todo' : 'later';
}

/** the small progress line of a project in the sidebar: one pip per stage */
function stagePips(film) {
  if (!film) return null;
  return el('span', { class: 'stage-pips', title: film.stages.map((s) => `${STAGE_LABELS[s] || s} : ${stageState(film, s)}`).join('\n') },
    ...film.stages.map((s) => el('i', { class: `pip ${stageState(film, s)}` })));
}

function renderFilmStages() {
  const box = $('#film-stages');
  const film = S.project?.film;
  if (!box) return;
  if (!film) { box.hidden = true; return; }
  box.hidden = false;
  const facts = [
    film.title ? `« ${film.title} »` : null,
    film.video ? `vidéo ${film.video}` : film.started ? null : 'pas encore de source :8005 (donne l’ID vidéo à l’agent)',
    film.aspect,
    film.seconds ? `${Number(film.seconds).toFixed(1)} s` : null,
    film.shots ? `${film.shots} plans` : null,
  ].filter(Boolean).join(' · ');
  const ask = (text) => () => fillPrompt(text, true);
  const actions = [];
  if (!film.started && film.video) actions.push(['📥 Importer la source', `Importe la source de la vidéo ${film.video} avec film_source.`]);
  if (film.done.includes('source') && !film.done.includes('script')) actions.push(['🎬 Écrire le script', "Écris le script de tournage tournage.json, vérifie-le avec film_check_script jusqu'à OK, puis résume le découpage."]);
  if (film.done.includes('script')) actions.push(['✏️ Retoucher le script', "Relis tournage.json et propose-moi des améliorations de réalisation (rythme, variété des plans, gestes, émotions) avant de les appliquer."]);
  if (film.done.includes('script') && !film.done.includes('cozy')) actions.push(['🏗️ Construire les décors', "Pose les décors de chaque lieu dans plateau.json selon le guide du décorateur, construis-les avec film_cozy et corrige jusqu'à OK, puis résume-les."]);
  if (film.done.includes('cozy') && !film.done.includes('motion')) actions.push(['🎭 Faire jouer les personnages', "Écris jeu.json selon le guide de l'acteur (ce que chacun fait dans chaque plan), installe-le avec film_motion, regarde les images et corrige jusqu'à ce que le jeu se lise, puis résume-le."]);
  if (film.done.includes('motion') && !film.done.includes('cast')) actions.push(['🧑‍🤝‍🧑 Distribuer les rôles', "Choisis ou crée le VRM de chaque personnage dans casting.json selon le guide du directeur de casting, lance film_cast, regarde la rangée (out/casting.png) et corrige jusqu'à ce que chacun ressemble à son rôle et ait sa taille, puis résume la distribution."]);
  if (film.done.includes('cast') && !film.done.includes('dress')) actions.push(['👗 Retoucher la distribution', "Regarde out/casting.png et casting.json, et propose-moi des changements de distribution (âge, allure, tenue, taille) avant de les appliquer."]);
  if (film.done.includes('cast') && !film.done.includes('dress')) actions.push(['🛋️ Habiller les décors', "Lance film_dress, regarde chaque plan habillé (out/dress-shots.png), choisis dans habillage.json de vrais modèles pour les pièces restées en blocs ou mal choisies selon le guide de l'habilleur, relance jusqu'à ce que chaque plan se lise, puis résume l'habillage."]);
  if (film.done.includes('dress') && !film.done.includes('camera')) actions.push(['🎥 Cadrer les plans', "Lance film_camera, regarde chaque plan cadré (out/camera-shots.png) et les doutes de Jev, corrige dans cadrage.json selon le guide du cadreur les plans bouchés ou mal cadrés, relance jusqu'à ce que chaque plan se lise, puis résume."]);
  if (film.done.includes('camera') && !film.done.includes('face')) actions.push(['🙂 Animer les visages', "Lance film_face, regarde les visages (out/face-shots.png), corrige dans visage.json les émotions, les bouches ou les regards qui sonnent faux, relance, puis résume."]);
  if (film.done.includes('face') && !film.done.includes('vfx')) actions.push(['✨ Ajouter les effets', "Lance film_vfx, regarde out/vfx-shots.png (écrans et téléphones des inserts, particules), corrige dans effets.json ce qui ne se lit pas, relance, puis résume."]);
  if (film.done.includes('vfx') && !film.done.includes('sound')) actions.push(['🔊 Faire le son', "Lance film_sound, lis le rapport (sons choisis, générés, manquants), corrige dans son.json selon le guide du bruiteur les sons mal choisis, relance, puis résume le mix."]);
  if (film.done.includes('sound') && !film.done.includes('render')) actions.push(['🎞️ Rendre le film', "Lance film_render (rendu sur Modal), vérifie le rapport (durée, son, transitions), puis résume l'épisode."]);
  if (film.done.includes('camera')) actions.push(['🎥 Retoucher le cadrage', "Regarde out/camera-shots.png et camera.json, et propose-moi des changements de cadrage avant de les appliquer."]);
  if (film.done.includes('sound')) actions.push(['🎚️ Retoucher le son', "Relis sound.json et propose-moi des changements de sons (bruitages, ambiances, musique, niveaux) avant de les appliquer."]);
  if (film.done.includes('dress')) actions.push(['🪑 Retoucher l\'habillage', "Regarde out/dress-shots.png et dress.json, et propose-moi des changements d'habillage (modèles, pièces restées en blocs) avant de les appliquer."]);
  if (film.done.includes('motion')) actions.push(['🎬 Retoucher le jeu', "Relis jeu.json et les images de out/motion-shots.png, et propose-moi des améliorations du jeu des personnages (gestes, regards, timing) avant de les appliquer."]);
  if (film.done.includes('cozy')) actions.push(['🪑 Retoucher les décors', "Relis plateau.json et propose-moi des améliorations des décors (taille des pièces, meubles, places des personnages, cadrages rapprochés) avant de les appliquer."]);
  if (film.stale.length) actions.push(['🔁 Refaire les étapes périmées', `Refais les étapes périmées (${film.stale.join(', ')}) dans l'ordre.`]);
  box.replaceChildren(
    el('div', { class: 'film-facts', text: facts }),
    el('ol', { class: 'stage-line' }, ...film.stages.map((s) => el('li', { class: `stage ${stageState(film, s)}`, title: film.ready.includes(s) ? '' : 'pas encore disponible dans le studio' }, el('span', { text: STAGE_LABELS[s] || s })))),
    ...(actions.length ? [el('div', { class: 'stage-actions' }, ...actions.map(([label, text]) => el('button', { type: 'button', class: 'pill-btn', text: label, onclick: ask(text) })))] : []),
  );
}

const CUSTOM_MODEL_SENTINEL = '__custom__';

async function fetchProviderModels(provider, opts = {}) {
  if (!provider) return { provider: '', models: [], defaultAgentModel: '', defaultReviewerModel: '', error: null };
  const hasInlineCreds = Boolean((opts.baseURL && opts.baseURL.trim()) || (opts.apiKey && opts.apiKey.trim()));
  if (!opts.refresh && !hasInlineCreds && S.modelsByProvider[provider]) {
    return S.modelsByProvider[provider];
  }
  try {
    const res = hasInlineCreds
      ? await api('/api/models', {
          method: 'POST',
          body: JSON.stringify({
            provider,
            baseURL: opts.baseURL || '',
            apiKey: opts.apiKey || '',
            refresh: Boolean(opts.refresh),
          }),
        })
      : await api(`/api/models?provider=${encodeURIComponent(provider)}${opts.refresh ? '&refresh=1' : ''}`);
    if (!hasInlineCreds || opts.refresh) {
      S.modelsByProvider[provider] = res;
    }
    return res;
  } catch (err) {
    return {
      provider,
      models: [],
      defaultAgentModel: S.presets[provider]?.model || '',
      defaultReviewerModel: S.presets[provider]?.reviewModel || S.presets[provider]?.model || '',
      error: err?.message || String(err),
    };
  }
}

function formatModelOptionText(opt) {
  if (!opt.label || opt.label === opt.id || opt.label.includes(opt.id)) return opt.label || opt.id;
  return `${opt.label} (${opt.id})`;
}

function populateProviderSelect(selectEl, presets, opts = {}) {
  if (!selectEl) return;
  selectEl.replaceChildren();
  if (opts.includeInheritLabel) {
    selectEl.append(el('option', { value: '', text: opts.includeInheritLabel }));
  }
  for (const [key, preset] of Object.entries(presets || {})) {
    if (key === 'mock' && S.settings?.provider !== 'mock') continue;
    const text = preset.label || `${key} — ${preset.model || ''}`;
    selectEl.append(el('option', { value: key, text }));
  }
}

let modelSyncSeq = 0;

async function syncModelControl(provider, role, selectEl, inputEl, desiredValue, fetchOpts = {}) {
  const seq = ++modelSyncSeq;
  if (selectEl) selectEl.dataset.syncSeq = String(seq);
  if (inputEl) inputEl.dataset.syncSeq = String(seq);

  if (selectEl && !S.modelsByProvider[provider]) {
    selectEl.replaceChildren(el('option', { value: desiredValue || '', text: 'Chargement des modèles disponibles…' }));
    selectEl.hidden = false;
    if (inputEl) inputEl.hidden = true;
  }

  const disc = await fetchProviderModels(provider, fetchOpts);
  if (selectEl && selectEl.dataset.syncSeq !== String(seq)) return disc;
  if (inputEl && inputEl.dataset.syncSeq !== String(seq)) return disc;

  const list = Array.isArray(disc?.models) ? disc.models : [];
  const preset = S.presets[provider];
  const defVal =
    role === 'reviewer'
      ? disc?.defaultReviewerModel || preset?.reviewModel || preset?.model || ''
      : disc?.defaultAgentModel || preset?.model || '';

  if (list.length > 0 && selectEl) {
    selectEl.replaceChildren();
    for (const opt of list) {
      selectEl.append(el('option', { value: opt.id, text: formatModelOptionText(opt) }));
    }
    const val = (desiredValue || '').trim();
    const exists = list.some((o) => o.id === val);
    if (val && !exists) {
      selectEl.append(el('option', { value: val, text: `${val} (actuel)` }));
    }
    selectEl.append(el('option', { value: CUSTOM_MODEL_SENTINEL, text: '✎ Saisir un autre ID manuellement…' }));

    const chosen = val || defVal || list[0].id;
    selectEl.value = chosen;
    selectEl.hidden = false;
    if (inputEl) {
      inputEl.hidden = true;
      inputEl.value = selectEl.value;
    }
    selectEl.onchange = () => {
      if (!inputEl) return;
      if (selectEl.value === CUSTOM_MODEL_SENTINEL) {
        inputEl.hidden = false;
        inputEl.value = '';
        inputEl.focus();
      } else {
        inputEl.hidden = true;
        inputEl.value = selectEl.value;
      }
    };
  } else {
    if (selectEl) selectEl.hidden = true;
    if (inputEl) {
      inputEl.hidden = false;
      inputEl.value = (desiredValue || '').trim() || defVal;
    }
  }
  return disc;
}

function readModelValue(_provider, selectEl, inputEl) {
  if (selectEl && !selectEl.hidden && selectEl.value && selectEl.value !== CUSTOM_MODEL_SENTINEL) {
    return selectEl.value.trim();
  }
  return (inputEl?.value || '').trim();
}

async function syncNewProjectModelFields() {
  const mode = $('#np-provider-mode')?.value || '';
  const grid = $('#np-models-grid');
  const revProvSel = $('#np-rev-provider');
  if (!grid) return;
  if (!mode) {
    grid.hidden = true;
    return;
  }
  grid.hidden = false;
  if (revProvSel) revProvSel.value = mode;
  await Promise.all([
    syncModelControl(mode, 'agent', $('#np-agent-model'), $('#np-agent-model-input'), ''),
    syncModelControl(mode, 'reviewer', $('#np-rev-model'), $('#np-rev-model-input'), ''),
  ]);
}

$('#np-provider-mode')?.addEventListener('change', syncNewProjectModelFields);
$('#np-rev-provider')?.addEventListener('change', () => {
  const revProv = $('#np-rev-provider')?.value || '';
  if (revProv) syncModelControl(revProv, 'reviewer', $('#np-rev-model'), $('#np-rev-model-input'), '');
});

async function openNewProject() {
  if (location.hash === '#nouveau') location.hash = '';
  try {
    const s = await api('/api/settings');
    S.settings = s;
    S.presets = s.presets || S.presets;
    S.modelsByProvider = {};
  } catch {
    /* ignore */
  }
  const globalSummary = S.settings ? `Défaut global du Studio (${S.settings.provider} · ${S.settings.model})` : 'Défaut global du Studio';
  populateProviderSelect($('#np-provider-mode'), S.presets, { includeInheritLabel: globalSummary });
  populateProviderSelect($('#np-rev-provider'), S.presets);

  $('#np-name').value = '';
  $('#np-video').value = '';
  if ($('#np-aspect')) $('#np-aspect').value = '9:16';
  if ($('#np-provider-mode')) $('#np-provider-mode').value = '';
  await syncNewProjectModelFields();
  $('#np-kick').checked = true;
  $('#new-project-dialog').showModal();
  setTimeout(() => $('#np-name')?.focus(), 40);
}

if (location.hash === '#nouveau') setTimeout(openNewProject, 300);

$('#new-project').addEventListener('click', openNewProject);


$('#np-create').addEventListener('click', async (e) => {
  e.preventDefault();
  const name = $('#np-name').value.trim();
  const video = $('#np-video').value.trim();
  const aspect = ($('#np-aspect')?.value || '9:16').trim();
  const npProvider = ($('#np-provider-mode')?.value || '').trim();
  const npRevProvider = ($('#np-rev-provider')?.value || npProvider).trim();
  if (!name) return;
  const dialog = $('#new-project-dialog');
  const button = $('#np-create');
  button.disabled = true;
  button.textContent = 'Création…';
  try {
    const body = {
      name,
      id: slugify(name),
      ...(video ? { video } : {}),
      aspect,
      ...(npProvider
        ? {
            provider: npProvider,
            model: readModelValue(npProvider, $('#np-agent-model'), $('#np-agent-model-input')),
            reviewProvider: npRevProvider || npProvider,
            reviewModel: readModelValue(npRevProvider || npProvider, $('#np-rev-model'), $('#np-rev-model-input')),
          }
        : {}),
    };
    const { project, tool } = await api('/api/projects', { method: 'POST', body: JSON.stringify(body) });
    dialog.close();
    await loadProjects();
    const enriched = S.projects.find((p) => p.id === project.id) || project;
    await selectProject(enriched);
    const thread = await api('/api/threads', {
      method: 'POST',
      body: JSON.stringify({ projectId: project.id, title: 'Conversation principale' }),
    });
    S.threads = [thread, ...S.threads];
    await selectThread(thread);
    if (tool && !tool.ok) messagesBox().append(el('div', { class: 'think-row', text: `Source :8005 : ${tool.summary}` }));
    const kick = $('#np-kick').checked ? kickoffMessage({ video, aspect }) : null;
    if (kick) {
      const res = await api(`/api/threads/${thread.id}/messages`, { method: 'POST', body: JSON.stringify({ text: kick }) });
      S.running = true;
      S.elapsedMs = 0;
      S.startedAt = res?.startedAt || Date.now();
      updateRunningUI();
    }
  } catch (err) {
    alert(String(err));
  } finally {
    button.disabled = false;
    button.textContent = 'Créer le projet';
  }
});

$('#new-project-dialog').addEventListener('click', (e) => {
  if (e.target.id === 'new-project-dialog') e.target.close();
});

$('#new-thread').addEventListener('click', async () => {
  if (!S.project) return;
  const thread = await api('/api/threads', { method: 'POST', body: JSON.stringify({ projectId: S.project.id }) });
  S.threads = [thread, ...S.threads];
  await selectThread(thread);
  $('#input')?.focus();
});

// ------------------------------------------------------------------ settings & per-project models
function formatModelSummary(s) {
  const rev = s.reviewer?.model ? ` · rev: ${s.reviewer.model}` : '';
  return `${s.provider} · ${s.model}${rev}`;
}

function syncSettingsApiKeyVisibility() {
  const p1 = $('#s-provider')?.value || '';
  const p2 = $('#s-rev-provider')?.value || '';
  const managedCreds = (p) => {
    const preset = S.presets?.[p];
    return p === 'codex' || p === 'agy' || p === 'env' || p === 'mock' || Boolean(preset?.fromCatalog);
  };
  const noKeyNeeded = (p) => {
    const preset = S.presets?.[p];
    if (preset?.fromCatalog) return Boolean(preset.hasKey);
    return managedCreds(p) || p === 'local' || preset?.authMode === 'none';
  };
  if ($('#s-baseurl-wrap')) $('#s-baseurl-wrap').hidden = managedCreds(p1);
  if ($('#s-key-wrap')) $('#s-key-wrap').hidden = noKeyNeeded(p1) && noKeyNeeded(p2);
}

function renderCatalogStatusBanner(s) {
  const catStatus = $('#s-catalog-status');
  if (!catStatus) return;
  const cat = s?.providersCatalog;
  if (cat?.errors?.length) {
    catStatus.hidden = false;
    catStatus.textContent = `⚠ providers.json : ${cat.errors.join(' | ')}`;
  } else if (cat?.providerIds?.length) {
    catStatus.hidden = false;
    catStatus.textContent = `✓ providers.json chargé (${cat.providerIds.length} fournisseur(s) : ${cat.providerIds.join(', ')}) — modifiable à chaud sans toucher au .env.`;
  } else {
    catStatus.hidden = true;
  }
}

function setSettingsAuthMode(mode, statusMsg = '') {
  const dlg = $('#settings');
  if (dlg) dlg.dataset.authMode = mode;
  const isLogin = mode === 'login';
  if ($('#s-provider-fields')) $('#s-provider-fields').hidden = isLogin;
  if ($('#s-refresh-models')) $('#s-refresh-models').hidden = isLogin;
  if ($('#s-logout')) $('#s-logout').hidden = isLogin || !S.authRequired;
  if ($('#s-save')) $('#s-save').textContent = isLogin ? 'Se connecter' : 'Enregistrer';
  if ($('#s-token')) {
    $('#s-token').value = '';
    $('#s-token').placeholder = isLogin
      ? "Saisir le token d'accès (.auth-token ou WHATIF_AUTH_TOKEN)"
      : '(session active — laisser vide pour conserver)';
  }
  const st = $('#s-auth-status');
  if (st) {
    st.hidden = !statusMsg;
    st.textContent = statusMsg;
  }
}

async function openSettings() {
  let authRequired = S.authRequired;
  try {
    const authStatus = await api('/api/auth/status');
    authRequired = Boolean(authStatus?.authRequired);
    S.authRequired = authRequired;
    S.authenticated = Boolean(authStatus?.authenticated);
  } catch {
    /* fall through to /api/settings check */
  }

  let s;
  try {
    s = await api('/api/settings');
    S.authenticated = true;
  } catch (err) {
    if (err?.status === 401) {
      S.authenticated = false;
      setSettingsAuthMode(
        'login',
        "Authentification requise : saisis le token d'accès du serveur (fichier .auth-token ou WHATIF_AUTH_TOKEN).",
      );
      const dlg = $('#settings');
      if (dlg && !dlg.open) dlg.showModal();
      $('#s-token')?.focus();
      return;
    }
    throw err;
  }

  setSettingsAuthMode('settings', '');
  S.settings = s;
  S.presets = s.presets || S.presets;
  S.modelsByProvider = {};

  const select = $('#s-provider');
  const revSelect = $('#s-rev-provider');
  populateProviderSelect(select, S.presets);
  populateProviderSelect(revSelect, S.presets);

  select.value = s.provider;
  const revProv = s.reviewer?.provider || s.provider;
  if (revSelect) revSelect.value = revProv;

  if ($('#s-theme')) $('#s-theme').value = S.theme;
  $('#s-baseurl').value = s.baseURL || '';
  $('#s-key').value = '';
  const activePreset = S.presets?.[s.provider];
  $('#s-key').placeholder =
    s.provider === 'codex' || s.provider === 'agy'
      ? '(session OAuth locale — aucune clé requise)'
      : s.provider === 'env'
        ? '(clé lue depuis .env)'
        : activePreset?.fromCatalog && activePreset?.hasKey
          ? '(clé lue depuis providers.json)'
          : s.hasKey
            ? '(clé enregistrée)'
            : 'sk-…';
  syncSettingsApiKeyVisibility();
  renderCatalogStatusBanner(s);

  const envStatus = $('#s-env-status');
  if (envStatus) {
    if (s.envProvider?.available) {
      envStatus.hidden = false;
      envStatus.textContent = `✓ API personnalisée (.env — ${s.envProvider.host}) disponible — défaut Agent : ${s.envProvider.model} · Reviewer : ${s.envProvider.reviewModel}.`;
    } else {
      envStatus.hidden = true;
    }
  }
  const codexStatus = $('#s-codex-status');
  if (codexStatus) {
    codexStatus.hidden = false;
    codexStatus.textContent = s.codexReady
      ? '✓ Codex prêt (~/.codex/auth.json) — liste des modèles récupérée automatiquement depuis ton abonnement.'
      : 'Session Codex absente : lance « codex login » sur la machine hôte pour activer ton abonnement ChatGPT.';
  }
  const agyStatus = $('#s-agy-status');
  if (agyStatus) {
    agyStatus.hidden = false;
    agyStatus.textContent = s.agyReady
      ? '✓ Google Antigravity (agy) détecté — modèles récupérés directement via « agy models ».'
      : 'Binaire agy non détecté dans le conteneur : vérifie ~/.local/bin/agy.';
  }
  $('#s-skill').textContent = `skill : ${s.skillDir || 'introuvable (WHATIF_SKILL_DIR)'}`;
  const dlg = $('#settings');
  if (dlg && !dlg.open) dlg.showModal();

  await Promise.all([
    syncModelControl(s.provider, 'agent', $('#s-model-select'), $('#s-model'), s.model),
    syncModelControl(revProv, 'reviewer', $('#s-rev-model-select'), $('#s-rev-model'), s.reviewer?.model || ''),
  ]);
}

$('#s-provider').addEventListener('change', () => {
  const key = $('#s-provider').value;
  const preset = S.presets[key];
  if (preset) $('#s-baseurl').value = preset.baseURL || '';
  syncSettingsApiKeyVisibility();
  syncModelControl(key, 'agent', $('#s-model-select'), $('#s-model'), '');
});

$('#s-rev-provider')?.addEventListener('change', () => {
  const key = $('#s-rev-provider').value;
  syncSettingsApiKeyVisibility();
  syncModelControl(key, 'reviewer', $('#s-rev-model-select'), $('#s-rev-model'), '');
});

$('#s-refresh-models')?.addEventListener('click', async () => {
  const btn = $('#s-refresh-models');
  if (btn) btn.disabled = true;
  try {
    S.modelsByProvider = {};
    const prevP1 = $('#s-provider').value;
    const prevP2 = $('#s-rev-provider')?.value || prevP1;
    const curAgent = readModelValue(prevP1, $('#s-model-select'), $('#s-model'));
    const curRev = readModelValue(prevP2, $('#s-rev-model-select'), $('#s-rev-model'));

    // Reload `/api/settings` too so newly added providers in `providers.json` appear immediately
    const s = await api('/api/settings');
    S.settings = s;
    S.presets = s.presets || S.presets;
    renderCatalogStatusBanner(s);
    populateProviderSelect($('#s-provider'), S.presets);
    populateProviderSelect($('#s-rev-provider'), S.presets);
    const p1 = S.presets[prevP1] ? prevP1 : s.provider;
    const p2 = S.presets[prevP2] ? prevP2 : s.reviewer?.provider || p1;
    $('#s-provider').value = p1;
    if ($('#s-rev-provider')) $('#s-rev-provider').value = p2;
    syncSettingsApiKeyVisibility();

    const isManaged = p1 === 'codex' || p1 === 'agy' || p1 === 'env' || Boolean(S.presets?.[p1]?.fromCatalog);
    const agentOpts = !isManaged ? { refresh: true, baseURL: $('#s-baseurl').value, apiKey: $('#s-key').value } : { refresh: true };
    await syncModelControl(p1, 'agent', $('#s-model-select'), $('#s-model'), curAgent, agentOpts);
    await syncModelControl(p2, 'reviewer', $('#s-rev-model-select'), $('#s-rev-model'), curRev, { refresh: p2 !== p1 });
  } finally {
    if (btn) btn.disabled = false;
  }
});

$('#settings-btn').addEventListener('click', openSettings);
$('#model-btn')?.addEventListener('click', openSettings);

$('#settings').addEventListener('click', (e) => {
  if (e.target.id === 'settings') e.target.close();
});

$('#s-save').addEventListener('click', async (e) => {
  e.preventDefault();
  const dlg = $('#settings');
  const mode = dlg?.dataset.authMode || 'settings';
  const token = $('#s-token').value.trim();

  // Login or session token rotation via HttpOnly server-side session cookie (never stored in localStorage)
  if (mode === 'login' || token.length > 0) {
    if (!token) {
      setSettingsAuthMode('login', "Saisis le token d'accès pour te connecter.");
      $('#s-token')?.focus();
      return;
    }
    try {
      await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
    } catch (err) {
      $('#s-token').value = '';
      setSettingsAuthMode(mode, `Authentification refusée (${err?.status || 'erreur'}) : vérifie le token d'accès.`);
      $('#s-token')?.focus();
      return;
    }
    $('#s-token').value = '';
    try {
      localStorage.removeItem('whatif.token');
    } catch {}
    S.authenticated = true;
    if (mode === 'login') {
      dlg?.close();
      await hydrateAuthenticatedWorkspace();
      return;
    }
  }

  if ($('#s-theme')) applyTheme($('#s-theme').value);
  const prov = $('#s-provider').value;
  const revProv = $('#s-rev-provider')?.value || prov;
  const revPreset = S.presets[revProv];
  const agentModel = readModelValue(prov, $('#s-model-select'), $('#s-model'));
  const revModel = readModelValue(revProv, $('#s-rev-model-select'), $('#s-rev-model'));
  await api('/api/settings', {
    method: 'POST',
    body: JSON.stringify({
      provider: prov,
      baseURL: $('#s-baseurl').value,
      model: agentModel,
      reviewProvider: revProv,
      reviewBaseURL: revProv === prov ? $('#s-baseurl').value : revPreset?.baseURL || '',
      reviewModel: revModel,
      apiKey: $('#s-key').value,
    }),
  });
  dlg?.close();
  const s = await api('/api/settings');
  S.settings = s;
  S.presets = s.presets || S.presets;
  $('#model').textContent = formatModelSummary(s);
  await loadProjects();
});

$('#s-logout')?.addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST', body: '{}' });
  } catch {
    /* ignore */
  }
  try {
    localStorage.removeItem('whatif.token');
  } catch {}
  S.authenticated = false;
  S.settings = null;
  S.projects = [];
  S.project = null;
  S.threads = [];
  S.thread = null;
  if (S.es) {
    S.es.close();
    S.es = null;
  }
  $('#settings')?.close();
  $('#projects').innerHTML = '';
  $('#threads').innerHTML = '';
  $('#model').textContent = 'connexion requise';
  messagesBox().innerHTML = '';
  messagesBox().append(
    el('div', { class: 'think-row', text: "Déconnecté. Ouvre ⚙ pour saisir le token d'accès." }),
  );
});

// ---- Per-project model dialog
function syncProjectModelModeUI() {
  const isCustom = $('#pm-mode')?.value === 'custom';
  $('#pm-custom-fields')?.classList.toggle('disabled', !isCustom);
}

async function openProjectModelDialog() {
  if (!S.project) return;
  try {
    const s = await api('/api/settings');
    S.settings = s;
    S.presets = s.presets || {};
    S.modelsByProvider = {};
  } catch {
    /* keep cached presets */
  }
  $('#pm-title').textContent = `Modèles du projet #${S.project.name}`;
  populateProviderSelect($('#pm-provider'), S.presets);
  populateProviderSelect($('#pm-rev-provider'), S.presets);

  const hasCustom = Boolean(S.project.provider || S.project.model || S.project.review_provider || S.project.review_model);
  $('#pm-mode').value = hasCustom ? 'custom' : 'inherit';

  const eff = S.project.effectiveModel || {};
  const prov = S.project.provider || eff.provider || S.settings?.provider || 'codex';
  const model = S.project.model || eff.model || S.settings?.model || '';
  const revProv = S.project.review_provider || eff.reviewProvider || S.settings?.reviewer?.provider || prov;
  const revModel = S.project.review_model || eff.reviewModel || S.settings?.reviewer?.model || '';

  $('#pm-provider').value = prov;
  $('#pm-rev-provider').value = revProv;
  syncProjectModelModeUI();
  $('#project-model-dialog').showModal();

  await Promise.all([
    syncModelControl(prov, 'agent', $('#pm-model-select'), $('#pm-model'), model),
    syncModelControl(revProv, 'reviewer', $('#pm-rev-model-select'), $('#pm-rev-model'), revModel),
  ]);
}

$('#pm-mode')?.addEventListener('change', syncProjectModelModeUI);
$('#pm-provider')?.addEventListener('change', () => {
  const key = $('#pm-provider').value;
  syncModelControl(key, 'agent', $('#pm-model-select'), $('#pm-model'), '');
});
$('#pm-rev-provider')?.addEventListener('change', () => {
  const key = $('#pm-rev-provider').value;
  syncModelControl(key, 'reviewer', $('#pm-rev-model-select'), $('#pm-rev-model'), '');
});
$('#pm-refresh-models')?.addEventListener('click', async () => {
  const btn = $('#pm-refresh-models');
  if (btn) btn.disabled = true;
  try {
    S.modelsByProvider = {};
    const prevP1 = $('#pm-provider').value;
    const prevP2 = $('#pm-rev-provider').value;
    const curAgent = readModelValue(prevP1, $('#pm-model-select'), $('#pm-model'));
    const curRev = readModelValue(prevP2, $('#pm-rev-model-select'), $('#pm-rev-model'));
    const s = await api('/api/settings');
    S.settings = s;
    S.presets = s.presets || S.presets;
    populateProviderSelect($('#pm-provider'), S.presets);
    populateProviderSelect($('#pm-rev-provider'), S.presets);
    const p1 = S.presets[prevP1] ? prevP1 : s.provider;
    const p2 = S.presets[prevP2] ? prevP2 : s.reviewer?.provider || p1;
    $('#pm-provider').value = p1;
    $('#pm-rev-provider').value = p2;
    await syncModelControl(p1, 'agent', $('#pm-model-select'), $('#pm-model'), curAgent, { refresh: true });
    await syncModelControl(p2, 'reviewer', $('#pm-rev-model-select'), $('#pm-rev-model'), curRev, { refresh: p2 !== p1 });
  } finally {
    if (btn) btn.disabled = false;
  }
});
$('#project-model-btn')?.addEventListener('click', openProjectModelDialog);
$('#project-model-dialog')?.addEventListener('click', (e) => {
  if (e.target.id === 'project-model-dialog') e.target.close();
});
$('#pm-save')?.addEventListener('click', async (e) => {
  e.preventDefault();
  if (!S.project) return;
  const isCustom = $('#pm-mode').value === 'custom';
  const prov = $('#pm-provider').value;
  const revProv = $('#pm-rev-provider').value;
  const patch = isCustom
    ? {
        provider: prov,
        model: readModelValue(prov, $('#pm-model-select'), $('#pm-model')),
        reviewProvider: revProv,
        reviewModel: readModelValue(revProv, $('#pm-rev-model-select'), $('#pm-rev-model')),
      }
    : { provider: null, model: null, reviewProvider: null, reviewModel: null };

  const updated = await api(`/api/projects/${encodeURIComponent(S.project.id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  S.projects = S.projects.map((p) => (p.id === updated.id ? updated : p));
  S.project = updated;
  $('#project-model-dialog').close();
  renderSidebar();
  syncChannelHeader();
});

// ------------------------------------------------------------------ boot
async function hydrateAuthenticatedWorkspace() {
  const s = await api('/api/settings');
  S.authenticated = true;
  S.settings = s;
  S.presets = s.presets || S.presets;
  $('#model').textContent = formatModelSummary(s);
  if (!s.skillDir) $('#model').title = 'WHATIF_SKILL_DIR introuvable : le scaffold et les scripts ne marcheront pas';
  await loadProjects();
  if (S.projects.length) {
    const savedId = localStorage.getItem('whatif.lastProject');
    const ordered = sortedProjects(S.projects);
    const initial =
      ordered.find((p) => p.id === savedId && !p.archived_at) ||
      ordered.find((p) => !p.archived_at) ||
      ordered[0];
    await selectProject(initial);
  } else {
    renderEmptyWorkspace();
  }
}

(async function boot() {
  // Never keep auth tokens in localStorage (clean up any legacy value from older builds)
  try {
    localStorage.removeItem('whatif.token');
  } catch {}
  try {
    const st = await api('/api/auth/status');
    S.authRequired = Boolean(st?.authRequired);
    S.authenticated = Boolean(st?.authenticated);
  } catch {
    /* ignore */
  }
  try {
    await hydrateAuthenticatedWorkspace();
  } catch (e) {
    S.authenticated = false;
    messagesBox().append(
      el('div', { class: 'think-row', text: `Connexion impossible : ${e.message}. Si le serveur exige un token, ouvre ⚙.` }),
    );
  }
  updateRunningUI();
})();
