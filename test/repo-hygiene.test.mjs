import assert from 'node:assert/strict';
import test from 'node:test';
import { ROOT, sh } from './helpers/run.mjs';

// The repository holds code, skills, schemas and text examples only. Demo videos live outside it
// (the README links to an upload), and the media the example specs need is drawn by
// scripts/make-fixtures.mjs. SVG diagrams are text and stay allowed.
const MEDIA = /\.(mp4|m4v|mov|webm|mkv|avi|gif|png|apng|jpe?g|webp|avif|bmp|tiff?|heic|ico|wav|mp3|m4a|aac|ogg|oga|opus|flac|onnx)$/i;

const ls = sh('git', ['ls-files', '-z'], { cwd: ROOT });

test('the repository tracks no video, audio, raster image or model file', { skip: ls.code !== 0 && 'not a git checkout' }, () => {
  const found = ls.stdout.split('\0').filter((f) => MEDIA.test(f));
  assert.deepEqual(found, [], `media files tracked by git (remove them or draw them in scripts/make-fixtures.mjs):\n${found.join('\n')}`);
});
