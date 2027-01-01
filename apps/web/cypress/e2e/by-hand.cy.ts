import { addDays } from '../../src/lib/time';

/** What staff do by hand. Uses no mock controls, so it also runs against the real API. */
const dialog = () => cy.get('dialog[open]');
const field = (label: string) =>
  dialog().contains('label', label).invoke('attr', 'for').then((id) => cy.get(`[id="${id}"]`));

/** Two days from now has free times at any hour of the day, unless it is Friday. */
function openQuietDay() {
  cy.get('button[aria-label="اليوم اللي بعده"]').click().click();
  cy.location('search').should('contain', 'date=');
  cy.get('h1').invoke('text').then((day) => {
    if (day.includes('الجمعة')) cy.get('button[aria-label="اليوم اللي بعده"]').click();
  });
  cy.get('button[aria-label^="احجز "]').should('exist');
}

/** The first day from `from` on that is, or is not, a day this doctor works. */
const dayOf = (doctorId: string, from: string, works: boolean): Cypress.Chainable<string> =>
  cy.request(`/api/v1/availability?doctorId=${doctorId}&date=${from}`).its('body').then((body) => {
    if (works ? body.slots.length > 0 : body.reason === 'doctor_off') return cy.wrap(from);
    return dayOf(doctorId, addDays(from, 1), works);
  });
const typed = (date: string) => date.split('-').reverse().join('/');
const pickDay = (date: string) => {
  field('اليوم').clear();
  field('اليوم').type(typed(date));
};

beforeEach(() => cy.openClinic());

it('changes only the day: to a free time, a taken time and a day off', () => {
  cy.request('/api/v1/session').its('body.now').then((now: string) => {
    cy.request('/api/v1/settings').its('body.doctors').then((doctors) => {
      const doctorId = doctors[0].doctor.id as string;
      const book = (startsAt: string, patientName: string) =>
        cy.request('POST', '/api/v1/appointments', { doctorId, startsAt, patientName, patientPhone: '01000000044' });
      const times = (date: string) =>
        cy.request(`/api/v1/availability?doctorId=${doctorId}&date=${date}`)
          .its('body.slots')
          .then((slots: { startsAt: string }[]) => slots.map(({ startsAt }) => startsAt));
      const clockOf = (startsAt: string) => startsAt.slice(11, 16);

      // Far enough away that the made-up appointments of a new copy are not in the way
      dayOf(doctorId, addDays(now.slice(0, 10), 5), true).then((first) => {
        dayOf(doctorId, addDays(first, 1), true).then((second) => {
          times(first).then((onFirst) => times(second).then((onSecond) => {
            const start = onFirst.find((time) => onSecond.some((other) => clockOf(other) === clockOf(time)))!;
            const same = onSecond.find((other) => clockOf(other) === clockOf(start))!;
            book(start, 'سمير فؤاد التجربة');

            // Free on the new day: the same time stays, and is saved there.
            cy.visit(`/schedule?date=${first}`);
            cy.contains('ol button', 'سمير فؤاد التجربة').click();
            pickDay(second);
            field('الساعة').find('option:selected').should('have.value', same);
            dialog().contains('button', 'احفظ التعديل').click();
            cy.get('dialog').should('not.exist');
            cy.contains('ol button', 'سمير فؤاد التجربة').should('not.exist');
            cy.visit(`/schedule?date=${second}`);
            cy.contains('ol button', 'سمير فؤاد التجربة').should('be.visible');

            // Taken on the new day: no time is chosen, the form says so and stays open.
            book(start, 'دينا وائل التجربة');
            cy.contains('ol button', 'سمير فؤاد التجربة').click();
            pickDay(first);
            dialog().contains('مش فاضية في اليوم ده').should('be.visible');
            field('الساعة').should('have.value', null);
            dialog().contains('button', 'احفظ التعديل').click();
            dialog().contains('اختار وقت من الأوقات الفاضية.').should('be.visible');
            field('الساعة').should('have.focus');
            let other = '';
            field('الساعة').find('option:not(:disabled)').last().then((last) => {
              other = last.val() as string;
              field('الساعة').select(other);
            });
            dialog().contains('button', 'احفظ التعديل').click();
            cy.get('dialog').should('not.exist');
            cy.request(`/api/v1/schedule?date=${first}`).its('body.doctors').then((columns) => {
              const all = columns.flatMap(({ appointments }: { appointments: object[] }) => appointments);
              expect(all.find((one: { patientName: string }) => one.patientName === 'سمير فؤاد التجربة').startsAt).to.equal(other);
            });
          }));

          // A day off: it says why, and saving asks for a time. Then the old day brings the old time back.
          dayOf(doctorId, addDays(first, 1), false).then((off) => {
            cy.visit(`/schedule?date=${first}`);
            cy.contains('ol button', 'سمير فؤاد التجربة').click();
            field('الساعة').find('option:selected').invoke('text').then((before) => {
              pickDay(off);
              dialog().contains('مفيش شغل للدكتور في اليوم ده.').should('be.visible');
              dialog().contains('button', 'احفظ التعديل').click();
              dialog().contains('اختار وقت من الأوقات الفاضية.').should('be.visible');
              dialog().contains('مفيش شغل للدكتور في اليوم ده.').should('be.visible');
              pickDay(first);
              field('الساعة').find('option:selected').should('have.text', before);
            });
          });
        });
      });
    });
  });
});

