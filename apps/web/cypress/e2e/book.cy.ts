import { addDays } from '../../src/lib/time';

/** Where things are in the book: what the names cover, and what stands beside each time. Needs the mock. */
const LONG = 'د. منى السيد عبد الرحمن عبد العزيز محمود أبو الفتوح الشرقاوي المنشاوي الحسيني';

/** A Wednesday from 4 days on, when Mona and Karim both work. New copies have no made-up appointments there. */
const openDay = (then?: (date: string) => void) =>
  cy.request('/api/v1/session').its('body.now').then((now: string) => {
    let date = addDays(now.slice(0, 10), 4);
    while (new Date(`${date}T00:00:00Z`).getUTCDay() !== 3) date = addDays(date, 1);
    then?.(date);
    cy.visit(`/schedule?date=${date}`);
  });
const doctors = () => cy.request('/api/v1/settings').its('body.doctors');

/** A real key press, so that the browser itself moves the focus and scrolls. */
const pressTab = (back: boolean) => {
  const key = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: back ? 8 : 0 };
  const send = (type: string) =>
    Cypress.automation('remote:debugger:protocol', { command: 'Input.dispatchKeyEvent', params: { type, ...key } });
  return send('rawKeyDown').then(() => send('keyUp'));
};
const frame = () => new Cypress.Promise<void>((resolve) => { requestAnimationFrame(() => resolve()); });

beforeEach(() => {
  cy.mock('reset');
  cy.openClinic();
});

for (const width of [768, 1440]) {
  for (const count of [3, 6]) {
    it(`Tab and Shift+Tab at ${width} with ${count} doctors never leave an entry under the names`, { viewportWidth: width, viewportHeight: 1000 }, () => {
      doctors().then((all) => {
        cy.request('PATCH', `/api/v1/settings/doctors/${all[0].doctor.id}`, { nameAr: LONG });
        for (let more = all.length; more < count; more++) {
          cy.request('POST', '/api/v1/settings/doctors', { nameAr: `د. ماجد رمزي ${more}`, nameEn: 'Dr. Example', specialty: 'general', appointmentMinutes: 30 });
        }
      });
      openDay((date) => cy.mock('fill', { date }));
      cy.contains('h2', 'المنشاوي').should('be.visible');
      cy.document().then((page) => page.fonts.ready);
      cy.get('ol button').should('have.length.above', 20);
      for (const back of [false, true]) {
        cy.get('ol button').then({ timeout: 60_000 }, ($entries) => {
          const entries = $entries.toArray();
          let names: HTMLElement = Cypress.$('h2:contains("المنشاوي")')[0]!;
          while (getComputedStyle(names).position !== 'sticky') names = names.parentElement!;
          const hidden: string[] = [];
          const seen = new Set<Element>();
          const first = back ? entries.at(-1)! : entries[0]!;
          first.focus();
          return Cypress.Promise.each(entries.slice(1), () =>
            pressTab(back).then(frame).then(() => {
              const entry = first.ownerDocument.activeElement!;
              seen.add(entry);
              const { top, bottom } = entry.getBoundingClientRect();
              const under = names.getBoundingClientRect().bottom - top;
              if (under > 1 || bottom > 1001) hidden.push(`${entry.textContent}: ${Math.round(under)} under the names, ends at ${Math.round(bottom)}`);
            }),
          ).then(() => {
            expect(seen.size, 'entries reached').to.equal(entries.length - 1);
            expect(hidden, back ? 'hidden with Shift+Tab' : 'hidden with Tab').to.deep.equal([]);
          });
        });
      }
    });
  }
}

