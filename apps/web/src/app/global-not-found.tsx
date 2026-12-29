import type { Metadata } from 'next';
import './globals.css';
import { fonts } from './fonts';

export const metadata: Metadata = { title: 'الصفحة مش موجودة' };

export default function NotFound() {
  return (
    <html lang="ar" dir="rtl" className={fonts}>
      <body>
        <main className="mx-auto max-w-text px-16 py-48">
          <h1 className="text-30">الصفحة دي مش موجودة</h1>
          <p className="mt-8">راجع العنوان، أو ابدأ من الأول.</p>
          {/* A plain link: this page is outside both layouts. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a className="link" href="/">
            صفحة البداية
          </a>
        </main>
      </body>
    </html>
  );
}
