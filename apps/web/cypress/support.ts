/// <reference types="cypress" />
import type { AxeResults } from 'axe-core';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Cypress {
    interface Chainable {
      /** Makes something happen in the mock. See `controls` in mock/server.ts */
      mock(name: string, body?: Record<string, string>): void;
      /** Opens a new clinic copy the way a visitor does */
      openClinic(): void;
      /** WCAG 2.2 AA rules that a program can check, and no sideways scrolling */
      checkPage(): void;
    }
  }
}

Cypress.Commands.add('mock', (name, body = {}) => {
  cy.request({ method: 'POST', url: `${Cypress.expose('mock')}/__mock/${name}`, body });
});
Cypress.Commands.add('openClinic', () => {
  cy.visit('/');
  cy.contains('button', 'افتح نسخة من العيادة').click();
  cy.location('pathname').should('eq', '/schedule');
  cy.contains('h2', 'د. ').should('be.visible');
});
Cypress.Commands.add('checkPage', () => {
  cy.document().then((page) => page.fonts.ready);
  cy.document().should((page) => {
    expect(page.documentElement.scrollWidth, 'page width').to.be.at.most(page.documentElement.clientWidth);
  });
  // From the file: what Cypress bundles cannot be run inside the page.
  cy.readFile('node_modules/axe-core/axe.min.js', { log: false }).then((source: string) => {
    cy.window({ log: false }).then({ timeout: 30_000 }, (win) => {
      const page = win as unknown as {
        eval: (code: string) => void;
        axe: { run: (target: Document, options: object) => Promise<AxeResults> };
      };
      page.eval(source);
      return page.axe
        .run(win.document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })
        .then(({ violations }) => {
          const found = violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.html).join(' | ')}`);
          expect(found, 'accessibility problems').to.deep.equal([]);
        });
    });
  });
});
