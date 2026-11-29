import fs from 'node:fs';
import { generate, GENERATED_FILE } from './bundle-lib.js';

fs.writeFileSync(GENERATED_FILE, await generate());
console.log(`wrote ${GENERATED_FILE}`);
