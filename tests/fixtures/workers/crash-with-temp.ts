// A worker that starts writing a temp folder (WT_TEMP_NAME, inside tiles/ unless it says
// otherwise), reports it, then dies without a result.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const dir = resolve(process.env.WORKSPACE!, 'tiles', process.env.WT_TEMP_NAME ?? '.tmp-crash');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'half.jpeg'), 'x');
process.send?.({ type: 'temp', dir }, undefined, {}, () => process.exit(3));