it('starts the name at the top of an entry that covers several lines', () => {
  // Mona's first evening hour, while Karim has 10 minutes: her entry then covers three lines.
  doctors().then((all) => {
    const [mona, karim] = [all[0].doctor.id as string, all[1].doctor.id as string];
    cy.request('PATCH', `/api/v1/settings/doctors/${karim}`, { appointmentMinutes: 10 });
    openDay((date) => {
      cy.request(`/api/v1/availability?doctorId=${mona}&date=${date}`).its('body.slots').then((slots: { startsAt: string }[]) => {
        const startsAt = slots.find((slot) => slot.startsAt.includes('T17:30'))!.startsAt;
        cy.request('POST', '/api/v1/appointments', { doctorId: mona, startsAt, patientName: 'حسن عبد الله', patientPhone: '01000000044' });
      });
    });
  });
  cy.contains('ol button', 'حسن عبد الله').scrollIntoView({ offset: { top: -200, left: 0 } });
  cy.contains('ol button', 'حسن عبد الله').should((entry) => {
    const box = entry[0]!.getBoundingClientRect();
    const name = Cypress.$('span:contains("حسن عبد الله")', entry).last()[0]!.getBoundingClientRect();
    const time = Cypress.$(`#t-${17 * 60 + 30} span`)[0]!.getBoundingClientRect();
    expect(box.height, 'height of the entry').to.be.above(150);
    expect(Math.abs(name.top + name.height / 2 - (time.top + time.height / 2)), 'name beside its time').to.be.below(6);
  });
  cy.screenshot('tall-entry', { capture: 'viewport', overwrite: true });
});

it('says the new start of work beside an appointment that was kept', () => {
  doctors().then((all) => {
    const karim = all[1].doctor.id as string;
    openDay((date) => {
      cy.request(`/api/v1/availability?doctorId=${karim}&date=${date}`).its('body.slots').then((slots: { startsAt: string }[]) => {
        const startsAt = slots.find((slot) => slot.startsAt.includes('T16:30'))!.startsAt;
        cy.request('POST', '/api/v1/appointments', { doctorId: karim, startsAt, patientName: 'حسن عبد الله', patientPhone: '01000000044' });
      });
      cy.request('PUT', `/api/v1/settings/doctors/${karim}/hours`, { hours: [{ weekday: 3, start: '18:00', end: '21:00' }] });
    });
  });
  cy.contains('ol button', 'حسن عبد الله').should('contain', 'من 4:30 م');
  cy.get('ol[aria-label="مواعيد د. كريم عادل"]').within(() => {
    cy.contains('الشغل بيبدأ 6:00 م').should('exist');
    cy.contains('الشغل بيبدأ 4:30 م').should('not.exist');
    cy.contains('الشغل لحد 9:00 م').should('exist');
  });
  cy.contains('ol button', 'حسن عبد الله').scrollIntoView({ offset: { top: -200, left: 0 } });
  cy.screenshot('kept-appointment', { capture: 'viewport', overwrite: true });
});

for (const width of [390, 768, 1440]) {
  it(`asks to wait when save is pressed before the free times arrive, at ${width}`, { viewportWidth: width, viewportHeight: 844 }, () => {
    openDay();
    cy.get('button[aria-label^="احجز "]').should('exist');
    let arrive = () => {};
    cy.intercept('GET', '/api/v1/availability*', (request) =>
      new Promise<void>((resolve) => { arrive = resolve; }).then(() => request.continue()),
    );
    cy.get('button[aria-label^="احجز "]').first().click();
    cy.contains('dialog label', 'اسم المريض').next('input').type('سمير فؤاد');
    cy.get('dialog input[type=tel]').type('01000000044');
    cy.contains('dialog button', 'احجز الميعاد').click();
    cy.contains('dialog [role=status]', 'لسه الأوقات الفاضية ما ظهرتش').should('be.visible');
    cy.get('dialog [aria-invalid=true]').should('not.exist');
    cy.checkPage();
    cy.screenshot(`form-early-${width}`, { capture: 'viewport', overwrite: true }).then(() => arrive());
    cy.contains('dialog', 'لسه الأوقات الفاضية ما ظهرتش').should('not.exist');
    cy.contains('dialog button', 'احجز الميعاد').click();
    cy.get('dialog').should('not.exist');
    cy.contains('ol button', 'سمير فؤاد').should('be.visible');
  });
}
