/**
 * A typed call goes through the real AI service, API and database, and the open page shows it.
 * Only the language model is a script, so this says nothing about how well Gemini understands Arabic.
 * No page is loaded again between the call and what is expected on the screen.
 */
const SOON = { timeout: 5000 };
const TOMORROW = '2026-12-29';
const next = () => cy.get('button[aria-label="اليوم اللي بعده"]').click();
const entry = () => cy.contains('ol button', 'رانيا عادل', SOON);

it('books, moves and cancels on an open schedule, and keeps each call', () => {
  cy.openClinic();
  next();
  cy.location('search').should('contain', TOMORROW);
  cy.get('button[aria-label="احجز 5:30 م مع د. منى السيد"]').should('exist');
  cy.window().then((win) => Object.assign(win, { sameLoad: true }));

  cy.phone('book').should('contain', 'ذكاء الاصطناعي').and('contain', 'أأكد الحجز؟').and('contain', 'تم الحجز');
  entry().should('be.visible').and('contain', 'اتحجز بالتليفون').and('have.class', 'animate-arrive');
  cy.get('button[aria-label="احجز 5:30 م مع د. منى السيد"]').should('not.exist');
  // The patient got a page, with the appointment and the call on it (CRM_REQUIREMENTS.md, step 2).
  entry().click();
  cy.contains('dialog a', 'افتح صفحة المريض').click();
  cy.contains('h1', 'رانيا عادل').should('be.visible');
  cy.contains('p', 'اتسجل من مكالمة').should('be.visible');
  cy.contains('section', 'المواعيد الجاية').contains('button', 'د. منى السيد').should('contain', '5:30 م');
  cy.contains('section', 'المكالمات').contains('a', 'اتحجز ميعاد').should('be.visible');
  cy.checkPage();
  cy.screenshot('patient-after-call', { capture: 'viewport', overwrite: true });
  // Before the appointment is cancelled: a call has no message about an appointment that is gone.
  cy.contains('nav a', 'المكالمات').click();
  cy.contains('ul a', 'اتحجز ميعاد').click();
  cy.contains('section', 'رسالة التأكيد').should('contain', 'تم تأكيد حجزك في عيادة سنان التجريبية');
  cy.contains('nav a', 'المواعيد').click();
  next();
  entry().should('be.visible');

  cy.phone('move').should('contain', 'تم نقل الميعاد');
  cy.get('button[aria-label="احجز 5:30 م مع د. منى السيد"]', SOON).should('exist');
  cy.get('button[aria-label="احجز 6:30 م مع د. منى السيد"]').should('not.exist');
  entry().should('be.visible');
  cy.screenshot('schedule-after-calls', { capture: 'viewport', overwrite: true });

  cy.phone('cancel').should('contain', 'تم إلغاء الميعاد');
  cy.contains('ol button', 'رانيا عادل', SOON).should('not.exist');
  cy.window().its('sameLoad').should('equal', true);

  cy.contains('nav a', 'المكالمات').click();
  cy.get('ul[aria-label="المكالمات"] li').should('have.length', 3);
  cy.contains('ul a', 'اتلغى ميعاد').should('be.visible');
  cy.contains('ul a', 'اتحجز ميعاد').should('contain', 'تم الحجز عند د. منى السيد').click();
  cy.contains('h1', 'مكالمة').should('be.visible');
  cy.contains('section', 'الكلام المكتوب').within(() => {
    cy.contains('li', 'المتصل').should('contain', 'بكرة خمسة ونص');
    cy.contains('li', 'موظف الاستقبال الآلي').should('contain', 'ذكاء الاصطناعي');
  });
  cy.checkPage();
});

it('puts an emergency above everything with a colour and a sound, and follows a callback to done', () => {
  let tones = 0;
  // Every page load, because the start button may load the next page in full.
  cy.on('window:before:load', (win) => {
    const { prototype } = (win as Cypress.AUTWindow).AudioContext;
    const real = prototype.createOscillator;
    prototype.createOscillator = function (this: AudioContext) {
      tones++;
      return real.call(this);
    };
  });
  cy.openClinic();
  cy.contains('button', 'شغّل الصوت').click();
  cy.contains('صوت تنبيه الطوارئ شغال').should(() => {
    expect(tones, 'the example sound').to.equal(3);
  });

  cy.phone('person').should('contain', 'بلّغت الاستقبال');
  cy.contains('section', 'مستنيين مكالمة').contains('li', 'طلب يكلم حد من العيادة', SOON).as('request');
  cy.get('@request').should('contain', 'عايز أكلم موظف').find('a[href="tel:01066666666"]').should('exist');

  cy.phone('emergency').should('contain', 'اتصل بالإسعاف على 123');
  cy.contains('section[aria-label="الطوارئ"] li', 'احتمال طوارئ', SOON).should('be.visible').and(($li) => {
    expect(tones, 'the alarm').to.equal(6);
    const top = $li[0]!.getBoundingClientRect().top;
    const list = Cypress.$('h2:contains("مستنيين مكالمة")')[0]!.getBoundingClientRect().top;
    expect(top, 'above the other requests').to.be.below(list);
    const [red, green, blue] = getComputedStyle($li[0]!).backgroundColor.match(/[\d.]+/g)!.map(Number);
    expect(red === green && green === blue, 'a colour of its own').to.equal(false);
  });
  cy.contains('a', 'كلمه دلوقتي').should('have.attr', 'href', 'tel:01077777777');
  cy.checkPage();
  cy.screenshot('emergency', { capture: 'viewport', overwrite: true });

  cy.contains('nav a', 'الإعدادات').click();
  cy.contains('[role=alert] a', 'افتح طلبات المكالمة').should('be.visible').click();
  cy.contains('button', 'سجّل إننا كلمناه').click();
  cy.get('section[aria-label="الطوارئ"] select').should('have.value', 'called').select('خلص');
  cy.get('section[aria-label="الطوارئ"] li').should('not.exist');
  cy.contains('section', 'مستنيين مكالمة').find('select').first().select('كلمناه').should('have.value', 'called');
  cy.contains('summary', 'خلصوا (1)').should('be.visible');
  cy.reload();
  cy.contains('section', 'مستنيين مكالمة').find('select').first().should('have.value', 'called');

  cy.contains('nav a', 'الإجمالي').click();
  cy.contains('tr', 'مكالمات').find('td').should('have.text', '2');
  cy.contains('tr', 'مواعيد حجزها').find('td').should('have.text', '0');
  cy.contains('tr', 'طلبات مكالمة').find('td').should('have.text', '2');
  cy.contains('tr', 'احتمال طوارئ').find('td').should('have.text', '1');
  cy.checkPage();
});

it('tells the next caller a price that was just changed in the settings', () => {
  cy.openClinic();
  cy.visit('/settings?part=prices');
  cy.get('section[aria-label="الأسعار"] li').first().find('input').last().clear();
  cy.get('section[aria-label="الأسعار"] li').first().find('input').last().type('425');
  cy.get('section[aria-label="الأسعار"] button[type=submit]').click();
  cy.contains('section[aria-label="الأسعار"] [role=status]', 'اتحفظ.').should('be.visible');
  cy.phone('price').should('contain', 'الكشف بـ 425 جنيه');
});
