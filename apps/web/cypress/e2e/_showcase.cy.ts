const waitFonts = () => cy.document().then((page) => page.fonts.ready);

it('captures clean LinkedIn showcase screenshots at 1280x760', { viewportWidth: 1280, viewportHeight: 760 }, () => {
  cy.mock('reset');
  cy.openClinic();

  // Seed rich data for schedule, follow-up, patients, calls, and account views.
  cy.mock('booking', { date: '2026-12-29' });
  cy.mock('callback');
  cy.mock('emergency');

  // 1. Schedule (2026-12-29 with AI booking + callback + emergency alert)
  cy.visit('/schedule?date=2026-12-29');
  cy.contains('ol button', 'رانيا عادل', { timeout: 8000 }).should('be.visible');
  cy.contains('a', 'كلمه دلوقتي').should('be.visible');
  waitFonts();
  cy.wait(300);
  cy.screenshot('schedule', { capture: 'viewport', overwrite: true });

  // Prepare rich patient data on كمال فتحي
  cy.request('POST', '/api/v1/patients/search', { query: 'كمال فتحي', status: null, page: 1 })
    .its('body.patients.0.id')
    .then((kamalId: string) => {
      cy.request('POST', `/api/v1/patients/${kamalId}/notes`, {
        text: 'يفضّل المواعيد المسائية بعد المغرب، وتم التواصل لتأكيد الحضور القادم.',
      });
      cy.request('POST', `/api/v1/patients/${kamalId}/tasks`, {
        text: 'التأكد من موافقة التأمين قبل ميعاد الكشف.',
        dueOn: '2026-12-28',
      });
      cy.request('POST', `/api/v1/patients/${kamalId}/tasks`, {
        text: 'متابعة تذكير الميعاد الجديد.',
        dueOn: '2026-12-30',
      });
      cy.request('POST', `/api/v1/patients/${kamalId}/tasks`, {
        text: 'إرسال عنوان العيادة.',
        dueOn: '2026-12-28',
      })
        .its('body.id')
        .then((doneTaskId: string) => {
          cy.request('POST', `/api/v1/tasks/${doneTaskId}/close`, {
            outcome: 'reached',
            note: 'وصله العنوان وأكد الحضور.',
          });
        });

      cy.request('/api/v1/settings')
        .its('body.doctors.0.doctor.id')
        .then((monaId: string) => {
          cy.request(`/api/v1/availability?doctorId=${monaId}&date=2026-12-30`)
            .its('body.slots.0.startsAt')
            .then((startsAt: string) => {
              cy.request('POST', `/api/v1/patients/${kamalId}/appointments`, { doctorId: monaId, startsAt });
            });
        });

      // 2. Unified follow-up page (emergency + overdue + today callback/task + later + closed)
      cy.visit('/follow-up');
      cy.contains('a', 'كلمه دلوقتي').should('be.visible');
      cy.contains('section', 'متأخرة').contains('كمال فتحي').should('be.visible');
      cy.contains('section', 'النهارده').contains('نادية حسن').should('be.visible');
      cy.contains('section', 'بعدين').contains('متابعة تذكير الميعاد الجديد.').should('be.visible');
      waitFonts();
      cy.wait(300);
      cy.screenshot('follow-up', { capture: 'viewport', overwrite: true });

      // 4. Rich patient record page
      cy.visit(`/patients/${kamalId}`);
      cy.contains('h1', 'كمال فتحي').should('be.visible');
      cy.contains('section', 'المواعيد الجاية').should('contain', 'د. منى السيد');
      cy.contains('section', 'ملاحظات المكتب').should('contain', 'يفضّل المواعيد المسائية');
      waitFonts();
      cy.wait(300);
      cy.screenshot('patient-record', { capture: 'viewport', overwrite: true });
    });

  // 3. Patients directory
  cy.visit('/patients');
  cy.contains('ul a', 'أحمد سمير').should('be.visible');
  cy.contains('ul a', 'كمال فتحي').should('contain', 'محتاج متابعة');
  waitFonts();
  cy.wait(300);
  cy.screenshot('patients', { capture: 'viewport', overwrite: true });

  // 5. Patient merge modal (نهى رمزي / نهى رمزي السيد)
  cy.request('POST', '/api/v1/patients/search', { query: 'نهى رمزي السيد', status: null, page: 1 })
    .its('body.patients.0.id')
    .then((nohaDupId: string) => {
      cy.visit(`/patients/${nohaDupId}`);
      cy.contains('button', 'راجع وادمج').click();
      cy.contains('dialog h2', 'دمج ملفين').should('be.visible');
      cy.contains('dialog label', 'نهى رمزي السيد').should('be.visible');
      waitFonts();
      cy.wait(300);
      cy.screenshot('patient-merge', { capture: 'viewport', overwrite: true });
    });

  // 6. Patient account page (logged in with saved call history)
  cy.visit('/patient');
  cy.contains('button', 'اعمل حساب').click();
  cy.contains('dialog label', 'اسمك').next('input').type('منى أحمد');
  cy.contains('dialog label', 'رقم الموبايل').next('input').type('01000000044');
  cy.contains('dialog label', 'الباسورد').next('input').type('made-up-password');
  cy.contains('dialog button', 'اعمل الحساب').click();
  cy.contains('لسه مفيش محادثات محفوظة').should('be.visible');
  cy.mock('chat');
  cy.contains('ul a', 'سأل واترد عليه', { timeout: 8000 }).should('be.visible');
  waitFonts();
  cy.wait(300);
  cy.screenshot('patient-account', { capture: 'viewport', overwrite: true });

  // 7. Call record page (AI-booked call with confirmation message and transcript)
  cy.visit('/calls');
  cy.contains('ul a', 'اتحجز ميعاد').click();
  cy.contains('h2', 'رسالة التأكيد').should('be.visible');
  cy.contains('h2', 'الكلام المكتوب').should('be.visible');
  waitFonts();
  cy.wait(300);
  cy.screenshot('call-record', { capture: 'viewport', overwrite: true });

  // 8. Doctor working hours settings
  cy.visit('/settings?part=doctors');
  cy.contains('button', 'د. منى السيد').click();
  cy.contains('label', 'الاسم بالإنجليزي').should('be.visible');
  waitFonts();
  cy.wait(300);
  cy.screenshot('doctor-hours', { capture: 'viewport', overwrite: true });
});
