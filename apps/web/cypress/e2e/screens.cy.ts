/** Every page at three widths: no sideways scrolling, no accessibility problem, and a picture to look at. */
const SIZES = [390, 768, 1440];
const shot = (name: string, width: number) => {
  cy.checkPage();
  cy.screenshot(`${name}-${width}`, {
    capture: 'fullPage',
    overwrite: true,
    // A tall page is put together from several pictures, and the row of names would be in each one.
    onBeforeScreenshot: ($page) => {
      $page.find('*').each((_, element) => {
        if (getComputedStyle(element).position === 'sticky') element.style.position = 'static';
      });
    },
  });
};

for (const width of SIZES) {
  describe(`${width} wide`, { viewportWidth: width, viewportHeight: width === 390 ? 844 : 1000 }, () => {
    beforeEach(() => cy.mock('reset'));

    it('pages without a clinic copy', () => {
      cy.visit('/');
      shot('start', width);
      cy.visit('/results');
      cy.contains('لسه مفيش حاجة اتقاست');
      shot('results-ar', width);
      cy.visit('/en/results');
      cy.contains('Nothing has been measured yet');
      cy.get('html').should('have.attr', 'dir', 'ltr');
      shot('results-en', width);
      cy.visit('/schedule');
      cy.contains('مفيش نسخة مفتوحة');
      shot('no-copy', width);
      cy.visit('/nothing-here', { failOnStatusCode: false });
      cy.contains('الصفحة دي مش موجودة');
      shot('not-found', width);
    });

    it('the schedule', () => {
      cy.openClinic();
      cy.contains('مفيش حد مستني');
      shot('schedule-new', width);
      cy.mock('callback');
      cy.mock('emergency');
      cy.contains('كلمه دلوقتي', { timeout: 8000 });
      // Three days on, so that the day is full and never today
      cy.request('/api/v1/session').its('body.now').then((now: string) => {
        const day = new Date(`${now.slice(0, 10)}T00:00:00Z`);
        day.setUTCDate(day.getUTCDate() + (new Date(day.getTime() + 3 * 86_400_000).getUTCDay() === 5 ? 4 : 3));
        const date = day.toISOString().slice(0, 10);
        cy.mock('fill', { date });
        cy.visit(`/schedule?date=${date}`);
      });
      cy.contains('عبد الرحمن محمد');
      cy.contains('كلمه دلوقتي');
      shot('schedule-full', width);
      cy.contains('ol button', 'عبد الرحمن محمد').click();
      cy.get('dialog[open]').should('be.visible');
      cy.checkPage();
      cy.screenshot(`form-${width}`, { capture: 'viewport', overwrite: true });
    });

    it('a day off', () => {
      cy.openClinic();
      cy.request('/api/v1/settings').its('body.holidays.0.date').then((date: string) => cy.visit(`/schedule?date=${date}`));
      cy.contains('العيادة إجازة في اليوم ده');
      shot('schedule-holiday', width);
    });

    it('patients', () => {
      cy.openClinic();
      cy.visit('/patients');
      cy.contains('ul a', 'أحمد سمير');
      shot('patients', width);
      cy.get('#patient-search').type('مش موجود');
      cy.contains('مفيش مريض بالبحث ده');
      shot('patients-none', width);
      cy.contains('button', 'مريض جديد').click();
      cy.checkPage();
      cy.screenshot(`patient-form-${width}`, { capture: 'viewport', overwrite: true });
      cy.contains('dialog label', 'اسم المريض').next('input').type('عبد الرحمن محمد عبد العزيز السيد الشرقاوي');
      cy.contains('dialog label', 'رقم الموبايل').next('input').type('01000000044');
      cy.contains('dialog button', 'ضيف المريض').click();
      cy.contains('h1', 'عبد الرحمن محمد');
      cy.contains('مفيش ملاحظات لسه');
      shot('patient-empty', width);

      cy.request('/api/v1/session').its('body.now').then((now: string) => {
        const day = new Date(`${now.slice(0, 10)}T00:00:00Z`);
        day.setUTCDate(day.getUTCDate() + (new Date(day.getTime() + 86_400_000).getUTCDay() === 5 ? 2 : 1));
        cy.mock('booking', { date: day.toISOString().slice(0, 10) });
      });
      cy.mock('callback');
      cy.request('POST', '/api/v1/patients', { name: 'نادية علي', phone: '01000000014' });
      cy.request('POST', '/api/v1/patients', { name: 'نادية حسن', phone: '01000000014' }).its('body.id').then((id: string) => {
        cy.request('POST', `/api/v1/patients/${id}/notes`, { text: 'بتفضل مواعيد بعد المغرب، وكلموها على الواتساب قبل الميعاد بيوم.' });
        cy.visit(`/patients/${id}`);
      });
      cy.contains('ممكن يكون نفس الشخص');
      cy.contains('section', 'المتابعة').contains('بتسأل عن تقسيط التقويم');
      shot('patient-request', width);
      cy.visit('/patients');
      cy.get('#patient-search').type('رانيا');
      cy.contains('ul a', 'رانيا عادل').click();
      cy.contains('section', 'المكالمات').contains('a', 'اتحجز ميعاد');
      shot('patient', width);
    });

    it('who came, and the follow-up of a patient', () => {
      cy.openClinic();
      cy.request('POST', '/api/v1/patients/search', { query: 'كمال فتحي', status: null, page: 1 }).its('body.patients.0.id').then((id: string) => {
        cy.request('/api/v1/session').its('body.now').then((now: string) => {
          const add = (text: string) => cy.request('POST', `/api/v1/patients/${id}/tasks`, { text, dueOn: now.slice(0, 10) });
          add('نكلم التأمين ونسأل عن الموافقة على ميعاد التركيب، ونرجع للمريض قبل ما ييجي عشان ميستناش في العيادة من غير لازمة.');
          add('ابعتله عنوان الفرع').its('body.id').then((task: string) =>
            cy.request('POST', `/api/v1/tasks/${task}/close`, { outcome: 'reached', note: 'وصله، وهييجي في ميعاده.' }));
          cy.visit(`/patients/${id}`);
        });
      });
      cy.contains('summary', 'مهام اتقفلت').click();
      shot('patient-tasks', width);
      cy.contains('button', 'اقفل المهمة').click();
      cy.contains('dialog button', 'اقفل المهمة').click();
      cy.contains('dialog label', 'مردش').click();
      cy.checkPage();
      cy.screenshot(`task-close-${width}`, { capture: 'viewport', overwrite: true });
      cy.get('dialog button[aria-label="اقفل من غير حفظ"]').click();
      cy.contains('button', 'مهمة جديدة').click();
      cy.contains('dialog button', 'ضيف المهمة').click();
      cy.contains('اكتب المطلوب يتعمل');
      cy.checkPage();
      cy.screenshot(`task-new-${width}`, { capture: 'viewport', overwrite: true });
      cy.get('dialog button[aria-label="اقفل من غير حفظ"]').click();
      cy.contains('section', 'المواعيد السابقة').contains('button', 'ماجاش').click();
      cy.contains('dialog', 'المتابعة بتاعته في صفحة المريض').should('be.visible');
      cy.checkPage();
      cy.screenshot(`attendance-${width}`, { capture: 'viewport', overwrite: true });
      cy.request('/api/v1/session').its('body.now').then((now: string) => {
        const day = new Date(`${now.slice(0, 10)}T00:00:00Z`);
        do day.setUTCDate(day.getUTCDate() - 1);
        while (day.getUTCDay() === 5);
        cy.visit(`/schedule?date=${day.toISOString().slice(0, 10)}`);
      });
      cy.contains('ol button', 'حضر');
      shot('schedule-past', width);
      cy.visit('/follow-up');
      cy.contains('h1', 'المتابعة');
      cy.contains('section', 'متأخرة').contains('كمال فتحي');
      shot('follow-up', width);
    });

    it('the account of a patient', () => {
      cy.openClinic();
      cy.visit('/patient');
      cy.contains('داخل كضيف');
      shot('call-guest', width);
      cy.contains('button', 'اعمل حساب').click();
      cy.contains('dialog label', 'اسمك').next('input').type('منى أحمد');
      cy.contains('dialog label', 'رقم الموبايل').next('input').type('01000000044');
      cy.contains('dialog label', 'الباسورد').next('input').type('made-up-password');
      cy.checkPage();
      cy.screenshot(`account-form-${width}`, { capture: 'viewport', overwrite: true });
      cy.contains('dialog button', 'اعمل الحساب').click();
      cy.contains('لسه مفيش محادثات محفوظة');
      cy.mock('chat');
      cy.contains('ul a', 'سأل واترد عليه', { timeout: 8000 });
      shot('call-account', width);
      cy.contains('ul a', 'سأل واترد عليه').click();
      cy.contains('li', 'إنت').should('contain', 'سألت عن سعر الكشف');
      shot('history', width);
    });

    it('calls, totals and settings', () => {
      cy.openClinic();
      cy.visit('/calls');
      cy.contains('مفيش مكالمات لسه');
      shot('calls-empty', width);
      cy.mock('booking', { date: '2000-01-01' });
      cy.mock('callback');
      cy.mock('emergency');
      cy.contains('ul a', 'احتمال طوارئ', { timeout: 8000 });
      shot('calls', width);
      cy.contains('ul a', 'احتمال طوارئ').click();
      cy.contains('h2', 'الكلام المكتوب');
      shot('call', width);
      cy.visit('/totals');
      cy.contains('ليه المكالمة راحت');
      shot('totals', width);
      cy.visit('/settings');
      cy.contains('label', 'اسم العيادة بالعربي');
      shot('settings-clinic', width);
      for (const [part, name] of [['doctors', 'الدكاترة'], ['holidays', 'الإجازات'], ['prices', 'الأسعار'], ['insurers', 'التأمين']]) {
        cy.contains('nav button', name!).click();
        if (part === 'doctors') cy.contains('button', 'د. منى السيد').click();
        shot(`settings-${part}`, width);
      }
    });
  });
}

