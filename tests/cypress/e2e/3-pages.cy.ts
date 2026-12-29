/** The built pages with the real API: phones, right to left, what visitors are told, and copies kept apart. */
for (const [name, width, height] of [['phone', 390, 844], ['small phone', 320, 640], ['computer', 1440, 1000]] as const) {
  it(`fits a ${name}, right to left, with no accessibility problem that a program can find`, { viewportWidth: width, viewportHeight: height }, () => {
    cy.visit('/');
    cy.get('html').should('have.attr', 'dir', 'rtl').and('have.attr', 'lang').and('match', /^ar/);
    cy.checkPage();
    cy.openClinic();
    cy.checkPage();
    cy.screenshot(`schedule-${width}`, { capture: 'viewport', overwrite: true });
    cy.contains('button', 'ميعاد جديد').click();
    cy.checkPage();
    for (const path of ['/calls', '/totals', '/settings?part=clinic', '/settings?part=doctors', '/settings?part=holidays', '/settings?part=prices']) {
      cy.visit(path);
      cy.get('h1').should('be.visible');
      cy.checkPage();
    }
    cy.visit('/results');
    cy.contains('لسه مفيش حاجة اتقاست').should('be.visible');
    cy.checkPage();
    cy.visit('/en/results');
    cy.get('html').should('have.attr', 'dir', 'ltr');
    cy.contains('Nothing has been measured yet').should('be.visible');
    cy.checkPage();
  });
}

it('asks for made-up names and says how long the copy lives, before anything is typed', () => {
  cy.visit('/');
  cy.contains('أسماء وأرقام من خيالك').should('be.visible');
  cy.contains('24 ساعة').should('be.visible');
  cy.openClinic();
  cy.contains('footer', 'بتتقفل وتتمسح').should('be.visible');
  cy.contains('button', 'ميعاد جديد').click();
  cy.contains('dialog', 'اكتب اسم ورقم من خيالك').should('be.visible');
  cy.visit('/calls');
  cy.contains('جوجل ممكن').should('be.visible');
  cy.request('/api/v1/session').its('body.clinicId').then((id: string) => {
    cy.contains('code', `uv run python -m clinic_ai.chat --clinic-id ${id}`).should('be.visible');
  });
});

it('gives a second visitor another copy', () => {
  cy.openClinic();
  cy.request('/api/v1/session').its('body.clinicId').then((first: string) => {
    cy.request('POST', '/api/v1/settings/doctors', { nameAr: 'د. هالة فوزي', nameEn: 'Dr. Hala', specialty: 'general', appointmentMinutes: 30 });
    cy.clearCookies();
    cy.openClinic();
    cy.request('/api/v1/session').its('body.clinicId').should('not.equal', first);
    cy.request('/api/v1/settings').its('body.doctors').should('have.length', 3);
  });
});

// Reported by the website review, WCAG 2.2 AA 2.4.11. The form accepts names of up to 80 characters.
it('never hides the focused appointment under a long doctor name', { viewportWidth: 768, viewportHeight: 1000 }, () => {
  cy.openClinic();
  cy.request('/api/v1/settings').its('body.doctors.0.doctor.id').then((id: string) => {
    cy.request('PATCH', `/api/v1/settings/doctors/${id}`, { nameAr: 'د. منى السيد عبد الرحمن عبد العزيز محمود أبو الفتوح الشرقاوي المنشاوي الحسيني' });
  });
  cy.visit('/schedule?date=2026-12-29');
  // The font of the names can arrive after the page, and it makes this name taller. `fonts.ready` can be
  // over before that. Then the page needs one frame to keep the new height clear.
  cy.contains('h2', 'المنشاوي').should('be.visible').then(($name) => {
    const { fontWeight, fontSize, fontFamily } = getComputedStyle($name[0]!);
    // Only the first font. The ones after it stand in for it and need Arial, which Linux may not have.
    return $name[0]!.ownerDocument.fonts.load(`${fontWeight} ${fontSize} ${fontFamily.split(',')[0]}`, $name.text());
  });
  cy.contains('h2', 'المنشاوي').should(($name) => {
    const row = $name.parents().filter((_, parent) => getComputedStyle(parent).position === 'sticky')[0]!;
    const clear = parseFloat(getComputedStyle(row.ownerDocument.documentElement).scrollPaddingTop);
    expect(clear, 'space kept clear for the names').to.be.closeTo(row.getBoundingClientRect().height, 0.5);
  });
  cy.scrollTo('bottom');
  // Every entry from the last to the first, as Shift+Tab goes. The browser scrolls the same way for both.
  cy.get('ol button').then(($entries) => {
    let names: HTMLElement | null = Cypress.$('h2:contains("المنشاوي")')[0]!;
    while (names && getComputedStyle(names).position !== 'sticky') names = names.parentElement;
    expect(names, 'the row that stays on the screen').to.not.equal(null);
    const hidden: string[] = [];
    for (const entry of $entries.toArray().filter((button) => button.offsetParent !== null).reverse()) {
      entry.focus();
      const { top, height } = entry.getBoundingClientRect();
      const under = Math.round(names!.getBoundingClientRect().bottom - top);
      if (under > 1) hidden.push(`${entry.getAttribute('aria-label') ?? entry.textContent}: ${under} of ${Math.round(height)}`);
    }
    expect(hidden, 'pixels of the focused entry under the names').to.deep.equal([]);
  });
});