it('books a free time, moves it, corrects it and cancels it', () => {
  openQuietDay();
  cy.get('button[aria-label^="احجز "]').first().as('free').invoke('attr', 'aria-label').then((label) => {
    const time = /احجز (.+) مع/.exec(label!)![1]!;
    cy.get('@free').click();
    field('الساعة').find('option:selected').should('have.text', time);
  });

  dialog().contains('button', 'احجز الميعاد').click();
  field('اسم المريض').should('have.attr', 'aria-invalid', 'true').and('have.focus');
  field('اسم المريض').type('سمير فؤاد التجربة');
  field('رقم الموبايل').type('123');
  dialog().contains('button', 'احجز الميعاد').click();
  field('رقم الموبايل').should('have.focus');
  dialog().contains('الرقم لازم يكون موبايل مصري').should('be.visible');
  field('رقم الموبايل').clear();
  field('رقم الموبايل').type('٠١٠٠ ٠٠٠ ٠٠٤٤');
  dialog().contains('button', 'احجز الميعاد').click();
  cy.get('dialog').should('not.exist');
  cy.contains('ol button', 'سمير فؤاد التجربة').should('contain', '0100 000 0044').click();

  field('الساعة').find('option:not(:disabled)').last().then((last) => {
    const time = last.text();
    field('الساعة').select(time);
    dialog().contains('button', 'احفظ التعديل').click();
    cy.get('dialog').should('not.exist');
    cy.contains('ol button', 'سمير فؤاد التجربة').should('contain', `من ${time}`).click();
  });

  field('اسم المريض').clear();
  field('اسم المريض').type('سمير فؤاد');
  dialog().contains('button', 'احفظ التعديل').click();
  cy.get('dialog').should('not.exist');
  cy.contains('ol button', 'سمير فؤاد').click();
  dialog().contains('button', 'إلغاء الميعاد').click();
  dialog().contains('إلغاء ميعاد سمير فؤاد').should('be.visible');
  dialog().contains('button', 'سيبه زي ما هو').should('have.focus');
  cy.press(Cypress.Keyboard.Keys.SPACE);
  cy.focused().should('contain.text', 'إلغاء الميعاد');
  dialog().contains('button', 'إلغاء الميعاد').click();
  dialog().contains('button', 'الغي الميعاد').click();
  cy.get('dialog').should('not.exist');
  cy.contains('ol button', 'سمير فؤاد').should('not.exist');
});

it('works with the keyboard, and gives the focus back', () => {
  openQuietDay();
  cy.get('button[aria-label^="احجز "]').first().focus();
  // cy.press sends Enter without its character, and a button needs that. Space needs none.
  cy.press(Cypress.Keyboard.Keys.SPACE);
  dialog().should('be.visible');
  // cy.press(ESC) does not reach the browser's own dialog, so close it with its button.
  cy.focused().should('have.attr', 'aria-label', 'اقفل من غير حفظ');
  cy.press(Cypress.Keyboard.Keys.SPACE);
  cy.get('dialog').should('not.exist');
  cy.focused().should('have.attr', 'aria-label').and('match', /^احجز /);
});