/** Three more doctors, one with a long name, who work every day but Friday. */
function hireThree() {
  const hired = [['د. عبد الرحمن محمد عبد العزيز السيد الشرقاوي', 'general'], ['د. هالة فوزي', 'surgery'], ['د. ماجد رمزي', 'endodontics']];
  for (const [nameAr, specialty] of hired) {
    cy.request('POST', '/api/v1/settings/doctors', { nameAr, nameEn: 'Dr. Example', specialty, appointmentMinutes: 30 })
      .its('body.doctors')
      .then((doctors) => {
        const hours = [0, 1, 2, 3, 4, 6].map((weekday) => ({ weekday, start: '09:00', end: '17:00' }));
        cy.request('PUT', `/api/v1/settings/doctors/${doctors.at(-1).doctor.id}/hours`, { hours });
      });
  }
}

for (const width of [768, 1440]) {
  it(`six doctors at ${width}: names and times stay on the screen`, { viewportWidth: width, viewportHeight: 1000 }, () => {
    cy.mock('reset');
    cy.openClinic();
    hireThree();
    cy.request('/api/v1/session').its('body.now').then((now: string) => {
      const day = new Date(`${now.slice(0, 10)}T00:00:00Z`);
      day.setUTCDate(day.getUTCDate() + (new Date(day.getTime() + 3 * 86_400_000).getUTCDay() === 5 ? 4 : 3));
      const date = day.toISOString().slice(0, 10);
      cy.mock('fill', { date });
      cy.visit(`/schedule?date=${date}`);
    });
    cy.get('h2').filter(':contains("د. ")').should('have.length', 6);
    cy.checkPage();
    cy.screenshot(`six-doctors-${width}`, { capture: 'viewport', overwrite: true });

    const lines = () => cy.get('ol[aria-label="الساعات"]').parent().parent();
    // The names follow the lines. Right to left, the far end is a negative number.
    lines().then((box) => {
      box[0]!.scrollLeft = -9999;
    });
    cy.scrollTo(0, 900);
    cy.get('[aria-label="أسماء الدكاترة"]').should((names) => {
      expect(names[0]!.getBoundingClientRect().top, 'names').to.equal(0);
      expect(names[0]!.scrollLeft).to.be.lessThan(0);
      const frame = names[0]!.getBoundingClientRect();
      const columns = Cypress.$('ol[aria-label^="مواعيد "]').toArray();
      names.find('h2').each((index, name) => {
        const [plate, column] = [name.closest('.grid > div')!.getBoundingClientRect(), columns[index]!.getBoundingClientRect()];
        expect(Math.abs(plate.left - column.left), `name ${index + 1} over its column`).to.be.below(1);
        expect(column.width, 'column').to.be.within(175, 185);
      });
      const last = names.find('h2').last()[0]!.getBoundingClientRect();
      expect(last.left, 'last name').to.be.at.least(frame.left);
      const times = Cypress.$('ol[aria-label="الساعات"]')[0]!.getBoundingClientRect();
      expect(Math.abs(times.right - frame.right), 'times').to.be.below(1);
    });
    cy.checkPage();
    cy.screenshot(`six-doctors-scrolled-${width}`, { capture: 'viewport', overwrite: true });
    // And the lines follow the names.
    cy.get('[aria-label="أسماء الدكاترة"]').then((names) => {
      names[0]!.scrollLeft = 0;
    });
    lines().should((box) => expect(box[0]!.scrollLeft).to.equal(0));
  });
}
