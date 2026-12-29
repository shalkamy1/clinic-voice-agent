import type { Metadata } from 'next';
import '../globals.css';
import { fonts } from '../fonts';

export const metadata: Metadata = {
  title: { default: 'موظف استقبال آلي لعيادة أسنان', template: '%s | عيادة سنان التجريبية' },
  description: 'تجربة لموظف استقبال آلي بيحجز مواعيد عيادة أسنان بالعربي المصري. كل البيانات من تأليفنا.',
};

export default function ArabicLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className={fonts}>
      <body>{children}</body>
    </html>
  );
}
