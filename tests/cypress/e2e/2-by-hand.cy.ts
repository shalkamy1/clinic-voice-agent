/** What the staff do on the dashboard, with the real API and database. */
const save = (word: string) => cy.contains('dialog button', word).click();

beforeEach(() => cy.openClinic());

it('adds, changes and cancels an appointment', () => {
  cy.get('button[aria-label="اليوم اللي بعده"]').click();
  cy.get('button[aria-label="احجز 11:30 ص مع د. منى السيد"]').click();
  save('احجز الميعاد');
  cy.contains('dialog', 'اكتب اسم المريض').should('be.visible');
  cy.field('اسم المريض').type('سمير فؤاد');
  cy.field('رقم الموبايل').type('0123');
  save('احجز الميعاد');
  cy.get('dialog [aria-invalid=true]').should('exist');
  cy.field('رقم الموبايل').clear();
  cy.field('رقم الموبايل').type('٠١٠٠٠٠٠٠٠٤٤');
  cy.checkPage();
  save('احجز الميعاد');
  cy.get('dialog').should('not.exist');

  cy.contains('ol button', 'سمير فؤاد').should('not.contain', 'اتحجز بالتليفون').click();
  cy.field('رقم الموبايل').should('have.value', '01000000044');
  cy.field('الساعة').select('6:00 م');
  save('احفظ التعديل');
  cy.get('dialog').should('not.exist');
  cy.get('button[aria-label="احجز 11:30 ص مع د. منى السيد"]').should('exist');
  cy.reload();
  cy.contains('ol button', 'سمير فؤاد').click();
  cy.get('dialog h2 + p').should('contain', '6:00 م');
  save('إلغاء الميعاد');
  save('الغي الميعاد');
  cy.get('dialog').should('not.exist');
  cy.contains('ol button', 'سمير فؤاد').should('not.exist');
  cy.get('button[aria-label="احجز 6:00 م مع د. منى السيد"]').should('exist');
});

it('keeps settings after a reload, and they change what can be booked', () => {
  cy.visit('/settings?part=clinic');
  cy.field('العنوان بالعربي').clear();
  cy.field('العنوان بالعربي').type('7 شارع الاختبار، طنطا');
  cy.contains('section:visible button', 'احفظ').click();
  cy.contains('section:visible [role=status]', 'اتحفظ.').should('be.visible');

  cy.contains('nav button', 'الإجازات').click();
  cy.contains('button', 'زوّد إجازة').click();
  cy.get('section[aria-label="الإجازات"] li').last().find('input').then((inputs) => {
    cy.wrap(inputs[0]!).type('30/12/2026');
    cy.wrap(inputs.toArray().at(-2)!).type('إجازة الاختبار');
    cy.wrap(inputs.toArray().at(-1)!).type('Test holiday');
  });
  cy.contains('section:visible button', 'احفظ').click();
  cy.contains('section:visible [role=status]', 'اتحفظ.').should('be.visible');

  cy.contains('nav button', 'التأمين').click();
  cy.contains('button', 'زوّد شركة').click();
  cy.get('section[aria-label="التأمين"] li').last().find('input').first().type('تأمين الاختبار');
  cy.get('section[aria-label="التأمين"] li').last().find('input').last().type('Test Insurance');
  cy.contains('section:visible button', 'احفظ').click();
  cy.contains('section:visible [role=status]', 'اتحفظ.').should('be.visible');

  cy.contains('nav button', 'الدكاترة').click();
  cy.contains('button', 'د. منى السيد').click();
  cy.field('مدة الميعاد بالدقايق').then((control) => {
    if (control.is('select')) cy.wrap(control).select('60');
    else {
      cy.wrap(control).clear();
      cy.wrap(control).type('60');
    }
  });
  cy.contains('section:visible button:visible', 'احفظ').click();
  cy.contains('section:visible [role=status]:visible', 'اتحفظ.').should('be.visible');

  cy.request('/api/v1/settings').its('body').then((saved) => {
    expect(saved.clinic.addressAr).to.equal('7 شارع الاختبار، طنطا');
    expect(saved.holidays[0]).to.deep.equal({ date: '2026-12-30', nameAr: 'إجازة الاختبار', nameEn: 'Test holiday' });
    expect(saved.insurers.at(-1).nameEn).to.equal('Test Insurance');
    expect(saved.doctors[0].doctor.appointmentMinutes).to.equal(60);
  });
  cy.visit('/schedule?date=2026-12-30');
  cy.contains('العيادة إجازة في اليوم ده: إجازة الاختبار').should('be.visible');
  cy.get('button[aria-label^="احجز "]').should('not.exist');
});

it('lets the receptionist look at the settings and book, but not change settings', () => {
  cy.get('#role').select('موظف استقبال');
  cy.contains('nav a', 'الإعدادات').click();
  cy.contains('بيشوف الإعدادات بس').should('be.visible');
  cy.get('main input:enabled, main select:enabled').should('not.exist');
  cy.checkPage();
  cy.contains('nav a', 'المواعيد').click();
  cy.contains('button', 'ميعاد جديد').click();
  cy.get('dialog[open]').should('be.visible');
  cy.reload();
  cy.get('#role').should('have.value', 'receptionist').select('مدير');
  cy.contains('nav a', 'الإعدادات').click();
  cy.get('main input:enabled').should('exist');
});
