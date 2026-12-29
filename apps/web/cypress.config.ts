import { defineConfig } from 'cypress';

// Run through `npm run e2e`, which starts everything and sets baseUrl.
export default defineConfig({
  e2e: {
    supportFile: 'cypress/support.ts',
    specPattern: 'cypress/e2e/*.cy.ts',
    setupNodeEvents(on) {
      // Wide enough for the 1440 pictures to come out at their real size.
      on('before:browser:launch', (browser, options) => {
        if (browser.family === 'chromium') options.args.push('--window-size=2000,1400', '--force-device-scale-factor=1', `--lang=${process.env.E2E_LANG ?? 'en-US'}`);
        return options;
      });
    },
  },
  screenshotsFolder: 'cypress/screenshots',
  trashAssetsBeforeRuns: true,
  video: false,
  viewportWidth: 1440,
  viewportHeight: 1000,
  retries: 0,
});
