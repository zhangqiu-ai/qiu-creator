import { digest } from './corpus.ts';
export const sealed = '1c28a64e62f25593407fd5a6bcfb043db8c2c40f0802c4bb1d866b6429354ddc';
if (digest !== sealed) throw new Error('評測語料與封存版本不一致');
