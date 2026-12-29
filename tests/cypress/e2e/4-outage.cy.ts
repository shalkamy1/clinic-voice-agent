/** Last, because it stops the API and moves its clock. */
after(() => {
  cy.task('startApi', null, { timeout: 60_000 });
});

it('keeps the schedule on the screen while the API is down, and goes on by itself', () => {
  cy.openClinic();
  cy.task('stopApi', null, { timeout: 60_000 });
  cy.contains('الاتصال مقطوع', { timeout: 15_000 }).should('be.visible');
  cy.contains('h2', 'د. منى السيد').should('be.visible');
  cy.task('startApi', null, { timeout: 60_000 });
  cy.contains('الاتصال مقطوع', { timeout: 15_000 }).should('not.exist');
});

it('closes the copy after 24 hours, on an open page too, and offers a new one', () => {
  cy.openClinic();
  cy.task('startApi', '2026-12-29T12:30:00+02:00', { timeout: 60_000 });
  cy.contains('مفيش نسخة مفتوحة', { timeout: 15_000 }).should('be.visible');
  cy.contains('button', 'افتح نسخة').click();
  cy.contains('h2', 'د. منى السيد').should('be.visible');
});
