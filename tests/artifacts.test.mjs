import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => fs.readFileSync(path.join(root, name));

// Pages are assembled from partials, so staleness is judged against a fresh build of the
// current sources in a scratch copy, not against the source files themselves.
test('checked-in generated files match a fresh build of their sources', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-artifacts-test-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith('portfolio-artifacts-test-'));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile()) fs.copyFileSync(path.join(root, entry.name), path.join(directory, entry.name));
  }
  fs.cpSync(path.join(root, 'partials'), path.join(directory, 'partials'), { recursive: true });
  fs.rmSync(path.join(directory, 'index.html'), { force: true });
  const result = spawnSync(process.execPath, ['build-portfolio.js'], { cwd: directory, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const built = fs.readdirSync(path.join(directory, 'dist')).sort();
  assert.deepEqual(fs.readdirSync(path.join(root, 'dist')).sort(), built, 'dist/ has missing or leftover files; run npm run build:portfolio');
  for (const name of built) {
    assert.deepEqual(read(`dist/${name}`), fs.readFileSync(path.join(directory, 'dist', name)), `dist/${name} is stale; run npm run build:portfolio`);
  }
  assert.deepEqual(read('index.html'), fs.readFileSync(path.join(directory, 'index.html')), 'index.html is stale; run npm run build:portfolio');
});

// The checks below read the built pages, which the test above ties to the sources.
for (const filename of ['dist/index.html', 'dist/access.html', 'dist/privacy.html', 'dist/404.html']) {
  test(`${filename} has valid inline scripts, unique IDs and working local references`, () => {
    const html = read(filename).toString();
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    assert.equal(new Set(ids).size, ids.length, 'duplicate ID');
    for (const [, attributes, script] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (attributes.includes('application/ld+json')) JSON.parse(script);
      else if (!attributes.includes('src=')) new vm.Script(script, { filename });
    }
    for (const [, reference] of html.matchAll(/\b(?:href|src|poster)="([^"]+)"/g)) {
      if (reference.startsWith('#')) assert.ok(ids.includes(reference.slice(1)), `missing target ${reference}`);
      else if (!/^(?:[a-z][\w+.-]*:|\/\/)/i.test(reference)) {
        const local = reference.replace(/^\//, '').split(/[?#]/)[0] || 'index.html';
        assert.ok(fs.existsSync(path.join(root, 'dist', local)), `missing shipped file ${reference}`);
      }
    }
  });
}

for (const filename of ['dist/index.html', 'dist/access.html', 'dist/privacy.html', 'dist/404.html']) {
  test(`${filename} has a CSP that allows each inline script by hash and nothing else inline`, () => {
    const html = read(filename).toString();
    const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)?.[1];
    assert.ok(policy, 'missing CSP meta');
    const directives = new Map(policy.split(';').map(part => part.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
    const scriptSrc = directives.get('script-src');
    assert.ok(scriptSrc, 'missing script-src');
    assert.ok(!scriptSrc.includes("'unsafe-inline'") && !scriptSrc.includes("'unsafe-eval'"), 'script-src must not allow unsafe inline or eval');
    assert.deepEqual(directives.get('object-src'), ["'none'"]);
    assert.deepEqual(directives.get('base-uri'), ["'none'"]);
    for (const [, attributes, script] of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (attributes.includes('src=') || attributes.includes('application/ld+json')) continue;
      const hash = `'sha256-${crypto.createHash('sha256').update(script).digest('base64')}'`;
      assert.ok(scriptSrc.includes(hash), `inline script is not allowed by its hash ${hash}; update the CSP`);
    }
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'inline event handlers are blocked by the CSP');
  });
}
