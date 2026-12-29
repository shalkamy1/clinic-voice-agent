import Link from 'next/link';
import { BookView } from '@/components/book-view';
import { StartButton } from '@/components/start-button';
import { buildBook } from '@/lib/book';
import { exampleDay, exampleSpecialties } from './example-day';

export default function StartPage() {
  const noon = { date: exampleDay.date, time: '12:00' };
  // Three doctors do not fit on a phone, so it shows one, as the dashboard does.
  const books = [
    { book: buildBook(exampleDay, noon), where: 'max-tablet:hidden' },
    { book: buildBook(exampleDay, noon, 'karim'), where: 'tablet:hidden' },
  ];
  return (
    <main className="mx-auto max-w-wide px-16 py-32 tablet:px-24 tablet:py-48">
      <div className="max-w-text">
        <h1 className="mb-12 text-30">موظف استقبال آلي لعيادة أسنان</h1>
        <p className="mb-12">
          بيرد على المرضى بالعربي المصري، وبيحجز الميعاد أو ينقله أو يلغيه من جدول العيادة نفسه. ولو المتصل عايز يكلم
          حد، أو الكلام فيه احتمال طوارئ، بيسيب طلب مكالمة لموظفين الاستقبال.
        </p>
        <p className="mb-12">
          هتفتح نسخة من العيادة ليك لوحدك، تعدّل فيها براحتك. الدكاترة والمرضى من تأليفنا، والنسخة بتتقفل وتتمسح بعد
          24 ساعة. اكتب فيها أسماء وأرقام من خيالك بس.
        </p>
        <p className="mb-24">
          المكالمة بالصوت لسه ما اتعملتش. اللي شغال دلوقتي جدول المواعيد والإعدادات، والكلام مع الموظف الآلي بالكتابة
          من الترمنال.
        </p>
        <StartButton />
        <p className="mt-12 flex flex-wrap gap-x-24">
          <Link className="link" href="/results">
            نتايج الاختبار
          </Link>
          <Link className="link" href="/en/results" lang="en" dir="ltr" hrefLang="en">
            About this demo, in English
          </Link>
        </p>
      </div>
      <section aria-labelledby="example" className="mt-32">
        <p id="example" className="mb-12 text-14 text-ink-2">
          عيادة سنان التجريبية بعد الضهر، يوم اتنين
        </p>
        {books.map(
          ({ book, where }) =>
            book && (
              <div key={where} className={where}>
                <BookView book={book} specialtyOf={(doctor) => exampleSpecialties[doctor.specialty] ?? ''} />
              </div>
            ),
        )}
      </section>
    </main>
  );
}