it('saves settings as the manager, and only shows them to the receptionist', () => {
  cy.contains('nav a', 'الإعدادات').click();
  cy.contains('label', 'العنوان بالعربي').invoke('attr', 'for').then((id) => {
    cy.get(`[id="${id}"]`).clear();
    cy.get(`[id="${id}"]`).type('3 شارع التجربة');
  });
  cy.contains('button:visible', 'احفظ التعديل').click();
  cy.contains('[role=status]:visible', 'اتحفظ.');
  cy.reload();
  cy.get('input:visible').eq(2).should('have.value', '3 شارع التجربة');

  cy.contains('button', 'الإجازات').click();
  cy.contains('button:visible', 'زوّد إجازة').click();
  cy.contains('button:visible', 'احفظ التعديل').click();
  cy.get('input[aria-invalid=true]:visible').should('have.length', 3).first().should('have.focus').and('have.attr', 'id').and('match', /date$/);
  cy.contains('button:visible', 'سيب التعديل').click();

  cy.contains('button', 'الدكاترة').click();
  cy.contains('button', 'زوّد دكتور').click();
  cy.contains('label:visible', 'الاسم بالعربي').invoke('attr', 'for').then((id) => cy.get(`[id="${id}"]`).type('د. هالة فوزي'));
  cy.contains('label:visible', 'الاسم بالإنجليزي').invoke('attr', 'for').then((id) => cy.get(`[id="${id}"]`).type('Dr. Hala Fawzy'));
  cy.contains('button:visible', 'زوّد الدكتور').click();
  cy.contains('button', 'د. هالة فوزي').should('contain', 'من غير مواعيد شغل').click();
  cy.get('button[aria-label="زوّد فترة يوم السبت"]:visible').click();
  cy.get('input[aria-label="السبت، الفترة 1، من"]:visible').type('10:00');
  cy.get('input[aria-label="السبت، الفترة 1، لحد"]:visible').type('09:00');
  cy.contains('button:visible', 'احفظ التعديل').click();
  cy.contains('نهاية الفترة لازم تكون بعد بدايتها.').should('be.visible');
  cy.get('input[aria-label="السبت، الفترة 1، لحد"]:visible').clear();
  cy.get('input[aria-label="السبت، الفترة 1، لحد"]:visible').type('1 م');
  cy.contains('نهاية الفترة لازم تكون بعد بدايتها.').should('not.exist');
  cy.contains('button:visible', 'احفظ التعديل').click();
  cy.contains('button', 'د. هالة فوزي').should('not.contain', 'من غير مواعيد شغل');

  cy.get('#role').select('موظف استقبال');
  cy.contains('بيشوف الإعدادات بس').should('be.visible');
  cy.get('input:visible').should('have.length.above', 3).each((input) => cy.wrap(input).should('be.disabled'));
  cy.contains('button', 'زوّد دكتور').should('not.exist');
});

it('leads from the empty list to the page for calling, and shows zero totals', () => {
  cy.contains('nav a', 'المكالمات').click();
  cy.contains('مفيش مكالمات لسه').should('be.visible');
  cy.contains('a', 'ابدأ واحدة من صفحة «كلّم العيادة»').click();
  cy.contains('button', 'اتصل بالصوت').should('be.visible');
  cy.contains('button', 'اكتب رسالة').should('be.visible');
  cy.contains('nav a', 'الإجمالي').click();
  cy.contains('table', 'من أول ما النسخة اتفتحت').find('tbody td').each((cell) => expect(cell.text()).to.equal('0'));
  cy.visit('/calls/not-a-call');
  cy.contains('المكالمة دي مش موجودة').should('be.visible');
  cy.contains('الاتصال مقطوع').should('not.exist');
});

it('shows a settings error only where it is true', () => {
  cy.visit('/settings?part=prices');
  const prices = () => cy.get('input[inputmode=numeric]:visible');
  const wrong = () => cy.get('input[aria-invalid=true]:visible');
  const range = 'اكتب السعر رقم صحيح من 0 لحد 1000000.';
  prices().first().clear();
  prices().first().type('-5');
  cy.contains('button:visible', 'احفظ التعديل').click();
  wrong().should('have.length', 1).and('have.focus').and('have.value', '-5');
  cy.contains(range).should('be.visible');

  cy.get('button[aria-label="امسح السطر رقم 1"]:visible').click();
  wrong().should('not.exist');
  cy.contains(range).should('not.exist');

  // The wrong row stays wrong when a row above it goes.
  prices().eq(1).clear();
  prices().eq(1).type('1000001');
  cy.contains('button:visible', 'احفظ التعديل').click();
  wrong().should('have.value', '1000001');
  cy.get('button[aria-label="امسح السطر رقم 1"]:visible').click();
  wrong().should('have.length', 1).and('have.value', '1000001');

  cy.contains('button:visible', 'سيب التعديل').click();
  wrong().should('not.exist');
  cy.contains(range).should('not.exist');
  prices().first().should('have.value', '300');
});

