import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/ui/studio/geometry.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { cropFor, intersection, position } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

const capture = { x: -10, y: -12, width: 400, height: 2400 };
const box = { x: 50, y: 1200, width: 75, height: 20 };
const primary = { x: 32, y: 1180, width: 93, height: 40 };
const related = { x: 50, y: 1200, width: 119, height: 29 };
assert.deepEqual(intersection(primary, related), box);
const crop = cropFor({ box, overlapBoxes: { primary, related } }, capture);
assert.deepEqual(intersection(primary, crop), primary);
assert.deepEqual(intersection(related, crop), related);
assert.equal(position(box, capture).top, '50.5%');
const edge = { x: 380, y: 2370, width: 33, height: 70 };
const edgeCrop = cropFor({ box: edge }, capture);
assert.equal(edgeCrop.x + edgeCrop.width, capture.x + capture.width);
assert.equal(edgeCrop.y + edgeCrop.height, capture.y + capture.height);
assert.equal(cropFor({ box: { ...box, y: 3000 } }, capture), undefined);
console.log('Studio geometry checks passed: overlap, below-fold placement, and crop clamping.');
