import { Beiruti, Vazirmatn } from 'next/font/google';

const vazirmatn = Vazirmatn({ subsets: ['arabic', 'latin'], variable: '--font-vazirmatn', display: 'swap' });
const beiruti = Beiruti({ subsets: ['arabic', 'latin'], weight: '600', variable: '--font-beiruti', display: 'swap' });

export const fonts = `${vazirmatn.variable} ${beiruti.variable}`;