it('shows and saves digits as 0 to 9, whatever digits are typed', () => {
  const plain = (input: JQuery<HTMLElement>) => expect(input.val()).to.match(/^[0-9][0-9:/ صم]*$/);
  cy.visit('/settings?part=prices');
  cy.get('input[inputmode=numeric]:visible').should('have.length.above', 3).each(plain);
  cy.get('input[inputmode=numeric]:visible').first().clear();
  cy.get('input[inputmode=numeric]:visible').first().type('٣٥٠').should('have.value', '350');
  cy.contains('button:visible', 'احفظ التعديل').click();
  cy.contains('[role=status]:visible', 'اتحفظ.');
  cy.request('/api/v1/settings').its('body.prices.0.priceEgp').should('equal', 350);
  cy.screenshot('digits-prices', { capture: 'viewport', overwrite: true });

  cy.contains('nav button', 'الدكاترة').click();
  cy.contains('button', 'د. منى السيد').click();
  cy.get('input[aria-label*="الفترة"]:visible').should('have.length.above', 3).each(plain);
  cy.get('input[aria-label="السبت، الفترة 1، من"]:visible').clear();
  cy.get('input[aria-label="السبت، الفترة 1، من"]:visible').type('١٠:٣٠ ص').blur();
  cy.get('input[aria-label="السبت، الفترة 1، من"]:visible').should('have.value', '10:30 ص');
  cy.contains('button:visible', 'احفظ التعديل').click();
  cy.contains('[role=status]:visible', 'اتحفظ.');
  cy.screenshot('digits-hours', { capture: 'viewport', overwrite: true });

  cy.contains('nav a', 'المواعيد').click();
  cy.contains('button', 'ميعاد جديد').click();
  field('اليوم').should(plain);
  field('اليوم').invoke('val').then((value) => {
    field('اليوم').clear();
    field('اليوم').type(String(value).replace(/[0-9]/g, (digit) => '٠١٢٣٤٥٦٧٨٩'[Number(digit)]!)).should('have.value', value);
  });
  cy.screenshot('digits-form', { capture: 'viewport', overwrite: true });
  // Nothing on the screen is left to the browser's own digits.
  cy.get('input[type=number], input[type=time], input[type=date]:not([aria-hidden])').should('not.exist');
});

