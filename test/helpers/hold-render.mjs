/**
 * A preview in another process that stops between making its segment and joining it: sends "built",
 * waits for any message, then joins. argv: a JSON file with { build, join } arguments.
 */
import fs from 'node:fs';
import { buildSegments, joinSegments } from '../../cli/src/lib/segments.mjs';

const { build, join } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const segments = await buildSegments({ ...build, renderScene: async () => { throw new Error('the segment should be cached'); } });
process.send({ built: segments[0].file });
await new Promise((resolve) => process.once('message', resolve));
await joinSegments({ ...join, segments });
process.disconnect();
