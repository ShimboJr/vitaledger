#!/usr/bin/env node
/**
 * Renders every .mmd file in docs/report-assets/diagrams/ into a vector .svg file
 * using Kroki's standard Mermaid rendering endpoint (https://kroki.io/mermaid/svg).
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.resolve(process.cwd(), 'docs/report-assets/diagrams');

async function renderOne(file) {
  const mmdPath = path.join(DIR, file);
  const svgPath = path.join(DIR, file.replace(/\.mmd$/, '.svg'));
  const source = fs.readFileSync(mmdPath, 'utf8');

  const res = await fetch('https://kroki.io/mermaid/svg', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    body: source,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed rendering ${file} (HTTP ${res.status}): ${errText.slice(0, 200)}`);
  }

  const svg = await res.text();
  if (!svg.includes('<svg')) {
    throw new Error(`Unexpected response for ${file}: missing <svg>`);
  }
  fs.writeFileSync(svgPath, svg, 'utf8');
  return { file, bytes: Buffer.byteLength(svg, 'utf8') };
}

async function main() {
  const files = fs
    .readdirSync(DIR)
    .filter((f) => f.endsWith('.mmd'))
    .sort();

  console.log(`Exporting ${files.length} Mermaid diagrams to SVG...`);
  let okCount = 0;
  for (const file of files) {
    const result = await renderOne(file);
    okCount += 1;
    console.log(`  [${String(okCount).padStart(2, '0')}/${files.length}] ${result.file} -> .svg (${result.bytes} bytes)`);
  }
  console.log(`Successfully exported ${okCount}/${files.length} SVGs.`);
}

main().catch((err) => {
  console.error('SVG export failed:', err);
  process.exit(1);
});