it('adds a patient, books without typing the name again, and corrects the name', () => {
  cy.contains('nav a', 'المرضى').click();
  cy.contains('button', 'مريض جديد').click();
  // Ready for typing.
  field('اسم المريض').should('have.focus');
  cy.contains('dialog button', 'ضيف المريض').click();
  field('اسم المريض').should('have.attr', 'aria-invalid', 'true').and('have.focus').type('مني عبد السلام');
  field('رقم الموبايل').type('٠١٠٠ ٠٠٠ ٠٠٧٧');
  cy.contains('dialog button', 'ضيف المريض').click();
  cy.contains('h1', 'مني عبد السلام').should('be.visible');
  cy.location('href').should('match', /\/patients\/[0-9a-f-]{36}$/);

  cy.contains('button', 'احجز ميعاد').click();
  cy.contains('dialog', 'المريض: مني عبد السلام').should('be.visible').find('input[type=tel]').should('not.exist');
  // Today can be full or over.
  cy.request('/api/v1/session').its('body.now').then((now: string) => {
    const day = new Date(`${now.slice(0, 10)}T00:00:00Z`);
    do day.setUTCDate(day.getUTCDate() + 1);
    while (day.getUTCDay() === 5);
    const [year, month, date] = day.toISOString().slice(0, 10).split('-');
    field('اليوم').clear();
    field('اليوم').type(`${date}/${month}/${year}`);
  });
  cy.contains('dialog label', 'الساعة').next('select').find('option:not([disabled])').first().then((option) => {
    cy.contains('dialog label', 'الساعة').next('select').select(option.val() as string);
  });
  cy.contains('dialog button', 'احجز الميعاد').click();
  cy.contains('section', 'المواعيد الجاية').contains('button', 'د. منى السيد').should('be.visible');
  cy.contains('عنده ميعاد').should('be.visible');

  cy.contains('button', 'عدّل الاسم أو الرقم').click();
  field('اسم المريض').clear();
  field('اسم المريض').type('منى عبد السلام فؤاد');
  cy.contains('dialog button', 'احفظ التعديل').click();
  cy.contains('h1', 'منى عبد السلام فؤاد').should('be.visible');
  cy.contains('section', 'المواعيد الجاية').contains('button', 'د. منى السيد').click();
  field('اسم المريض').should('have.value', 'منى عبد السلام فؤاد');
  cy.get('dialog button[aria-label="اقفل من غير حفظ"]').click();

  cy.contains('label', 'ملاحظة جديدة').next('textarea').type('تتكلم بعد المغرب');
  cy.contains('button', 'احفظ الملاحظة').click();
  cy.contains('section', 'ملاحظات المكتب').contains('li', 'تتكلم بعد المغرب').should('contain', 'مدير');

  // The search is still there after coming back, and is not in the address.
  cy.contains('a', 'كل المرضى').click();
  cy.get('#patient-search').type('0077');
  cy.contains('ul a', 'منى عبد السلام فؤاد').click();
  cy.contains('a', 'كل المرضى').click();
  cy.get('#patient-search').should('have.value', '0077');
  cy.location('href').should('not.contain', '0077');

  cy.contains('button', 'مريض جديد').click();
  field('اسم المريض').type('منى عبد السلام فؤاد');
  field('رقم الموبايل').type('01000000077');
  cy.contains('dialog button', 'ضيف المريض').click();
  cy.contains('dialog', 'في مريض متسجل بنفس الاسم والرقم').contains('a', 'افتح صفحته').click();
  cy.contains('h1', 'منى عبد السلام فؤاد').should('be.visible');
  cy.checkPage();
});

it('marks who came, and follows up on who did not', () => {
  const followUp = () => cy.contains('section', 'المتابعة');
  const visits = () => cy.contains('section', 'المواعيد السابقة');
  cy.visit('/patients');
  cy.get('#patient-search').type('كمال فتحي');
  cy.contains('ul a', 'كمال فتحي').should('contain', 'محتاج متابعة').click();
  // The sample data has one appointment that was missed on an earlier day.
  followUp().should('contain', 'ماجاش ميعاد').and('contain', 'متأخرة من');
  visits().contains('button', 'ماجاش').click();
  dialog().contains('button', 'ماجاش').should('have.attr', 'aria-pressed', 'true');
  dialog().contains('button', 'حضر').click();
  dialog().contains('button', 'حضر').should('have.attr', 'aria-pressed', 'true').and('have.focus');
  cy.get('dialog button[aria-label="اقفل من غير حفظ"]').click();
  followUp().should('contain', 'مفيش متابعة مطلوبة');

  visits().contains('button', 'حضر').click();
  dialog().contains('button', 'ماجاش').click();
  dialog().contains('button', 'ماجاش').should('have.attr', 'aria-pressed', 'true');
  cy.get('dialog button[aria-label="اقفل من غير حفظ"]').click();
  followUp().contains('li', 'ماجاش ميعاد').should('contain', 'النهارده').contains('button', 'اقفل المهمة').click();

  // Closing needs an answer. No answer on the phone can also wait for tomorrow.
  dialog().contains('button', 'اقفل المهمة').click();
  dialog().contains('اختار حصل إيه.').should('be.visible');
  cy.focused().should('have.attr', 'type', 'radio');
  dialog().contains('label', 'مردش').click();
  dialog().contains('button', 'انقلها لبكرة').click();
  cy.get('dialog').should('not.exist');
  followUp().contains('li', 'ماجاش ميعاد').should('contain', 'بكرة').contains('button', 'اقفل المهمة').click();
  dialog().contains('label', 'كلمناه').click();
  dialog().contains('label', 'ملاحظة').next('textarea').type('هييجي الأسبوع الجاي');
  dialog().contains('button', 'اقفل المهمة').click();
  cy.get('dialog').should('not.exist');
  followUp().should('contain', 'مفيش متابعة مطلوبة').contains('summary', 'اتقفلت').click();
  followUp().contains('li', 'كلمناه').should('contain', 'هييجي الأسبوع الجاي');

  followUp().contains('button', 'مهمة جديدة').click();
  field('المهمة').should('have.focus');
  dialog().contains('button', 'ضيف المهمة').click();
  field('المهمة').should('have.attr', 'aria-invalid', 'true').and('have.focus').type('نبعتله عنوان الفرع');
  dialog().contains('button', 'ضيف المهمة').click();
  cy.get('dialog').should('not.exist');
  followUp().contains('li', 'نبعتله عنوان الفرع').should('contain', 'النهارده');

  cy.contains('nav a', 'الإجمالي').click();
  cy.contains('table', 'الحضور').contains('tr', 'ماجاش').should('contain', '1');
});

