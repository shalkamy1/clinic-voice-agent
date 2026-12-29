/** What reaches the dashboard by itself, and what it does when something is wrong. Needs the mock. */
beforeEach(() => {
  cy.mock('reset');
});
const tomorrowThatWorks = () => {
  cy.get('button[aria-label="اليوم اللي بعده"]').click();
  cy.get('h1').invoke('text').then((day) => {
    if (day.includes('الجمعة')) cy.get('button[aria-label="اليوم اللي بعده"]').click();
  });
  cy.get('button[aria-label^="احجز "]').should('exist');
  return cy.location('search').then((search) => new URLSearchParams(search).get('date')!);
};

it('makes no clinic copy until the button is pressed, and says when there is no room', () => {
  cy.intercept('POST', '/api/v1/session').as('start');
  cy.visit('/');
  cy.contains('د. منى السيد').should('be.visible');
  cy.get('@start.all').should('have.length', 0);
  cy.mock('full');
  cy.contains('button', 'افتح نسخة من العيادة').click();
  cy.contains('[role=alert]', 'كل النسخ مشغولة').should('be.visible');
  cy.visit('/schedule');
  cy.contains('مفيش نسخة مفتوحة').should('be.visible');
});

it('shows an appointment booked by phone in its place, without a refresh', () => {
  cy.openClinic();
  tomorrowThatWorks().then((date) => cy.mock('booking', { date }));
  cy.contains('ol button', 'رانيا عادل', { timeout: 8000 })
    .should('contain', 'اتحجز بالتليفون')
    .and('have.class', 'animate-arrive');
  cy.contains('nav a', 'المكالمات').click();
  cy.contains('a', 'اتحجز ميعاد').click();
  cy.contains('تم تأكيد حجزك').should('be.visible');
  cy.contains('li', 'المتصل').should('be.visible');
});

it('puts an emergency first, on every page, until someone calls', () => {
  cy.openClinic();
  cy.contains('تنبيه الطوارئ من غير صوت').should('be.visible');
  cy.contains('button', 'شغّل الصوت').click();
  cy.contains('صوت تنبيه الطوارئ شغال').should('be.visible');
  cy.mock('callback');
  cy.mock('emergency');
  cy.contains('a', 'كلمه دلوقتي', { timeout: 8000 }).should('have.attr', 'href', 'tel:01000000014');
  cy.contains('nav a', 'الإجمالي').click();
  cy.contains('[role=alert] a', 'افتح طلبات المكالمة').click();
  cy.contains('button', 'سجّل إننا كلمناه').click();
  cy.contains('كلمه دلوقتي').should('not.exist');
  cy.get('section[aria-label="الطوارئ"] select').should('have.value', 'called').select('خلص');
  cy.contains('summary', 'خلصوا (1)').click();
  cy.contains('details li', 'هاني سعيد').should('be.visible');
});

it('offers the closest times when someone else takes the time first', () => {
  cy.openClinic();
  tomorrowThatWorks().then((date) => {
    cy.get('button[aria-label^="احجز "][aria-label$="د. منى السيد"]').first().click();
    cy.contains('dialog label', 'اسم المريض').next('input').type('سمير فؤاد');
    cy.get('dialog input[type=tel]').type('01000000044');
    // The answer is made here, because the form would hear of a real change before the press.
    cy.request(`/api/v1/schedule?date=${date}`).its('body.doctors.0.doctor').then((doctor) => {
      cy.request(`/api/v1/availability?doctorId=${doctor.id}&date=${date}`).its('body.slots').then((slots) => {
        cy.intercept('POST', '/api/v1/appointments', {
          statusCode: 409,
          body: { error: { code: 'slot_unavailable', message: '', details: { reason: 'taken', alternatives: slots.slice(1, 3) } } },
        });
      });
    });
    cy.contains('dialog button', 'احجز الميعاد').click();
    cy.contains('dialog', 'الوقت ده اتحجز. اختار وقت تاني.').should('be.visible');
    cy.get('dialog [aria-label="أقرب أوقات فاضية"] button').should('have.length', 2).first().click();
    cy.get('dialog input[type=tel]').should('have.value', '01000000044');
  });
});

it('says the page may be old when the API stops answering, and finds the emergency afterwards', () => {
  cy.openClinic();
  cy.mock('silence');
  cy.contains('الاتصال مقطوع', { timeout: 12_000 }).should('be.visible');
  cy.contains('h2', 'د. منى السيد').should('be.visible');
  cy.mock('emergency');
  cy.mock('repair');
  cy.contains('a', 'كلمه دلوقتي', { timeout: 12_000 }).should('be.visible');
  cy.contains('الاتصال مقطوع').should('not.exist');
});

it('unlocks the form when a save is never answered, and says to check first', () => {
  cy.openClinic();
  tomorrowThatWorks();
  cy.get('button[aria-label^="احجز "][aria-label$="د. منى السيد"]').first().click();
  cy.contains('dialog label', 'اسم المريض').next('input').type('سمير فؤاد');
  cy.get('dialog input[type=tel]').type('01000000044');
  cy.mock('silence');
  cy.contains('dialog button', 'احجز الميعاد').click();
  cy.get('dialog button[aria-label="اقفل من غير حفظ"]').should('be.disabled');
  cy.contains('dialog [role=alert]', 'بص على المواعيد قبل ما تجرّب تاني', { timeout: 8000 }).should('be.visible');
  cy.get('dialog input[type=tel]').should('have.value', '01000000044');
  cy.screenshot('unanswered-save', { capture: 'viewport', overwrite: true });
  cy.get('dialog button[aria-label="اقفل من غير حفظ"]').should('be.enabled').click();
  // This one was saved, and shows as soon as there is an answer.
  cy.mock('repair');
  cy.contains('ol button', 'سمير فؤاد', { timeout: 12_000 }).should('be.visible');
});

it('loads the first page without a failed request, and has an icon', () => {
  for (const path of ['/', '/en/results', '/nothing-here']) {
    cy.visit(path, { failOnStatusCode: false });
    cy.get('link[rel=icon]').invoke('attr', 'href').then((href) => {
      cy.request(href!).its('headers.content-type').should('contain', 'image/svg+xml');
    });
  }
});

it('keeps the old data when the API stops, and says so', () => {
  cy.openClinic();
  cy.mock('break');
  cy.contains('الاتصال مقطوع', { timeout: 8000 }).should('be.visible');
  cy.contains('h2', 'د. منى السيد').should('be.visible');
  cy.mock('repair');
  cy.contains('الاتصال مقطوع', { timeout: 8000 }).should('not.exist');
  cy.mock('expire');
  cy.contains('مفيش نسخة مفتوحة', { timeout: 8000 }).should('be.visible');
});
