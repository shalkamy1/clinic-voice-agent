/**
 * End-to-end CRM verification against the real API, PostgreSQL, Next.js, and AI service:
 * - CT-1: full story from docs/CRM_REQUIREMENTS.md section 1.2
 * - FR-PAT-10: manager merge of possible duplicate records
 * - FR-PAT-11: manager delete refused with upcoming appointments, allowed without, keeping calls
 */
after(() => {
  cy.task('startApi', null, { timeout: 60_000 });
});

it('runs the full CRM story from call to follow-up, note, close and rebook (CT-1)', () => {
  cy.openClinic();

  // 1. A caller books by phone (today at 6:00 PM).
  cy.phone('book_today').should('contain', 'تم الحجز');
  cy.contains('ol button', 'رانيا عادل', { timeout: 5000 }).should('be.visible').click();

  // 2. A patient record appears automatically with the appointment and the call.
  cy.contains('dialog a', 'افتح صفحة المريض').click();
  cy.contains('h1', 'رانيا عادل').should('be.visible');
  cy.contains('section', 'المكالمات').contains('a', 'اتحجز ميعاد').should('be.visible');

  // 3. After the appointment time, staff marks it as missed.
  cy.task('startApi', '2026-12-28T18:30:00+02:00', { timeout: 60_000 });
  cy.visit('/patients');
  cy.get('#patient-search').type('رانيا عادل');
  cy.contains('ul a', 'رانيا عادل').click();
  cy.contains('section', 'المواعيد السابقة').contains('button', 'د. منى السيد').click();
  cy.contains('dialog button', 'ماجاش').click();
  cy.get('dialog button[aria-label="اقفل من غير حفظ"]').click();

  // 4. A follow-up task appears automatically on the unified /follow-up page.
  cy.contains('nav a', 'المتابعة').click();
  cy.contains('section', 'النهارده').contains('li', 'رانيا عادل').should('contain', 'ماجاش ميعاد');
  cy.checkPage();

  // 5. Staff opens patient page, writes a note, closes the task, and books a new time.
  cy.contains('section', 'النهارده').contains('a', 'رانيا عادل').click();
  cy.contains('label', 'ملاحظة جديدة').next('textarea').type('كلمناها وهتيجي بكرة');
  cy.contains('button', 'احفظ الملاحظة').click();
  cy.contains('section', 'ملاحظات المكتب').contains('li', 'كلمناها وهتيجي بكرة').should('be.visible');

  cy.contains('section', 'المتابعة').contains('button', 'اقفل المهمة').click();
  cy.contains('dialog label', 'حجز تاني').click();
  cy.contains('dialog button', 'اقفل المهمة').click();
  cy.get('dialog').should('not.exist');
  cy.contains('section', 'المتابعة').should('contain', 'مفيش متابعة مطلوبة');

  cy.contains('button', 'احجز ميعاد').click();
  cy.get('dialog label').contains('اليوم').invoke('attr', 'for').then((id) => {
    cy.get(`[id="${id}"]`).clear();
    cy.get(`[id="${id}"]`).type('29/12/2026');
  });
  cy.contains('dialog label', 'الساعة').next('select').find('option:not([disabled])').first().then((option) => {
    cy.contains('dialog label', 'الساعة').next('select').select(option.val() as string);
  });
  cy.contains('dialog button', 'احجز الميعاد').click();
  cy.contains('section', 'المواعيد الجاية').contains('button', 'د. منى السيد').should('be.visible');
  cy.contains('عنده ميعاد').should('be.visible');
  cy.checkPage();
});

it('merges duplicate records and deletes a past-only patient while keeping calls', () => {
  // Test 1 advanced the clock to 18:30; reset to the default 12:00 so `book_today` books 18:00.
  cy.task('startApi', null, { timeout: 60_000 });
  cy.openClinic();
  cy.visit('/patients');
  cy.get('#patient-search').type('نهى رمزي');
  cy.contains('ul a', 'نهى رمزي السيد').click();
  cy.contains('button', 'راجع وادمج').click();
  cy.contains('dialog label', /^نهى رمزي(?!\s+السيد)/).click();
  cy.contains('dialog button', 'ادمج الملفين').click();
  cy.get('dialog').should('not.exist');
  cy.contains('h1', 'نهى رمزي').should('be.visible');
  cy.contains('في ملف تاني على نفس الرقم').should('not.exist');

  // Now delete the merged patient (past appointments only).
  cy.contains('button', 'امسح المريض').click();
  cy.contains('dialog button', 'امسح المريض نهائي').click();
  cy.location('pathname').should('eq', '/patients');

  // Verify deleting a patient with a call & past appointment keeps the call in /calls.
  cy.visit('/schedule');
  cy.phone('book_today').should('contain', 'تم الحجز');
  cy.contains('ol button', 'رانيا عادل', { timeout: 5000 }).click();
  cy.contains('dialog a', 'افتح صفحة المريض').click();
  cy.contains('button', 'امسح المريض').click();
  cy.contains('dialog', 'مينفعش تمسح المريض ده عشان عنده مواعيد جاية').should('be.visible');
  cy.contains('dialog button', 'ارجع لصفحة المريض').click();

  cy.task('startApi', '2026-12-28T18:30:00+02:00', { timeout: 60_000 });
  cy.visit('/patients');
  cy.get('#patient-search').type('رانيا عادل');
  cy.contains('ul a', 'رانيا عادل').click();
  cy.contains('button', 'امسح المريض').click();
  cy.contains('dialog button', 'امسح المريض نهائي').click();
  cy.location('pathname').should('eq', '/patients');
  cy.contains('nav a', 'المكالمات').click();
  cy.contains('ul a', 'اتحجز ميعاد').should('be.visible');
});
