import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const source = new URL('../src/site/', import.meta.url);
const defaultOutput = new URL('../public/', import.meta.url);
const versioned = ['index.css', 'index.js', 'client.js', 'router.js', 'catalog.js', 'theme.js', 'vod.json'];

export async function buildSite(output = defaultOutput) {
  const names = ['index.html', 'manifest.json', ...versioned];
  const contents = new Map(await Promise.all(names.map(async name => [name, await readFile(new URL(name, source))])));
  const hash = createHash('sha256');
  for (const [name, content] of contents) hash.update(name).update('\0').update(content).update('\0');
  const release = hash.digest('hex').slice(0, 16);
  const directory = new URL(`./releases/${release}/`, output);

  await rm(output, { recursive: true, force: true });
  await mkdir(directory, { recursive: true });
  await Promise.all(versioned.map(async name => {
    await writeFile(new URL(name, directory), contents.get(name));
    // Preserve existing unversioned URLs (in particular the Worker's /vod.json).
    await writeFile(new URL(name, output), contents.get(name));
  }));
  await cp(new URL('_headers', source), new URL('_headers', output));
  await writeFile(new URL('manifest.json', output), contents.get('manifest.json'));

  // Keep the PWA manifest at the site root: its relative start_url and scope refer to that root.
  const html = contents.get('index.html').toString()
    .replace(/(href|src)="\.\/(index\.css|index\.js|theme\.js)"/g, (_, attribute, name) => `${attribute}="./releases/${release}/${name}"`)
    .replace('</head>', `  <meta name="tv-release" content="${release}">\n</head>`);
  await writeFile(new URL('index.html', output), html);
  console.log(`TV release: ${release}`);
  return release;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await buildSite();
