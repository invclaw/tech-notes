(() => {
  const state = {
    manifest: null,
    docsCache: new Map(),
    currentRoute: '',
    theme: localStorage.getItem('tech-kb-theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  };

  const els = {
    siteTitle: document.getElementById('site-title'),
    siteSubtitle: document.getElementById('site-subtitle'),
    sidebar: document.getElementById('sidebar'),
    sidebarBackdrop: document.getElementById('sidebar-backdrop'),
    sidebarNav: document.getElementById('sidebar-nav'),
    sidebarStats: document.getElementById('sidebar-stats'),
    docContainer: document.getElementById('doc-container'),
    tocAside: document.getElementById('toc-aside'),
    tocNav: document.getElementById('toc-nav'),
    themeToggle: document.getElementById('theme-toggle'),
    menuToggle: document.getElementById('menu-toggle'),
    searchTrigger: document.getElementById('search-trigger'),
    mobileSearchBtn: document.getElementById('mobile-search-btn'),
    searchModal: document.getElementById('search-modal'),
    searchInput: document.getElementById('search-input'),
    searchScope: document.getElementById('search-scope'),
    searchStatus: document.getElementById('search-status'),
    searchResults: document.getElementById('search-results'),
    lightbox: document.getElementById('lightbox'),
    lightboxBody: document.getElementById('lightbox-body'),
    lightboxCaption: document.getElementById('lightbox-caption'),
    lightboxClose: document.getElementById('lightbox-close'),
    lightboxZoomIn: document.getElementById('lightbox-zoom-in'),
    lightboxZoomOut: document.getElementById('lightbox-zoom-out'),
    lightboxZoomReset: document.getElementById('lightbox-zoom-reset'),
    lightboxZoomLabel: document.getElementById('lightbox-zoom-label'),
    hljsLight: document.getElementById('hljs-theme-light'),
    hljsDark: document.getElementById('hljs-theme-dark'),
  };

  const lbState = {
    zoom: 1,
    baseWidth: 800,
    baseHeight: 600,
    targetEl: null,
  };

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('tech-kb-theme', theme);
    if (els.hljsLight && els.hljsDark) {
      els.hljsLight.disabled = theme === 'dark';
      els.hljsDark.disabled = theme !== 'dark';
    }
    if (window.mermaid) {
      const isDark = theme === 'dark';
      window.mermaid.initialize({
        startOnLoad: false,
        theme: isDark ? 'base' : 'default',
        themeVariables: isDark
          ? {
              darkMode: true,
              background: '#151821',
              primaryColor: '#1e293b',
              primaryTextColor: '#f1f5f9',
              primaryBorderColor: '#60a5fa',
              lineColor: '#94a3b8',
              secondaryColor: '#1e2436',
              tertiaryColor: '#1a2030',
              textColor: '#f1f5f9',
              nodeTextColor: '#f1f5f9',
              edgeLabelBackground: '#151821',
              clusterBkg: '#161b26',
              clusterBorder: '#334155',
            }
          : undefined,
        securityLevel: 'loose',
        flowchart: { curve: 'basis' },
      });
    }
  }

  // The diagram library is the largest file on the site. Fetch it once and
  // only when the reader opens a page that contains a Mermaid diagram.
  function loadMermaid() {
    if (!state.mermaidPromise) {
      state.mermaidPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = './vendor/mermaid.min.js';
        script.onload = () => { applyTheme(state.theme); resolve(); };
        script.onerror = () => {
          state.mermaidPromise = null;
          reject(new Error('无法加载流程图组件'));
        };
        document.head.appendChild(script);
      });
    }
    return state.mermaidPromise;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function loadManifest() {
    const res = await fetch('./content/manifest.json?t=' + Date.now());
    if (!res.ok) throw new Error('无法加载 manifest.json');
    state.manifest = await res.json();
    for (const project of state.manifest.projects) {
      project.docs.forEach((chapter, index) => {
        chapter.number = String(index + 1).padStart(2, '0');
        chapter.children?.forEach((child, i) => { child.number = `${index + 1}.${i + 1}`; });
      });
    }
    if (state.manifest.site?.title) {
      els.siteTitle.textContent = state.manifest.site.title;
    }
    if (state.manifest.site?.subtitle) {
      els.siteSubtitle.textContent = state.manifest.site.subtitle;
    }
    renderSidebar();
  }

  function flattenDocs(docs, parent = null) {
    const out = [];
    for (const doc of docs || []) {
      out.push({ doc, parent });
      if (doc.children && doc.children.length) {
        out.push(...flattenDocs(doc.children, doc));
      }
    }
    return out;
  }

  function getAllDocs() {
    const list = [];
    for (const proj of state.manifest.projects || []) {
      for (const { doc, parent } of flattenDocs(proj.docs || [])) {
        list.push({ project: proj, doc, parent });
      }
    }
    return list;
  }

  function renderNavItems(projId, docs, activeRoute) {
    return docs.map(doc => {
      const route = `${projId}/${doc.slug}`;
      const hasChildren = doc.children?.length;
      return `
        <li class="nav-doc-item${hasChildren ? ' collapsed' : ''}">
          <div class="nav-doc-row">
            <a class="nav-doc-link ${activeRoute === route ? 'active' : ''}" href="#/${escapeHtml(route)}">
              <span class="nav-number">${doc.number}</span>
              <span>${escapeHtml(doc.title)}</span>
            </a>
            ${hasChildren ? `<button class="nav-sub-toggle" aria-expanded="false" type="button" aria-label="${escapeHtml(doc.title)}的细读文章">
              <svg class="nav-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                <polyline points="6 9 12 15 18 9"></polyline>
              </svg>
            </button>` : ''}
          </div>
          ${hasChildren ? `<ul class="nav-sub-list">${renderNavItems(projId, doc.children, activeRoute)}</ul>` : ''}
        </li>`;
    }).join('');
  }

  function groupProjectsByCategory(projects) {
    const order = state.manifest.categories || [];
    const groups = new Map();
    for (const c of order) groups.set(c, []);
    for (const proj of projects || []) {
      const cat = proj.category || '专题知识';
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(proj);
    }
    return Array.from(groups.entries()).filter(([, list]) => list.length > 0);
  }

  function renderSidebar() {
    const projects = state.manifest.projects || [];
    const totalDocs = projects.reduce((sum, p) => sum + flattenDocs(p.docs || []).length, 0);
    els.sidebarStats.textContent = `${projects.length} 个专题 · ${totalDocs} 篇知识文档`;

    const route = getCurrentRoute();
    let html = `
      <a class="nav-home-link ${route === '' ? 'active' : ''}" href="#/">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
          <polyline points="9 22 9 12 15 12 15 22"></polyline>
        </svg>
        <span>知识库首页</span>
      </a>
    `;

    for (const [category, catProjects] of groupProjectsByCategory(projects)) {
      html += `<div class="nav-category-label">${escapeHtml(category)}</div>`;
      for (const proj of catProjects) {
        html += `
          <div class="nav-project collapsed" data-project="${escapeHtml(proj.id)}">
            <button class="nav-project-header" aria-expanded="false" type="button">
              <span class="nav-project-title">
                <svg class="nav-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                  <polyline points="6 9 12 15 18 9"></polyline>
                </svg>
                <span>${escapeHtml(proj.shortName || proj.name)}</span>
              </span>
              <small>${proj.docs.length} 章</small>
            </button>
            <ul class="nav-doc-list">
              ${renderNavItems(proj.id, proj.docs || [], route)}
            </ul>
          </div>
        `;
      }
    }

    els.sidebarNav.innerHTML = html;

    els.sidebarNav.querySelectorAll('.nav-project-header').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.setAttribute('aria-expanded', !btn.closest('.nav-project').classList.toggle('collapsed'));
      });
    });

    els.sidebarNav.querySelectorAll('.nav-sub-toggle').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.setAttribute('aria-expanded', !btn.closest('.nav-doc-item').classList.toggle('collapsed'));
      });
    });

    els.sidebarNav.querySelectorAll('a').forEach((a) => {
      a.addEventListener('click', closeMobileSidebar);
    });

    syncSidebarActive(route, true);
  }

  function syncSidebarActive(route, instant = false) {
    const targetHash = route ? `#/${route}` : '#/';
    let activeEl = null;

    els.sidebarNav.querySelectorAll('a.nav-home-link, a.nav-doc-link').forEach((a) => {
      const isMatch = a.getAttribute('href') === targetHash;
      a.classList.toggle('active', isMatch);
      if (isMatch) { activeEl = a; a.setAttribute('aria-current', 'page'); }
      else a.removeAttribute('aria-current');
    });

    if (!activeEl) return;
    els.sidebarNav.querySelectorAll('.nav-project').forEach(node => {
      const show = node.contains(activeEl);
      node.classList.toggle('collapsed', !show);
      node.querySelector('.nav-project-header').setAttribute('aria-expanded', String(show));
    });

    // Keep the main sequence visible, including when paging through a long topic.
    els.sidebarNav.querySelectorAll('.nav-sub-toggle').forEach(btn => {
      const chapter = btn.closest('.nav-doc-item');
      const show = chapter.contains(activeEl);
      chapter.classList.toggle('collapsed', !show);
      btn.setAttribute('aria-expanded', String(show));
    });

    // Smoothly scroll active item into view if outside the visible sidebar viewport
    const navRect = els.sidebarNav.getBoundingClientRect();
    const itemRect = activeEl.getBoundingClientRect();
    const margin = 24;
    if (itemRect.top < navRect.top + margin || itemRect.bottom > navRect.bottom - margin) {
      activeEl.scrollIntoView({
        block: 'center',
        behavior: instant ? 'auto' : 'smooth',
      });
    }
  }

  function getCurrentRoute() {
    const hash = window.location.hash || '#/';
    return hash.replace(/^#\/?/, '').split('?')[0].replace(/\/$/, '');
  }

  function resolveRoute(route) {
    for (const { project, doc } of getAllDocs()) {
      if ((doc.aliases || []).some((alias) => `${project.id}/${alias}` === route)) {
        return `${project.id}/${doc.slug}`;
      }
    }
    return route;
  }

  async function fetchMarkdown(path) {
    if (state.docsCache.has(path)) return state.docsCache.get(path);
    const res = await fetch(`./content/${path}?t=${Date.now()}`);
    if (!res.ok) throw new Error(`文档不存在：${path}`);
    const text = await res.text();
    state.docsCache.set(path, text);
    return text;
  }

  function slugifyHeading(text, index) {
    const base = text
      .toLowerCase()
      .replace(/[^\u4e00-\u9fa5a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-');
    return base ? `${base}-${index}` : `section-${index}`;
  }

  function transformCallouts(container) {
    const types = {
      FOCUS: { cls: 'callout-focus', label: '重点讨论结论' },
      IMPORTANT: { cls: 'callout-focus', label: '重点讨论结论' },
      TIP: { cls: 'callout-tip', label: '工程实践建议' },
      WARNING: { cls: 'callout-warning', label: '易错点 / 避坑' },
      NOTE: { cls: 'callout-note', label: '背景说明' },
    };

    container.querySelectorAll('blockquote').forEach((bq) => {
      const firstP = bq.querySelector('p');
      if (!firstP) return;
      const match = firstP.innerHTML.match(/^\[!(FOCUS|IMPORTANT|TIP|WARNING|NOTE)\](?:\s+([^\n<]+))?(?:<br\s*\/?>|\n)?([\s\S]*)$/i);
      if (!match) return;
      const key = match[1].toUpperCase();
      const customTitle = match[2] ? match[2].trim() : '';
      const rest = (match[3] || '').trim();
      const cfg = types[key] || types.NOTE;

      const div = document.createElement('div');
      div.className = `callout ${cfg.cls}`;
      const titleEl = document.createElement('div');
      titleEl.className = 'callout-title';
      titleEl.textContent = customTitle || cfg.label;
      div.appendChild(titleEl);

      if (rest) {
        firstP.innerHTML = rest;
      } else {
        firstP.remove();
      }
      while (bq.firstChild) div.appendChild(bq.firstChild);
      bq.replaceWith(div);
    });
  }

  async function enhanceRenderedDom(container) {
    // Wrap tables
    container.querySelectorAll('table').forEach((table) => {
      const wrap = document.createElement('div');
      wrap.className = 'table-wrap';
      table.parentNode.insertBefore(wrap, table);
      wrap.appendChild(table);
    });

    // Callouts
    transformCallouts(container);

    // Code blocks & Mermaid
    const mermaidBlocks = [];
    container.querySelectorAll('pre > code').forEach((codeEl) => {
      const pre = codeEl.parentElement;
      const langClass = Array.from(codeEl.classList).find((c) => c.startsWith('language-'));
      const lang = langClass ? langClass.replace('language-', '') : 'text';

      if (lang === 'mermaid') {
        const card = document.createElement('div');
        card.className = 'mermaid-card';
        card.setAttribute('aria-busy', 'true');
        card.dataset.mermaidSrc = codeEl.textContent;
        card.innerHTML = `<div class="mermaid">${escapeHtml(codeEl.textContent)}</div>`;
        pre.replaceWith(card);
        mermaidBlocks.push(card);
        return;
      }

      if (window.hljs && window.hljs.getLanguage(lang)) {
        window.hljs.highlightElement(codeEl);
      }

      const wrap = document.createElement('div');
      wrap.className = 'code-block-wrap';
      const header = document.createElement('div');
      header.className = 'code-block-header';
      header.innerHTML = `<span>${escapeHtml(lang)}</span><button class="copy-btn" type="button">复制</button>`;
      const copyBtn = header.querySelector('.copy-btn');
      copyBtn.addEventListener('click', async () => {
        try {
          if (navigator.clipboard) await navigator.clipboard.writeText(codeEl.textContent);
          else {
            const selection = getSelection();
            selection.selectAllChildren(codeEl);
            if (!document.execCommand('copy')) throw new Error();
            selection.removeAllRanges();
          }
          copyBtn.textContent = '已复制';
          setTimeout(() => { copyBtn.textContent = '复制'; }, 1500);
        } catch {
          copyBtn.textContent = '复制失败';
        }
      });

      pre.parentNode.insertBefore(wrap, pre);
      wrap.appendChild(header);
      wrap.appendChild(pre);
    });

    // Images lightbox + caption
    container.querySelectorAll('img').forEach((img) => {
      if (img.alt) {
        const cap = document.createElement('div');
        cap.className = 'figure-caption';
        cap.textContent = img.alt;
        img.insertAdjacentElement('afterend', cap);
      }
      img.addEventListener('click', () => {
        openImgLightbox(img, img.alt || '图解预览（支持滚轮滚动与顶部缩放）');
      });
    });

    // Navigation and image controls should work even on a slow first diagram load.
    if (mermaidBlocks.length) {
      try {
        await loadMermaid();
        if (!container.isConnected) return;
        await window.mermaid.run({ nodes: mermaidBlocks.map((c) => c.querySelector('.mermaid')) });
        mermaidBlocks.forEach((card) => {
          card.tabIndex = 0;
          card.setAttribute('role', 'button');
          card.setAttribute('aria-label', '放大流程图');
          card.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); card.click(); }
          });
          card.addEventListener('click', () => {
            const svg = card.querySelector('svg');
            if (svg) openSvgLightbox(svg, '架构 / 流程图（支持滚轮滚动与顶部缩放）');
          });
        });
      } catch (err) {
        console.error('Mermaid render error:', err);
        for (const card of mermaidBlocks) {
          if (card.querySelector('svg:not([aria-roledescription="error"])')) continue;
          const source = document.createElement('pre');
          source.textContent = card.dataset.mermaidSrc;
          card.replaceChildren('图表加载失败，以下为原始描述。', source);
        }
      } finally {
        mermaidBlocks.forEach(card => card.removeAttribute('aria-busy'));
      }
    }
  }

  function routeParams() {
    return new URLSearchParams(location.hash.split('?')[1]);
  }

  function sectionLink(index) {
    return `#/${state.currentRoute}?part=${index + 1}`;
  }

  function jumpToSection() {
    const section = Number(routeParams().get('part'));
    const heading = els.docContainer.querySelectorAll('.markdown-body h2, .markdown-body h3')[section - 1];
    if (heading) heading.scrollIntoView({ block: 'start' });
    else window.scrollTo(0, 0);
  }

  function buildToc(container) {
    const headings = [...container.querySelectorAll('h2, h3')];
    els.tocAside.hidden = !headings.length;
    if (!headings.length) return;
    els.tocNav.innerHTML = headings.map((h, i) => {
      h.id = slugifyHeading(h.textContent, i);
      return `<a class="toc-link level-${h.tagName[1]}" href="${sectionLink(i)}" data-target="${h.id}">${escapeHtml(h.textContent)}</a>`;
    }).join('');
    const small = document.createElement('details');
    small.className = 'compact-toc';
    small.innerHTML = `<summary>本页目录 · ${headings.length} 节</summary>${els.tocNav.innerHTML}`;
    small.addEventListener('click', e => { if (e.target.closest('a')) small.open = false; });
    container.before(small);

    const links = [...els.tocNav.children];
    state.observer = new IntersectionObserver(entries => {
      const hit = entries.find(e => e.isIntersecting);
      if (hit) links.forEach(l => l.classList.toggle('active', l.dataset.target === hit.target.id));
    }, { rootMargin: '-20px 0px -70% 0px' });
    headings.forEach(h => state.observer.observe(h));
  }

  const guideIcons = {
    protocols: 'M3 8h17l-4-4M21 16H4l4 4',
    sandbox: 'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10M7 5l9 5',
    loop: 'M20 10A8 8 0 0 0 5 7L3 10m0-6v6h6M4 14a8 8 0 0 0 15 3l2-3m0 6v-6h-6',
    context: 'M4 4h16v13H9l-5 4zM8 9h8M8 13h5',
    ui: 'M2 4h20v16H2zM2 9h20M8 9v11',
    infra: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  };

  function guideIcon(id) {
    return `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${guideIcons[id] || guideIcons.infra}"/></svg>`;
  }

  function guideSteps(guide, current = '') {
    const docs = getAllDocs();
    return guide.steps.map(({ route, label }, i) => {
      const entry = docs.find(({ doc, project }) => route === project.id + '/' + doc.slug);
      const active = current === route;
      return `<a href="#/${escapeHtml(route)}" ${active ? 'aria-current="page"' : ''}>
        <span class="step-n">${String(i + 1).padStart(2, '0')}</span>
        <span>${escapeHtml(label)}<small>${escapeHtml(entry?.doc.title.replace(/^[\d. ·]+/, '') || route)}</small></span>
        <span aria-hidden="true">${active ? '●' : '→'}</span></a>`;
    }).join('');
  }

  function relatedGuide(route) {
    const guide = state.manifest.guides.find(g => g.steps.some(s => s.route === route));
    return guide ? `<details class="reading-path">
      <summary>相关阅读 · ${escapeHtml(guide.title)}</summary>
      <div class="guide-steps">${guideSteps(guide, route)}</div></details>` : '';
  }

  function projectCard(project) {
    const docs = flattenDocs(project.docs);
    return `<details id="topic-${project.id}" class="topic">
      <summary>
        <span><b>${escapeHtml(project.shortName || project.name)}</b><small>${project.docs.length} 章${docs.length > project.docs.length ? ' · ' + (docs.length - project.docs.length) + ' 篇细读' : ''}</small></span>
        <span>${escapeHtml(project.focus || project.description)}</span>
      </summary>
      <div>${docs.map(({ doc, parent }) => `<a ${parent ? 'class="child"' : ''} href="#/${project.id}/${doc.slug}"><span class="nav-number">${doc.number}</span> ${escapeHtml(doc.title)}</a>`).join('')}</div>
    </details>`;
  }

  function renderHome() {
    const { projects, guides, site } = state.manifest;
    const groups = groupProjectsByCategory(projects);
    const params = routeParams();
    const active = guides.find(g => params.get('guide') === g.id) || guides[0];
    document.title = site.title + ' · ' + site.subtitle;
    els.docContainer.innerHTML = `
      <header class="intro">
        <div class="intro-text">
          <div class="edition">${projects.length} 个专题 <i></i> ${getAllDocs().length} 篇笔记</div>
          <h1>${escapeHtml(site.subtitle)}</h1>
          <button class="main-search" data-search="">
            ${els.searchTrigger.querySelector('svg').outerHTML}
            <span>搜索概念、协议、代码片段…</span><kbd>${els.searchTrigger.querySelector('kbd').textContent}</kbd>
          </button>
          <div class="quick">试试 ${['ACP', 'Incus', '上下文压缩', 'KV Cache'].map(t =>
            `<button data-search="${t}">${t}</button>`).join('')}</div>
        </div>
        <img src="./assets/layers.svg" alt="" width="370" height="218">
      </header>
      <section class="guides">
        <h2>按问题阅读</h2>
        <div class="guide-panel">
          <div class="guide-choices">${guides.map(g => `<button data-guide="${g.id}" aria-pressed="${g === active}">
            ${guideIcon(g.id)}<span>${escapeHtml(g.title)}</span><span aria-hidden="true">›</span></button>`).join('')}</div>
          <select aria-label="选择问题" class="guide-select">${guides.map(g => `<option value="${g.id}" ${g === active ? 'selected' : ''}>${escapeHtml(g.title)}</option>`).join('')}</select>
          <div aria-live="polite" class="guide-steps">${guideSteps(active)}</div>
        </div>
      </section>
      <section class="catalog">
        <div class="catalog-head"><h2>专题索引</h2>
          <div>${['全部', ...groups.map(([name]) => name)].map((name, i) =>
            `<button data-group="${i}" aria-pressed="${i === 0}">${escapeHtml(name)}</button>`).join('')}</div>
        </div>
        ${groups.map(([name, list], i) => `<section data-category="${i + 1}">
          <h3>${escapeHtml(name)}<span>${list.length}</span></h3>
          <div class="topics">${list.map(projectCard).join('')}</div></section>`).join('')}
      </section>`;

    const root = els.docContainer;
    function selectGuide(id) {
      const guide = guides.find(g => g.id === id);
      root.querySelectorAll('[data-guide]').forEach(b => b.setAttribute('aria-pressed', b.dataset.guide === id));
      root.querySelector('.guide-select').value = id;
      root.querySelector('.guide-steps').innerHTML = guideSteps(guide);
      history.replaceState(null, '', '#/?guide=' + id);
    }
    root.querySelectorAll('[data-guide]').forEach(b => b.onclick = () => selectGuide(b.dataset.guide));
    root.querySelector('.guide-select').onchange = e => selectGuide(e.target.value);
    const filters = root.querySelectorAll('[data-group]');
    filters.forEach(button => button.onclick = () => {
      filters.forEach(b => b.setAttribute('aria-pressed', b === button));
      root.querySelectorAll('[data-category]').forEach(row => {
        row.hidden = button.dataset.group !== '0' && button.dataset.group !== row.dataset.category;
      });
    });
    // Retain the catalogue state when returning from a topic with Back.
    const saved = history.state?.catalog;
    if (saved) {
      filters[saved.group]?.click();
      for (const id of saved.open) {
        const topic = document.getElementById(id);
        if (topic) topic.open = true;
      }
    }
    root.querySelector('.catalog').addEventListener('click', e => {
      if (!e.target.closest('a')) return;
      const group = [...filters].findIndex(b => b.getAttribute('aria-pressed') === 'true');
      const open = [...root.querySelectorAll('.topic[open]')].map(t => t.id);
      history.replaceState({ catalog: { group, open, y: scrollY } }, '');
    });
    if (saved) { window.scrollTo(0, saved.y); return; }
    const project = document.getElementById('topic-' + params.get('project'));
    if (project) {
      project.open = true;
      project.scrollIntoView({ block: 'start' });
    } else if (params.has('guide')) root.querySelector('.guides').scrollIntoView();
  }


  async function renderRoute(force = false) {
    if (!state.manifest) return;
    const requestedRoute = getCurrentRoute();
    let route = resolveRoute(requestedRoute);
    const params = routeParams();
    // Bookmarks from before the chapter split used ordinal ?section= links.
    const old = params.get('section');
    if (route && old && /^[1-9][0-9]*$/.test(old)) {
      const match = getAllDocs().find(({ project, doc }) => `${project.id}/${doc.slug}` === route);
      const to = match?.doc.legacySections?.[old] ?? Number(old);
      const target = typeof to === 'string' ? to : `${route}?part=${to}`;
      window.history.replaceState(null, '', `#/${target}`);
      route = getCurrentRoute();
    } else if (route !== requestedRoute) {
      window.history.replaceState(null, '', `#/${route}${params.size ? '?' + params : ''}`);
    }
    if (force !== true && route && state.ready && route === state.currentRoute) {
      jumpToSection();
      return;
    }
    state.currentRoute = route;
    state.ready = false;
    const renderId = state.renderId = (state.renderId || 0) + 1;
    state.observer?.disconnect();
    els.tocNav.replaceChildren();
    els.tocAside.hidden = true;
    els.docContainer.classList.toggle('home', !route);
    syncSidebarActive(route);

    els.docContainer.innerHTML = '<div class="loading-state">正在加载…</div>';
    window.scrollTo({ top: 0 });

    try {
      if (!route) {
        renderHome();
        return;
      }

      const [projId, ...slugParts] = route.split('/');
      const slug = slugParts.join('/');
      const project = (state.manifest.projects || []).find((p) => p.id === projId);
      const found = project && flattenDocs(project.docs).find(item => item.doc.slug === slug);
      if (!project || !found) {
        els.docContainer.innerHTML = `<div class="error-state">未找到页面 <code>${escapeHtml(route)}</code>，<a href="#/">返回首页</a></div>`;
        return;
      }

      const { doc, parent } = found;
      const md = await fetchMarkdown(doc.file);
      if (state.renderId !== renderId) return;
      const rendered = window.marked.parse(md);
      document.title = `${doc.title} · ${project.name} · ${state.manifest.site?.title || 'Tech Notes'}`;

      const chapter = parent || doc;
      const index = project.docs.indexOf(chapter);
      const prev = parent || project.docs[index - 1];
      const sibling = parent?.children[parent.children.indexOf(doc) + 1];
      const next = sibling || project.docs[index + 1];

      const subpagesHtml = (doc.children && doc.children.length)
        ? `
          <section class="subpage-section">
            <h2>本章细读</h2>
            <div class="subpage-grid">
              ${doc.children.map((c) => `
                <a class="subpage-card" href="#/${escapeHtml(project.id)}/${escapeHtml(c.slug)}">
                  <strong>${c.number}　${escapeHtml(c.title)} →</strong>
                  ${c.summary ? `<p>${escapeHtml(c.summary)}</p>` : ''}
                </a>
              `).join('')}
            </div>
          </section>
        `
        : '';

      els.docContainer.innerHTML = `
        <div class="doc-meta-bar">
          <div class="doc-breadcrumb">
            <a href="#/">首页</a>
            <span>/</span>
            <a href="#/?project=${project.id}">${escapeHtml(project.shortName || project.name)}</a>
            <span>/</span>
            <span>第 ${index + 1} / ${project.docs.length} 章</span>
            ${parent ? `<span>/</span><a href="#/${escapeHtml(project.id)}/${escapeHtml(parent.slug)}">${escapeHtml(parent.title)}</a>` : ''}
          </div>
          <h1 class="doc-title-main">${escapeHtml(doc.title)}</h1>
          ${doc.summary ? `<p class="doc-summary">${escapeHtml(doc.summary)}</p>` : ''}
        </div>
        <div class="markdown-body">${rendered}</div>
        ${subpagesHtml}
        ${(prev || next) ? `
          <nav class="doc-pager" aria-label="章节导航">
            ${prev ? `<a class="pager-link prev" href="#/${escapeHtml(project.id)}/${escapeHtml(prev.slug)}"><small>← ${parent ? '回到本章' : '上一章'}</small><strong>${escapeHtml(prev.title)}</strong></a>` : '<div></div>'}
            ${next ? `<a class="pager-link next" href="#/${escapeHtml(project.id)}/${escapeHtml(next.slug)}"><small>${sibling ? '下一篇细读' : '下一章'} →</small><strong>${escapeHtml(next.title)}</strong></a>` : ''}
          </nav>
        ` : ''}
        <div class="doc-badges">
          ${(doc.tags || []).map(t => `<button class="badge accent" data-search="${escapeHtml(t)}">#${escapeHtml(t)}</button>`).join('')}
          ${doc.updatedAt ? `<span>更新于 ${escapeHtml(doc.updatedAt)}</span>` : ''}
        </div>
        ${relatedGuide(route)}
      `;

      const body = els.docContainer.querySelector('.markdown-body');
      const diagrams = enhanceRenderedDom(body);
      buildToc(body);
      state.ready = true;
      if (routeParams().has('part')) jumpToSection();

      // A diagram above a bookmarked heading can change its final position.
      await diagrams;
      if (state.renderId !== renderId) return;
      if (routeParams().has('part')) {
        const hash = location.hash;
        await Promise.all([...body.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
        if (state.renderId === renderId && hash === location.hash) jumpToSection();
      }
    } catch (err) {
      if (state.renderId !== renderId) return;
      els.docContainer.innerHTML = `<div class="error-state">加载失败：${escapeHtml(err.message)}</div>`;
    }
  }

  // Search locally. The deployment supplies one versioned index. Plain source
  // checkouts can still build the same index lazily with bounded concurrency.
  function searchRows(index = {}) {
    return getAllDocs().map(({ project, doc }) => NotesSearch.prepare(project, doc, index[doc.file]));
  }

  async function loadIndex() {
    if (state.manifest.searchIndex) {
      const res = await fetch('./content/' + state.manifest.searchIndex);
      if (!res.ok) throw new Error('搜索索引载入失败');
      return searchRows(await res.json());
    }
    const queue = getAllDocs();
    const index = {};
    async function worker() {
      while (queue.length) {
        const { doc } = queue.shift();
        index[doc.file] = NotesSearch.sections(await fetchMarkdown(doc.file));
      }
    }
    await Promise.all(Array.from({ length: 5 }, worker));
    return searchRows(index);
  }

  function openSearch(query = '') {
    if (!state.manifest) return;
    if (!els.searchModal.hidden) return els.searchInput.focus();
    state.returnFocus = document.activeElement;
    closeMobileSidebar();
    els.searchModal.hidden = false;
    document.body.style.overflow = 'hidden';
    els.searchInput.value = query;
    els.searchScope.innerHTML = '<option value="">全站</option>' +
      groupProjectsByCategory(state.manifest.projects).map(([category, projects]) =>
        `<option>${escapeHtml(category)}</option>` + projects.map(p =>
          `<option value="${p.id}">　${escapeHtml(p.shortName || p.name)}</option>`).join('')).join('');
    els.searchInput.focus();
    runSearch();
  }

  function closeSearch() {
    if (els.searchModal.hidden) return;
    els.searchModal.hidden = true;
    document.body.style.overflow = '';
    state.returnFocus?.focus({ preventScroll: true });
  }

  function highlighted(text, groups) {
    if (!groups.length) return escapeHtml(text || '');
    const words = groups.flat().sort((a, b) => b.length - a.length)
      .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const pattern = new RegExp('(' + words.join('|') + ')', 'ig');
    return (text || '').split(pattern).map((s, i) => i % 2 ? `<mark>${escapeHtml(s)}</mark>` : escapeHtml(s)).join('');
  }

  function runSearch() {
    const groups = NotesSearch.terms(els.searchInput.value);
    if (groups.length && !state.indexPromise) {
      state.indexPromise = loadIndex().then(rows => {
        state.searchRows = rows;
        if (!els.searchModal.hidden) runSearch();
      }).catch(() => {
        state.indexPromise = null;
        els.searchStatus.textContent = '正文加载失败，当前仅搜标题、标签和摘要';
      });
    }
    const matches = NotesSearch.search(state.searchRows || searchRows(), groups, els.searchScope.value);
    if (!groups.length) matches.sort((a, b) => (b.doc.updatedAt || '').localeCompare(a.doc.updatedAt || ''));
    els.searchStatus.textContent = !groups.length ? '最近更新' :
      !state.searchRows ? '正在载入正文索引…' : `找到 ${matches.length} 篇笔记`;
    els.searchResults.innerHTML = matches.map(({ project, doc, section, title, snippet }) => `
      <a class="search-item" href="#/${project.id}/${doc.slug}${section ? '?part=' + section : ''}">
        <div class="search-item-meta">${escapeHtml(project.shortName || project.name)}${title ? ' / ' + highlighted(title, groups) : ''}</div>
        <div class="search-item-title">${highlighted(doc.title, groups)}</div>
        <div class="snippet">${highlighted(snippet, groups)}</div>
      </a>`).join('') || `<div class="search-empty">${state.searchRows ? '没有匹配的笔记，试试减少关键词或切换到全站。' : '正在搜索全文…'}</div>`;
    els.searchResults.scrollTop = 0;
    els.searchResults.querySelector('a')?.classList.add('selected');
  }

  els.searchModal.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'Tab') {
      const targets = [...els.searchModal.querySelectorAll('input,button,select,a')];
      const last = targets.at(-1);
      if (e.shiftKey && e.target === targets[0]) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && e.target === last) { e.preventDefault(); targets[0].focus(); }
    }
    if (e.target !== els.searchInput) return;
    const items = [...els.searchResults.querySelectorAll('a')];
    if (!items.length) return;
    const current = items.findIndex(a => a.classList.contains('selected'));
    if (e.key === 'Enter') { e.preventDefault(); items[current]?.click(); }
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      const next = items[(current + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
      items[current]?.classList.remove('selected');
      next.classList.add('selected');
      next.scrollIntoView({ block: 'nearest' });
    }
  });


  // Lightbox
  function applyLightboxZoom() {
    if (!lbState.targetEl) return;
    const w = Math.max(120, Math.round(lbState.baseWidth * lbState.zoom));
    const h = Math.max(120, Math.round(lbState.baseHeight * lbState.zoom));
    lbState.targetEl.style.width = `${w}px`;
    lbState.targetEl.style.height = `${h}px`;
    if (lbState.targetEl.tagName.toLowerCase() === 'svg') {
      lbState.targetEl.setAttribute('width', String(w));
      lbState.targetEl.setAttribute('height', String(h));
    }
    if (els.lightboxZoomLabel) {
      els.lightboxZoomLabel.textContent = `${Math.round(lbState.zoom * 100)}%`;
    }
  }

  function openSvgLightbox(svg, caption) {
    const vb = svg.viewBox && svg.viewBox.baseVal;
    const rect = svg.getBoundingClientRect();
    let bw = vb && vb.width > 0 ? vb.width : rect.width || 800;
    let bh = vb && vb.height > 0 ? vb.height : rect.height || 600;
    const clone = svg.cloneNode(true);
    clone.removeAttribute('style');
    if (!clone.getAttribute('viewBox')) {
      clone.setAttribute('viewBox', `0 0 ${bw} ${bh}`);
    }
    const stage = document.createElement('div');
    stage.className = 'lightbox-stage';
    stage.appendChild(clone);
    els.lightboxBody.innerHTML = '';
    els.lightboxBody.appendChild(stage);
    els.lightboxCaption.textContent = caption || '';
    lbState.baseWidth = bw;
    lbState.baseHeight = bh;
    lbState.targetEl = clone;
    const availW = Math.min(window.innerWidth * 0.9, 1260) - 48;
    lbState.zoom = bw < availW * 0.7 ? Math.min(1.35, availW / bw) : 1;
    applyLightboxZoom();
    els.lightbox.hidden = false;
    els.lightboxBody.scrollTop = 0;
    els.lightboxBody.scrollLeft = 0;
    document.body.style.overflow = 'hidden';
  }

  function openImgLightbox(img, caption) {
    const rect = img.getBoundingClientRect();
    const bw = img.naturalWidth || rect.width || 800;
    const bh = img.naturalHeight || rect.height || 500;
    const clone = document.createElement('img');
    clone.src = img.src;
    clone.alt = img.alt || '';
    const stage = document.createElement('div');
    stage.className = 'lightbox-stage';
    stage.appendChild(clone);
    els.lightboxBody.innerHTML = '';
    els.lightboxBody.appendChild(stage);
    els.lightboxCaption.textContent = caption || '';
    lbState.baseWidth = bw;
    lbState.baseHeight = bh;
    lbState.targetEl = clone;
    const availW = Math.min(window.innerWidth * 0.9, 1260) - 48;
    lbState.zoom = bw > availW ? Math.max(0.5, availW / bw) : 1;
    applyLightboxZoom();
    els.lightbox.hidden = false;
    els.lightboxBody.scrollTop = 0;
    els.lightboxBody.scrollLeft = 0;
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    els.lightbox.hidden = true;
    els.lightboxBody.innerHTML = '';
    lbState.targetEl = null;
    document.body.style.overflow = '';
  }

  // Mobile sidebar
  function openMobileSidebar() {
    els.sidebar.classList.add('open');
    els.sidebarBackdrop.hidden = false;
  }
  function closeMobileSidebar() {
    els.sidebar.classList.remove('open');
    els.sidebarBackdrop.hidden = true;
  }

  // Events
  els.themeToggle.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    renderRoute(true);
  });
  els.menuToggle.addEventListener('click', openMobileSidebar);
  els.sidebarBackdrop.addEventListener('click', closeMobileSidebar);
  els.searchTrigger.addEventListener('click', () => openSearch());
  els.mobileSearchBtn.addEventListener('click', () => openSearch());
  els.searchModal.addEventListener('click', (e) => {
    if (e.target === els.searchModal) closeSearch();
  });
  els.searchInput.addEventListener('input', runSearch);
  els.searchScope.addEventListener('change', runSearch);
  document.getElementById('search-close').addEventListener('click', closeSearch);
  els.searchResults.addEventListener('click', e => {
    if (e.target.closest('a')) closeSearch();
  });
  document.addEventListener('click', e => {
    const search = e.target.closest('[data-search]');
    if (search) openSearch(search.dataset.search);
    const link = e.target.closest('a');
    if (!link || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (link.hash === location.hash && state.currentRoute) jumpToSection();
    if (link.hash === '#/') {
      closeMobileSidebar();
      if (!state.currentRoute && location.hash === '#/') window.scrollTo(0, 0);
    }
  });
  if (!navigator.platform.includes('Mac')) els.searchTrigger.querySelector('kbd').textContent = 'Ctrl K';
  els.lightboxClose.addEventListener('click', closeLightbox);
  els.lightboxZoomIn?.addEventListener('click', () => {
    lbState.zoom = Math.min(3, +(lbState.zoom + 0.25).toFixed(2));
    applyLightboxZoom();
  });
  els.lightboxZoomOut?.addEventListener('click', () => {
    lbState.zoom = Math.max(0.4, +(lbState.zoom - 0.25).toFixed(2));
    applyLightboxZoom();
  });
  els.lightboxZoomReset?.addEventListener('click', () => {
    lbState.zoom = 1;
    applyLightboxZoom();
  });
  els.lightboxBody.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      lbState.zoom = Math.min(3, Math.max(0.4, +(lbState.zoom + delta).toFixed(2)));
      applyLightboxZoom();
    }
  }, { passive: false });
  els.lightbox.addEventListener('click', (e) => {
    if (e.target === els.lightbox) closeLightbox();
  });

  document.addEventListener('keydown', (e) => {
    if (!els.lightbox.hidden && e.key !== "Escape") return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openSearch();
    } else if (e.key === 'Escape') {
      closeSearch();
      closeLightbox();
      closeMobileSidebar();
    }
  });

  window.addEventListener('hashchange', renderRoute);

  // Boot
  applyTheme(state.theme);
  loadManifest().then(renderRoute).catch((err) => {
    els.docContainer.innerHTML = `<div class="error-state">初始化失败：${escapeHtml(err.message)}</div>`;
  });
})();
