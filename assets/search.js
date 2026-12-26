// The publisher and the local, build-free preview use the same section boundaries.
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('../vendor/marked.min.js'));
  else root.NotesSearch = factory(root.marked);
})(globalThis, (marked) => {
  function sections(markdown) {
    const parts = [['', []]];
    for (const token of marked.lexer(markdown)) {
      if (token.type === 'heading' && [2, 3].includes(token.depth)) {
        parts.push([clean(token.text), []]);
      } else if (token.type === 'code') {
        if (token.lang !== 'mermaid') parts.at(-1)[1].push(token.text);
      } else {
        parts.at(-1)[1].push(clean(token.raw));
      }
    }
    return parts.map(([title, body]) => [title, body.join(' ').replace(/\s+/g, ' ').trim()]);
  }

  function clean(text) {
    return text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[![A-Z]+\]/g, '')
      .replace(/<[^>]+>|[`*#|>]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  const synonyms = [
    ['dind', 'docker in docker', 'docker-in-docker', 'docker 嵌套', '嵌套 docker'],
    ['user namespace', 'userns', '用户命名空间'],
    ['嵌套虚拟化', 'nested virtualization', '嵌套 kvm'],
    ['sse', 'server-sent events', 'text/event-stream'],
    ['沙箱', 'sandbox'], ['上下文压缩', 'compaction', '上下文修剪与压缩'],
    ['智能体', 'agent'], ['kv cache', 'kvcache'], ['微虚拟机', 'microvm'],
  ];

  function terms(input) {
    const query = input.toLowerCase().trim()
      .replace(/([a-z0-9])([一-鿿])/g, '$1 $2').replace(/([一-鿿])([a-z0-9])/g, '$1 $2')
      .replace(/\s+/g, ' ');
    if (!query) return [];
    const phrase = synonyms.find(group => group.includes(query));
    if (phrase) return [[query, ...phrase.filter(t => t !== query)]];
    return [...new Set(query.split(/\s+/))].map(word =>
      [word, ...(synonyms.find(group => group.includes(word)) || []).filter(t => t !== word)]);
  }

  function prepare(project, doc, parts = []) {
    const meta = [doc.title, (doc.tags || []).join(' '), doc.summary || '', [project.shortName, project.name].join(' ')];
    return {
      project, doc, parts, meta: meta.map(s => s.toLowerCase()),
      fields: parts.map(pair => pair.map(s => s.toLowerCase())),
    };
  }

  function score(text, group) {
    for (let i = 0; i < group.length; i++) {
      const word = group[i];
      // Avoid matching "SSE" inside "assets" or "messages".
      const match = /^[a-z]{1,3}$/.test(word)
        ? new RegExp('(?:^|[^a-z])' + word + '(?![a-z])').test(text)
        : text.includes(word);
      if (match) return i === 0 ? 1 : 0.8;
    }
    return 0;
  }

  function search(rows, groups, scope) {
    const matches = [];
    const words = groups.map(group => group[0]);
    const phrase = words.join(' ');
    for (const { project, doc, meta, fields, parts } of rows) {
      if (scope && scope !== project.id && scope !== project.category) continue;
      const base = groups.map(group =>
        Math.max(...meta.map((s, i) => score(s, group) * [75, 55, 24, 18][i])));
      const totals = [...base];
      let best = 0, section = 0;
      fields.forEach(([heading, body], index) => {
        let rank = 0;
        groups.forEach((group, i) => {
          const weight = score(heading, group) * 38 || score(body, group) * 9;
          totals[i] = Math.max(totals[i], weight);
          rank += weight + (weight && !base[i] ? 40 : 0);
        });
        if (rank > best) { best = rank; section = index; }
      });
      if (!totals.every(Boolean)) continue;
      const [title, body] = parts[section] || ['', ''];
      const offsets = groups.flat().map(t => body.toLowerCase().indexOf(t)).filter(n => n >= 0);
      const start = Math.max(0, Math.min(...offsets, body.length) - 24);
      const snippet = offsets.length ? (start ? '…' : '') + body.slice(start, start + 100) : doc.summary;
      const subject = meta[0].replace(/^[\d. ·]+/, '');
      const exact = groups.length === 1 && doc.slug.split('/').at(-1) === groups[0][0];
      // For "OpenClaw 路由", prioritize the routing chapter over articles
      // that merely cite it. A bare project name opens its first chapter.
      const name = (project.shortName || project.id).toLowerCase();
      const names = [name, project.id, ...(project.searchNames || [])];
      const projectOnly = names.includes(phrase);
      const inProject = projectOnly || names.some(n => words.includes(n));
      const entry = projectOnly && project.docs?.[0] === doc;
      const tags = (doc.tags || []).map(t => t.toLowerCase());
      const keyword = tags.includes(phrase) || (inProject && tags.some(t => t !== name && words.includes(t)));
      const topic = entry || exact || keyword || Boolean(phrase && subject.startsWith(phrase));
      const primary = subject.startsWith(phrase + ' ');
      const rank = (primary ? 35 : 0) + (entry ? 180 : inProject ? 85 : 0) + (exact ? 70 : topic ? 40 : 0)
        + (keyword ? 30 : 0) + totals.reduce((sum, v) => sum + v, 0) + best * 0.4;
      matches.push({ project, doc, rank, section: topic ? 0 : section, title: topic ? '' : title, snippet: topic ? doc.summary : snippet });
    }
    return matches.sort((a, b) => b.rank - a.rank);
  }
  return { sections, prepare, search, terms };
});
