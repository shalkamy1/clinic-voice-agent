import '../globals.css';
import { fonts } from '../fonts';

export default function EnglishLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" dir="ltr" className={fonts}>
      <body>{children}</body>
    </html>
  );
}
