// Run in a fresh checkout. --deploy writes artifacts to the CI working tree only.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const marked = require('../vendor/marked.min.js');
const search = require('../assets/search.js');
process.chdir(path.resolve(__dirname, '..'));
const manifestPath = 'content/manifest.json';
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const routes = new Set(), index = {}, links = [], rows = [];
const sectionsByRoute = new Map();
function collect(project, docs, isChild = false) {
  for (const doc of docs) {
    for (const slug of [doc.slug, ...(doc.aliases || [])]) {
      const route = project.id + '/' + slug;
      assert(!routes.has(route), 'Duplicate route ' + route);
      routes.add(route);
    }
    assert(!isChild || !doc.children?.length, doc.file + ' exceeds two levels of entries');
    assert(!index[doc.file], 'Duplicate file ' + doc.file);
    assert(doc.title && doc.summary && !/^\d+[. ·]/.test(doc.title), 'Check chapter title or summary: ' + doc.file);
    assert(!/[?？]/.test(doc.title + doc.summary), 'Use a descriptive title and summary: ' + doc.file);
    const md = fs.readFileSync('content/' + doc.file, 'utf8');
    index[doc.file] = search.sections(md);
    assert(index[doc.file].every(([title]) => !/[?？]$/.test(title)), 'Use descriptive headings: ' + doc.file);
    assert(index[doc.file].length > 1, doc.file + ' has no section headings');
    assert(/^(?:!\[|```mermaid)/m.test(md), doc.file + ' missing a figure or diagram');
    sectionsByRoute.set(project.id + '/' + doc.slug, index[doc.file].length - 1);
    rows.push(search.prepare(project, doc, index[doc.file]));
    marked.walkTokens(marked.lexer(md), token => {
      if (token.type === 'link' && token.href.startsWith('#/')) {
        links.push([doc.file, token.href.slice(2).split('?')[0]]);
      }
      if (token.type === 'image' && !/^(https?:|data:)/.test(token.href)) {
        assert(fs.existsSync(token.href), doc.file + ' missing ' + token.href);
      }
    });
    collect(project, doc.children || [], true);
  }
}
for (const p of manifest.projects) {
  assert(manifest.categories.includes(p.category), p.id);
  collect(p, p.docs);
}
for (const { project, doc } of rows) {
  for (const [from, target] of Object.entries(doc.legacySections || {})) {
    const [route, part] = typeof target === 'number'
      ? [project.id + '/' + doc.slug, target] : target.split('?part=');
    assert(Number.isInteger(+part) && +part > 0 && +part <= sectionsByRoute.get(route),
      `Invalid bookmark ${doc.file}?section=${from} -> ${target}`);
  }
}
const missing = links.filter(([, route]) => route && !routes.has(route));
assert.deepEqual(missing, [], 'Missing routes ' + JSON.stringify(missing));
console.log(rows.length, 'documents,', links.length, 'internal links checked.');
for (const [query, file] of Object.entries({
  'OpenClaw': 'openclaw/overview.md', 'OpenClaw 路由': 'openclaw/sessions-and-agents.md',
  'OpenClaw 压缩': 'openclaw/compaction.md', 'OpenClaw 插话': 'openclaw/agent-loop/steering.md',
  'OpenClaw 记忆': 'openclaw/memory/index.md', 'Dreaming': 'dreaming-history.md',
  'Agent Loop': 'agent-runtime/react.md', 'MCP': 'mcp-architecture.md', 'WorldState': 'world-state.md',
  'ACP': 'acp.md', 'ACP协议': 'acp.md', 'Streamable HTTP': 'mcp-transport.md', 'SSE': 'mcp-transport.md', 'Incus': 'incus.md', 'Docker in Docker': 'dind.md',
  '嵌套虚拟化': 'incus.md', 'session/request_permission': 'acp.md', 'A2A': 'a2a.md',
})) {
  const results = search.search(rows, search.terms(query));
  assert(results[0]?.doc.file === file || results[0]?.doc.file.endsWith('/' + file), query + ' => ' + results[0]?.doc.file);
}
assert(search.search(rows, search.terms('CAP_SYS_ADMIN'), 'agent-sandbox').some(r =>
  r.doc.file.endsWith('/dind.md') && r.section > 0));
assert.equal(search.search(rows, search.terms('acp'), 'agent-sandbox').some(r => r.project.id !== 'agent-sandbox'), false);
console.log('Search checks passed.');
if (process.argv.includes('--deploy')) {
  const data = JSON.stringify(index);
  fs.writeFileSync('content/search-index.json', data);
  manifest.searchIndex = 'search-index.json?v=' + require('node:crypto').createHash('sha256').update(data).digest('hex').slice(0, 12);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log('Search index:', Buffer.byteLength(data), 'bytes');
}