it('shows overdue tasks, callbacks and closed items on the unified follow-up page', () => {
  cy.contains('nav a', 'المتابعة').click();
  cy.contains('h1', 'المتابعة').should('be.visible');
  cy.contains('section', 'متأخرة').contains('li', 'كمال فتحي').should('contain', 'ماجاش ميعاد');
  cy.checkPage();

  cy.contains('section', 'متأخرة').contains('button', 'اقفل المهمة').click();
  dialog().contains('label', 'مردش').click();
  dialog().contains('button', 'انقلها لبكرة').click();
  cy.get('dialog').should('not.exist');
  cy.contains('section', 'متأخرة').should('not.exist');
  cy.contains('section', 'بعدين').contains('li', 'كمال فتحي').should('contain', 'بكرة').contains('button', 'اقفل المهمة').click();
  dialog().contains('label', 'كلمناه').click();
  dialog().contains('button', 'اقفل المهمة').click();
  cy.get('dialog').should('not.exist');
  cy.contains('summary', 'خلصوا (1)').click();
  cy.contains('details li', 'كلمناه').should('be.visible');
});

it('merges duplicate patients after reviewing both, and lets only managers merge or delete', () => {
  cy.visit('/patients');
  cy.get('#patient-search').type('نهى رمزي');
  cy.contains('ul a', 'نهى رمزي السيد').click();
  cy.contains('button', 'راجع وادمج').should('be.visible');
  cy.contains('button', 'امسح المريض').should('be.visible');

  // Receptionist cannot merge or delete.
  cy.get('#role').select('موظف استقبال');
  cy.contains('الدمج للمدير بس.').should('be.visible');
  cy.contains('button', 'راجع وادمج').should('not.exist');
  cy.contains('button', 'امسح المريض').should('not.exist');

  cy.get('#role').select('مدير');
  cy.contains('button', 'راجع وادمج').click();
  dialog().contains('نهى رمزي السيد').should('be.visible');
  dialog().contains('label', /^نهى رمزي(?!\s+السيد)/).click();
  dialog().contains('button', 'ادمج الملفين').click();
  cy.get('dialog').should('not.exist');
  cy.contains('h1', 'نهى رمزي').should('be.visible');
  cy.contains('في ملف تاني على نفس الرقم').should('not.exist');
  cy.checkPage();
});

it('blocks deleting a patient with upcoming appointments, and deletes one without', () => {
  // Patient with upcoming appointment cannot be deleted.
  cy.visit('/patients');
  cy.get('#patient-search').type('أحمد سمير');
  cy.contains('ul a', 'أحمد سمير').click();
  cy.contains('button', 'امسح المريض').click();
  dialog().contains('مينفعش تمسح المريض ده عشان عنده مواعيد جاية').should('be.visible');
  dialog().contains('button', 'ارجع لصفحة المريض').click();
  cy.get('dialog').should('not.exist');

  // Patient without upcoming appointments can be deleted.
  cy.visit('/patients');
  cy.get('#patient-search').type('كمال فتحي');
  cy.contains('ul a', 'كمال فتحي').click();
  cy.contains('button', 'امسح المريض').click();
  dialog().contains('المسح نهائي ومش هيرجع').should('be.visible');
  dialog().contains('button', 'امسح المريض نهائي').click();
  cy.location('pathname').should('eq', '/patients');
  cy.get('#patient-search').type('كمال فتحي');
  cy.contains('مفيش مريض بالبحث ده').should('be.visible');
});
