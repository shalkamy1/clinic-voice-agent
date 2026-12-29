/** A plain report. No number goes here before it is measured (R-9). */
interface Report {
  title: string;
  about: string[];
  status: string;
  measuresTitle: string;
  head: [string, string, string];
  notMeasured: string;
  measures: [name: string, meaning: string][];
  planTitle: string;
  plan: string[];
  mistakesTitle: string;
  mistakes: string;
}

export const arabic: Report = {
  title: 'نتايج الاختبار',
  about: [],
  status: 'لسه مفيش حاجة اتقاست، فمفيش أرقام في الصفحة دي. أول ما المكالمات التجريبية تتعمل، كل نتيجة هتتكتب هنا زي ما طلعت.',
  measuresTitle: 'هنقيس إيه',
  head: ['المقياس', 'معناه', 'النتيجة'],
  notMeasured: 'لسه متقاسش',
  measures: [
    ['النهاية الصح', 'المكالمة خلصت زي ما المفروض، من غير ما حد يساعد'],
    ['الميعاد الصح', 'الدكتور واليوم والساعة والاسم والرقم كلهم محفوظين صح'],
    ['حجز غلط', 'اتحفظت حاجة المتصل ما وافقش عليها'],
    ['الطوارئ اللي اتلقطت', 'كام مكالمة طوارئ المتصل سمع فيها رسالة الإسعاف'],
    ['التحويل الصح', 'حوّل لحد من العيادة لما كان لازم، ومحوّلش لما كان يقدر يخلص لوحده'],
    ['سرعة الرد', 'الوقت من آخر كلمة للمتصل لأول كلمة في الرد'],
    ['التكلفة', 'النسخة دي على خطط مجانية. هنحسب الدقيقة تتكلف كام على الخطة المدفوعة'],
  ],
  planTitle: 'هنختبر إزاي',
  plan: [
    'الأول، 20 جملة حجز بصوت 5 أشخاص على الأقل، عشان نعرف الخدمات المجانية بتفهم المصري ولا لأ.',
    'بعدها، 50 مكالمة كاملة من 10 أشخاص على الأقل. نهاية كل مكالمة الصح بتتكتب قبل ما تبدأ.',
    'الإطلاق مشروط بشرطين: ولا حجز غلط، ولا مكالمة طوارئ فاتت.',
    '50 مكالمة بتدي فكرة أولية، ومش دليل كافي على إنه ينفع لعيادة حقيقية.',
  ],
  mistakesTitle: 'الأخطاء',
  mistakes: 'لسه مفيش أخطاء مسجلة، لأن مفيش مكالمات اتعملت. هنكتب هنا 5 أخطاء حقيقية على الأقل وإيه اللي حصل في كل واحد.',
};

export const english: Report = {
  title: 'Test results',
  about: [
    'This is a demo of an automated receptionist for a dental clinic. It is being built to answer patients in Egyptian Arabic, check the real schedule, and book, move or cancel an appointment. When a caller asks for a person, or something sounds like an emergency, it leaves a callback request for the staff.',
    'Voice calls are not built yet. What works now is the clinic dashboard, in Arabic, and a typed chat that runs in a terminal. The clinic, the doctors and the patients are made up.',
  ],
  status: 'Nothing has been measured yet, so this page has no numbers. Once the test calls are done, every result will be written here as it came out.',
  measuresTitle: 'What will be measured',
  head: ['Measure', 'Meaning', 'Result'],
  notMeasured: 'Not measured yet',
  measures: [
    ['Correct ending', 'The call ended as it should, without a person helping'],
    ['Correct appointment', 'Doctor, day, time, name and number were all saved correctly'],
    ['Wrong booking', 'Something was saved that the caller did not agree to'],
    ['Emergencies caught', 'How many emergency calls got the ambulance message'],
    ['Right handover', 'It handed over when it should, and not when it could finish by itself'],
    ['Reply delay', "From the end of the caller's speech to the start of the reply"],
    ['Cost', 'This version runs on free plans. We will work out what a minute would cost on a paid plan'],
  ],
  planTitle: 'How it will be tested',
  plan: [
    'First, 20 booking sentences recorded by at least 5 people, to learn whether the free speech services understand Egyptian Arabic.',
    'Then 50 full calls by at least 10 people. The correct ending of each call is written down before it starts.',
    'It launches only with no wrong bookings and no missed emergencies.',
    'Fifty calls give an early sign. They do not prove that it is ready for a real clinic.',
  ],
  mistakesTitle: 'Mistakes',
  mistakes: 'None are recorded, because no test calls have been made. At least 5 real mistakes will be listed here, with what happened in each one.',
};

export function ResultsReport({ report, links }: { report: Report; links: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-wide px-16 py-32 tablet:px-24 tablet:py-48">
      <p className="mb-12 flex flex-wrap gap-x-24">{links}</p>
      <h1 className="mb-12 text-30">{report.title}</h1>
      <div className="flex max-w-text flex-col gap-12">
        <p className="font-medium">{report.status}</p>
        {report.about.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </div>

      <h2 className="mt-32 mb-12 text-21">{report.measuresTitle}</h2>
      <table className="box w-full border-separate border-spacing-0 max-tablet:block">
        <thead className="text-13 text-ink-3 max-tablet:sr-only">
          <tr>
            {report.head.map((name) => (
              <th key={name} scope="col" className="px-16 py-8 text-start font-normal">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="max-tablet:block">
          {report.measures.map(([name, meaning]) => (
            <tr
              key={name}
              className="max-tablet:block max-tablet:border-line-soft max-tablet:p-16 max-tablet:not-first:border-t tablet:*:border-t tablet:*:border-line-soft tablet:*:px-16 tablet:*:py-12"
            >
              <th scope="row" className="text-start align-top font-medium max-tablet:block">
                {name}
              </th>
              <td className="align-top text-ink-2 max-tablet:block">{meaning}</td>
              <td className="align-top text-ink-3 max-tablet:block tablet:whitespace-nowrap">{report.notMeasured}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className="mt-32 mb-12 text-21">{report.planTitle}</h2>
      <ol className="flex max-w-text list-decimal flex-col gap-8 ps-20">
        {report.plan.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>

      <h2 className="mt-32 mb-12 text-21">{report.mistakesTitle}</h2>
      <p className="max-w-text">{report.mistakes}</p>
    </main>
  );
}
